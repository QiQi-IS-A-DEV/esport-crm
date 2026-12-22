'use strict';

const { pool, getWorkspaceMeta } = require('../../db/pool');
const { ROLES } = require('../../config/env');
const { sendJson, isUuid } = require('../../utils/http');

// Evaluate at read time too. Twenty's trigger only runs when a row is written.
const effectiveStatus = `CASE WHEN p."contractStatus" = 'ACTIVE' AND p."contractEndDate" < CURRENT_DATE
  THEN 'EXPIRED' ELSE p."contractStatus"::text END`;

class RosterError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function mutate(res, operation, success = 200) {
  // The AWS pool can have just one slot. No nested pool queries inside operation.
  const { databaseSchema } = await getWorkspaceMeta();
  const client = await pool.connect();
  let response;
  try {
    await client.query('BEGIN');
    response = await operation(client, databaseSchema);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof RosterError) return sendJson(res, err.status, { error: err.message });
    if (err.code === '23505') {
      const message = err.constraint === 'uq_portal_pending_application'
        ? 'Đã có đơn gia nhập đội này đang chờ duyệt.'
        : 'Dữ liệu đã tồn tại. Kiểm tra tên đội hoặc nickname trong đội.';
      return sendJson(res, 409, { error: message });
    }
    if (err.code?.startsWith('22')) {
      return sendJson(res, 400, { error: 'Dữ liệu không hợp lệ. Kiểm tra email, ngày sinh (từ 14 tuổi) và thời hạn hợp đồng.' });
    }
    throw err;
  } finally {
    client.release();
  }
  return sendJson(res, success, response);
}

// Always lock this row first. Two requests for different teams share the same player.
async function lockPlayer(client, schema, playerId) {
  const { rows } = await client.query(
    `SELECT p.id, p.name, p.nickname, p."teamId", ${effectiveStatus} AS "contractStatus",
            p."contractStartDate"::date::text AS "contractStartDate",
            p."contractEndDate"::date::text AS "contractEndDate", CURRENT_DATE::text AS today
     FROM "${schema}"._player p WHERE p.id = $1 AND p."deletedAt" IS NULL FOR UPDATE`,
    [playerId]
  );
  if (!rows.length) throw new RosterError(404, 'Không tìm thấy tuyển thủ.');
  return rows[0];
}

async function checkScope(client, sess, teamId) {
  if (sess.roleLabel === ROLES.ADMIN) return;
  const allowed = teamId && sess.memberId && await client.query(
    `SELECT 1 FROM public.portal_user_scopes
     WHERE workspace_member_id = $1 AND team_id = $2 FOR SHARE`, [sess.memberId, teamId]
  );
  if (!allowed?.rows.length) throw new RosterError(403, 'Đội tuyển nằm ngoài phạm vi phụ trách.');
}

async function receivingTeam(client, schema, teamId) {
  if (!isUuid(teamId)) throw new RosterError(400, 'Vui lòng chọn đội tuyển hợp lệ.');
  const { rows } = await client.query(
    `SELECT id, name, "teamStatus" FROM "${schema}"._team WHERE id = $1 AND "deletedAt" IS NULL FOR SHARE`, [teamId]
  );
  if (!rows.length) throw new RosterError(404, 'Không tìm thấy đội tuyển.');
  if (!['ACTIVE', 'RECRUITING'].includes(rows[0].teamStatus)) {
    throw new RosterError(409, 'Đội tuyển đang ngừng hoạt động.');
  }
  return rows[0];
}

function requireFreeAgent(player) {
  if (player.teamId || player.contractStatus === 'ACTIVE') {
    throw new RosterError(409, 'Tuyển thủ phải rời đội cũ và hết ràng buộc hợp đồng trước khi gia nhập đội mới.');
  }
}

async function audit(client, sess, action, targetType, targetId, details = {}) {
  await client.query(
    `INSERT INTO public.portal_audit_logs (actor_email, actor_role, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [sess.email, sess.roleLabel, action, targetType, targetId, JSON.stringify(details)]
  );
}

function contract(player) {
  if (!player?.contractStatus && !player?.contractStartDate && !player?.contractEndDate) return null;
  const { contractStatus, contractStartDate, contractEndDate } = player;
  return { contractStatus, contractStartDate, contractEndDate };
}

async function recordHistory(client, sess, action, before, after, reason = null) {
  await client.query(
    `INSERT INTO public.portal_player_history
      (player_id, action, from_team_id, to_team_id, before_contract, after_contract, reason, actor_email)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)`,
    [before?.id || after.id, action, before?.teamId, after?.teamId, contract(before), contract(after), reason, sess.email]
  );
}

async function cancelPending(client, playerId, reviewer) {
  await client.query(
    `UPDATE public.portal_team_applications SET status = 'CANCELLED', reviewed_by = $1, updated_at = now()
     WHERE player_id = $2 AND status = 'PENDING'`, [reviewer, playerId]
  );
}

// Accepting an application and direct assignments both start with an unsigned roster slot.
async function changeTeam(client, schema, sess, player, teamId, reason) {
  if (player.contractStatus === 'ACTIVE') {
    throw new RosterError(409, 'Cần chấm dứt hợp đồng đang hiệu lực trước khi chuyển hoặc rời đội.');
  }
  await client.query(
    `UPDATE "${schema}"._player SET "teamId" = $1, "contractStatus" = NULL,
            "contractStartDate" = NULL, "contractEndDate" = NULL, "updatedAt" = now(),
            "updatedByName" = $2, "updatedByWorkspaceMemberId" = $3 WHERE id = $4`,
    [teamId, sess.fullName, sess.memberId || null, player.id]
  );
  if (teamId) await cancelPending(client, player.id, 'system-superseded');
  const action = !teamId ? 'EXIT' : player.teamId ? 'TRANSFER' : 'JOIN';
  await recordHistory(client, sess, action, player, { id: player.id, teamId }, reason);
}

module.exports = {
  RosterError, effectiveStatus, mutate, lockPlayer, checkScope, receivingTeam, requireFreeAgent,
  audit, recordHistory, cancelPending, changeTeam,
};
