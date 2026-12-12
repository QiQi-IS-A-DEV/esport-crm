'use strict';

const { ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds, isTeamAllowed, logAudit } = require('../../utils/scope');

const VALID_CONTRACT_STATUSES = new Set(ENUM_OPTIONS.contractStatus.map((o) => o.value));

async function handleListPlayers(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;

  const url = new URL(req.url, 'http://localhost');
  const filterTeamId = url.searchParams.get('teamId');
  const includeFreeAgents = url.searchParams.get('includeFreeAgents') === 'true' && (sess.roleLabel === ROLES.ADMIN || sess.roleLabel === ROLES.TEAM_OPS);

  const allowedTeamIds = await getAllowedTeamIds(sess);
  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const params = [];
  const clauses = [`p."deletedAt" IS NULL`];

  if (allowedTeamIds !== null) {
    if (allowedTeamIds.length === 0 && !includeFreeAgents) {
      return sendJson(res, 200, { players: [], canEdit: sess.roleLabel === ROLES.TEAM_OPS });
    }
    params.push(allowedTeamIds);
    clauses.push(includeFreeAgents ? `(p."teamId" = ANY($${params.length}::uuid[]) OR p."teamId" IS NULL)` : `p."teamId" = ANY($${params.length}::uuid[])`);
  }

  if (filterTeamId && isUuid(filterTeamId)) {
    if (allowedTeamIds !== null && !allowedTeamIds.includes(filterTeamId)) {
      return sendJson(res, 403, { error: 'Bạn không có quyền xem tuyển thủ của đội này.' });
    }
    params.push(filterTeamId);
    clauses.push(`p."teamId" = $${params.length}`);
  }

  const result = await pool.query(
    `SELECT p.id, p.name, p.nickname, p."inGameRole",
            p."emailPrimaryEmail" AS email, p."phonePrimaryPhoneNumber" AS phone,
            p."dateOfBirth", p."contractStatus", p."contractStartDate", p."contractEndDate",
            p."teamId", t.name AS team_name, t."gameTitle" AS team_game
     FROM "${schema}"._player p
     LEFT JOIN "${schema}"._team t ON t.id = p."teamId" AND t."deletedAt" IS NULL
     WHERE ${clauses.join(' AND ')}
     ORDER BY p."createdAt" DESC`,
    params
  );

  return sendJson(res, 200, {
    players: result.rows,
    canEdit: sess.roleLabel === ROLES.ADMIN || sess.roleLabel === ROLES.TEAM_OPS,
  });
}

async function handleCreatePlayer(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const nickname = String(body.nickname || '').trim();
  const inGameRole = String(body.inGameRole || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const dateOfBirth = body.dateOfBirth ? String(body.dateOfBirth).trim() : null;
  const teamId = body.teamId ? String(body.teamId).trim() : null;
  const contractStatus = body.contractStatus ? String(body.contractStatus).trim() : null;
  const contractStartDate = body.contractStartDate ? String(body.contractStartDate).trim() : null;
  const contractEndDate = body.contractEndDate ? String(body.contractEndDate).trim() : null;

  if (name.length < 2 || !nickname) {
    return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ Họ tên và Nickname (IGN).' });
  }
  if (contractStatus && !VALID_CONTRACT_STATUSES.has(contractStatus)) {
    return sendJson(res, 400, { error: 'Trạng thái hợp đồng không hợp lệ.' });
  }
  if (sess.roleLabel === ROLES.TEAM_OPS && (!teamId || !(await isTeamAllowed(sess, teamId)))) {
    return sendJson(res, 403, { error: 'Team Operations Staff chỉ được thêm tuyển thủ vào đội mình phụ trách.' });
  }
  if (teamId && !isUuid(teamId)) return sendJson(res, 400, { error: 'teamId không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  try {
    const ins = await pool.query(
      `INSERT INTO "${ws.databaseSchema}"._player (
         name, nickname, "inGameRole", "emailPrimaryEmail", "phonePrimaryPhoneNumber",
         "dateOfBirth", "teamId", "contractStatus", "contractStartDate", "contractEndDate",
         "createdBySource", "createdByName", "createdByWorkspaceMemberId",
         "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'MANUAL', $11, $12, 'MANUAL', $11, $12)
       RETURNING id, name, nickname`,
      [
        name, nickname, inGameRole || null, email || null, phone || null,
        dateOfBirth, teamId, contractStatus, contractStartDate, contractEndDate,
        sess.fullName, sess.memberId || null,
      ]
    );
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'CREATE_PLAYER', targetType: 'PLAYER', targetId: ins.rows[0].id, details: { name, nickname, teamId } });
    return sendJson(res, 201, { player: ins.rows[0], message: `Đã thêm tuyển thủ "${nickname}".` });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể thêm tuyển thủ: ${err.message}` });
  }
}

async function handleUpdatePlayer(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;

  const playerId = params.id;
  if (!isUuid(playerId)) return sendJson(res, 400, { error: 'playerId không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const curRes = await pool.query(
    `SELECT id, "teamId" FROM "${schema}"._player WHERE id = $1 AND "deletedAt" IS NULL`,
    [playerId]
  );
  if (curRes.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy tuyển thủ.' });

  const currentTeamId = curRes.rows[0].teamId;
  if (sess.roleLabel === ROLES.TEAM_OPS && currentTeamId && !(await isTeamAllowed(sess, currentTeamId))) {
    return sendJson(res, 403, { error: 'Tuyển thủ này không thuộc đội tuyển bạn phụ trách.' });
  }

  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const nickname = String(body.nickname || '').trim();
  const inGameRole = String(body.inGameRole || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const dateOfBirth = body.dateOfBirth ? String(body.dateOfBirth).trim() : null;
  const targetTeamId = body.teamId ? String(body.teamId).trim() : null;
  const contractStatus = body.contractStatus ? String(body.contractStatus).trim() : null;
  const contractStartDate = body.contractStartDate ? String(body.contractStartDate).trim() : null;
  const contractEndDate = body.contractEndDate ? String(body.contractEndDate).trim() : null;

  if (name.length < 2 || !nickname) return sendJson(res, 400, { error: 'Họ tên và Nickname không được để trống.' });
  if (contractStatus && !VALID_CONTRACT_STATUSES.has(contractStatus)) {
    return sendJson(res, 400, { error: 'Trạng thái hợp đồng không hợp lệ.' });
  }
  if (sess.roleLabel === ROLES.TEAM_OPS && !currentTeamId && !targetTeamId) {
    return sendJson(res, 403, { error: 'Vui lòng chọn một đội tuyển thuộc phạm vi của bạn để tiếp nhận tuyển thủ tự do.' });
  }
  if (targetTeamId && (!isUuid(targetTeamId) || !(await isTeamAllowed(sess, targetTeamId)))) {
    return sendJson(res, 403, { error: 'Không thể chuyển tuyển thủ sang đội ngoài phạm vi phụ trách.' });
  }

  try {
    await pool.query(
      `UPDATE "${schema}"._player
       SET name = $1, nickname = $2, "inGameRole" = $3, "emailPrimaryEmail" = $4,
           "phonePrimaryPhoneNumber" = $5, "dateOfBirth" = $6, "teamId" = $7,
           "contractStatus" = $8, "contractStartDate" = $9, "contractEndDate" = $10,
           "updatedAt" = now(), "updatedByName" = $11, "updatedByWorkspaceMemberId" = $12
       WHERE id = $13 AND "deletedAt" IS NULL`,
      [
        name, nickname, inGameRole || null, email || null, phone || null,
        dateOfBirth, targetTeamId, contractStatus, contractStartDate, contractEndDate,
        sess.fullName, sess.memberId || null, playerId,
      ]
    );
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'UPDATE_PLAYER', targetType: 'PLAYER', targetId: playerId, details: { nickname, contractStatus, teamId: targetTeamId } });
    return sendJson(res, 200, { message: `Đã cập nhật hồ sơ & hợp đồng cho "${nickname}".` });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể cập nhật: ${err.message}` });
  }
}

async function handleDeletePlayer(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;

  const playerId = params.id;
  if (!isUuid(playerId)) return sendJson(res, 400, { error: 'playerId không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const curRes = await pool.query(
    `SELECT id, nickname, "teamId" FROM "${schema}"._player WHERE id = $1 AND "deletedAt" IS NULL`,
    [playerId]
  );
  if (curRes.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy tuyển thủ.' });

  const currentTeamId = curRes.rows[0].teamId;
  if (sess.roleLabel === ROLES.TEAM_OPS && (!currentTeamId || !(await isTeamAllowed(sess, currentTeamId)))) {
    return sendJson(res, 403, { error: 'Không có quyền xóa tuyển thủ ngoài đội phụ trách.' });
  }

  await pool.query(`UPDATE "${schema}"._player SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [playerId]);
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'DELETE_PLAYER', targetType: 'PLAYER', targetId: playerId, details: { nickname: curRes.rows[0].nickname } });
  return sendJson(res, 200, { message: `Đã xóa tuyển thủ "${curRes.rows[0].nickname}".` });
}

module.exports = {
  handleListPlayers,
  handleCreatePlayer,
  handleUpdatePlayer,
  handleDeletePlayer,
};
