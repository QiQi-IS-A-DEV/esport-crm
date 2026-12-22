'use strict';

const { ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds } = require('../../utils/scope');
const { revokeSessionsForEmail } = require('../auth/sessionStore');
const {
  RosterError, effectiveStatus, mutate, lockPlayer, checkScope, receivingTeam, audit, recordHistory,
  changeTeam, cancelPending,
} = require('./roster');

async function handleListPlayers(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;

  const url = new URL(req.url, 'http://localhost');
  const filterTeamId = url.searchParams.get('teamId');

  const allowedTeamIds = await getAllowedTeamIds(sess);
  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const params = [];
  const clauses = [`p."deletedAt" IS NULL`];

  if (allowedTeamIds !== null) {
    if (allowedTeamIds.length === 0) {
      return sendJson(res, 200, { players: [], canEdit: sess.roleLabel === ROLES.TEAM_OPS });
    }
    params.push(allowedTeamIds);
    clauses.push(`p."teamId" = ANY($${params.length}::uuid[])`);
  }

  if (filterTeamId) {
    if (!isUuid(filterTeamId)) return sendJson(res, 400, { error: 'teamId không hợp lệ.' });
    if (allowedTeamIds !== null && !allowedTeamIds.includes(filterTeamId)) {
      return sendJson(res, 403, { error: 'Bạn không có quyền xem tuyển thủ của đội này.' });
    }
    params.push(filterTeamId);
    clauses.push(`p."teamId" = $${params.length}`);
  }

  const result = await pool.query(
    `SELECT p.id, p.name, p.nickname, p."inGameRole",
            p."emailPrimaryEmail" AS email, p."phonePrimaryPhoneNumber" AS phone,
            p."dateOfBirth"::date::text AS "dateOfBirth", ${effectiveStatus} AS "contractStatus",
            p."contractStartDate"::date::text AS "contractStartDate", p."contractEndDate"::date::text AS "contractEndDate",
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

function profile(body) {
  const name = String(body.name || '').trim();
  const nickname = String(body.nickname || '').trim();
  if (name.length < 2 || !nickname) throw new RosterError(400, 'Vui lòng nhập họ tên và Nickname (IGN).');
  return [
    name, nickname, String(body.inGameRole || '').trim() || null,
    String(body.email || '').trim().toLowerCase() || null, String(body.phone || '').trim() || null,
    body.dateOfBirth || null,
  ];
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateDates(start, end, today) {
  if (!isDate(start) || !isDate(end) || end < start || end < today) {
    throw new RosterError(400, 'Cần đủ hai ngày hợp lệ. Ngày kết thúc không được trước ngày bắt đầu hoặc trước hôm nay.');
  }
}

async function handleCreatePlayer(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;
  const body = await readJsonBody(req);
  const teamId = body.teamId || null;
  if (teamId && !isUuid(teamId)) return sendJson(res, 400, { error: 'teamId không hợp lệ.' });

  return mutate(res, async (client, schema) => {
    const fields = profile(body);
    await checkScope(client, sess, teamId);
    if (teamId) await receivingTeam(client, schema, teamId);
    if (body.contractStatus || body.contractStartDate || body.contractEndDate) {
      if (!teamId || body.contractStatus !== 'ACTIVE') {
        throw new RosterError(400, 'Hợp đồng mới cần đội tuyển và trạng thái ACTIVE.');
      }
      const { rows: [clock] } = await client.query('SELECT CURRENT_DATE::text AS today');
      validateDates(body.contractStartDate, body.contractEndDate, clock.today);
    }

    const { rows: [player] } = await client.query(
      `INSERT INTO "${schema}"._player (
         name, nickname, "inGameRole", "emailPrimaryEmail", "phonePrimaryPhoneNumber",
         "dateOfBirth", "teamId", "contractStatus", "contractStartDate", "contractEndDate",
         "createdBySource", "createdByName", "createdByWorkspaceMemberId",
         "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'MANUAL', $11, $12, 'MANUAL', $11, $12)
       RETURNING id, name, nickname, "teamId", "contractStatus",
         "contractStartDate"::date::text AS "contractStartDate", "contractEndDate"::date::text AS "contractEndDate"`,
      [...fields, teamId, body.contractStatus || null, body.contractStartDate || null,
        body.contractEndDate || null, sess.fullName, sess.memberId || null]
    );
    if (teamId) await recordHistory(client, sess, 'JOIN', null, { id: player.id, teamId });
    if (player.contractStatus) await recordHistory(client, sess, 'SIGN', { id: player.id, teamId }, player);
    await audit(client, sess, 'CREATE_PLAYER', 'PLAYER', player.id, { nickname: player.nickname, teamId });
    return { player, message: `Đã thêm tuyển thủ "${player.nickname}".` };
  }, 201);
}

// Older clients submit the whole form. A status change must follow the same lifecycle as an explicit action.
function formAction(player, body, teamId) {
  if (teamId !== player.teamId) return teamId ? 'TRANSFER' : 'EXIT';
  const status = Object.hasOwn(body, 'contractStatus') ? body.contractStatus || null : player.contractStatus;
  const datesUnchanged = ['contractStartDate', 'contractEndDate'].every(
    key => !Object.hasOwn(body, key) || (body[key] || null) === player[key]
  );
  if (status === player.contractStatus && datesUnchanged) return null;
  if (status === 'TERMINATED' && datesUnchanged) return 'TERMINATE';
  if (status === 'ACTIVE') return player.contractStatus === 'ACTIVE' ? 'RENEW' : 'SIGN';
  throw new RosterError(409, 'Không thể sửa trực tiếp lịch sử hợp đồng. Hãy ký, gia hạn hoặc chấm dứt hợp đồng.');
}

async function updateContract(client, schema, sess, player, action, body, reason) {
  const active = player.contractStatus === 'ACTIVE';
  const next = { ...player };
  if (action === 'TERMINATE') {
    if (!active) throw new RosterError(409, 'Không có hợp đồng đang hiệu lực để chấm dứt.');
    next.contractStatus = 'TERMINATED';
  } else {
    if (!player.teamId) throw new RosterError(409, 'Tuyển thủ cần có đội trước khi ký hợp đồng.');
    await receivingTeam(client, schema, player.teamId);
    if (action === 'SIGN') {
      if (active) throw new RosterError(409, 'Tuyển thủ đang có hợp đồng. Hãy dùng chức năng gia hạn.');
      next.contractStartDate = body.contractStartDate;
    } else if (action === 'RENEW') {
      if ((!active && player.contractStatus !== 'EXPIRED') || !player.contractEndDate) {
        throw new RosterError(409, 'Không có hợp đồng phù hợp để gia hạn.');
      }
      if ((body.contractStartDate && body.contractStartDate !== player.contractStartDate)
         || body.contractEndDate <= player.contractEndDate) {
        throw new RosterError(400, 'Gia hạn phải giữ ngày bắt đầu và tăng ngày kết thúc.');
      }
    } else {
      throw new RosterError(400, 'Thao tác hợp đồng không hợp lệ.');
    }
    next.contractStatus = 'ACTIVE';
    next.contractEndDate = body.contractEndDate;
    validateDates(next.contractStartDate, next.contractEndDate, player.today);
  }

  await client.query(
    `UPDATE "${schema}"._player SET "contractStatus" = $1, "contractStartDate" = $2,
       "contractEndDate" = $3, "updatedAt" = now(), "updatedByName" = $4, "updatedByWorkspaceMemberId" = $5
     WHERE id = $6`,
    [next.contractStatus, next.contractStartDate, next.contractEndDate, sess.fullName, sess.memberId || null, player.id]
  );
  await recordHistory(client, sess, action, player, next, reason);
}

async function handleUpdatePlayer(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'playerId không hợp lệ.' });
  const body = await readJsonBody(req);
  const requested = String(body.action || '').trim().toUpperCase();
  const reason = String(body.reason || '').trim() || null;
  if (reason?.length > 500) return sendJson(res, 400, { error: 'Lý do tối đa 500 ký tự.' });
  if (body.teamId && !isUuid(body.teamId)) return sendJson(res, 400, { error: 'teamId không hợp lệ.' });

  return mutate(res, async (client, schema) => {
    const player = await lockPlayer(client, schema, params.id);
    await checkScope(client, sess, player.teamId);
    const teamId = requested === 'EXIT' ? null :
      Object.hasOwn(body, 'teamId') ? (body.teamId || '').toLowerCase() || null : player.teamId;
    const action = requested || formAction(player, body, teamId);
    if (action === 'TRANSFER' || action === 'EXIT') {
      if (teamId === player.teamId || (action === 'TRANSFER' && !teamId)) {
        throw new RosterError(400, 'Vui lòng chọn đội đích khác đội hiện tại.');
      }
      if (teamId) {
        await checkScope(client, sess, teamId);
        await receivingTeam(client, schema, teamId);
      }
      if (body.contractStatus === 'ACTIVE') throw new RosterError(409, 'Hãy ký hợp đồng sau khi chuyển đội.');
      await changeTeam(client, schema, sess, player, teamId, reason);
    } else if (action) {
      if (teamId !== player.teamId) throw new RosterError(409, 'Không thể thay đổi đội khi xử lý hợp đồng.');
      await updateContract(client, schema, sess, player, action, body, reason);
    }
    if (!requested && (!action || Object.hasOwn(body, 'name') || Object.hasOwn(body, 'nickname'))) {
      await client.query(
        `UPDATE "${schema}"._player SET name = $1, nickname = $2, "inGameRole" = $3,
         "emailPrimaryEmail" = $4, "phonePrimaryPhoneNumber" = $5, "dateOfBirth" = $6,
         "updatedAt" = now(), "updatedByName" = $7, "updatedByWorkspaceMemberId" = $8 WHERE id = $9`,
        [...profile(body), sess.fullName, sess.memberId || null, player.id]
      );
    }
    await audit(client, sess, 'UPDATE_PLAYER', 'PLAYER', player.id, { action, teamId, reason });
    return { message: 'Đã cập nhật hồ sơ tuyển thủ.' };
  });
}

async function handleDeletePlayer(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'playerId không hợp lệ.' });

  return mutate(res, async (client, schema) => {
    const player = await lockPlayer(client, schema, params.id);
    await checkScope(client, sess, player.teamId);
    await client.query(`UPDATE "${schema}"._player SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [player.id]);
    const accounts = await client.query(
      `UPDATE public.portal_player_accounts SET is_active = false, updated_at = now()
       WHERE player_id = $1 RETURNING email`, [player.id]
    );
    await cancelPending(client, player.id, 'system-player-deleted');
    await recordHistory(client, sess, 'DELETE', player, null);
    await audit(client, sess, 'DELETE_PLAYER', 'PLAYER', player.id, { nickname: player.nickname });
    for (const account of accounts.rows) await revokeSessionsForEmail(account.email);
    return { message: `Đã xóa tuyển thủ "${player.nickname}".` };
  });
}

async function handlePlayerHistory(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS, ROLES.PLAYER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'playerId không hợp lệ.' });
  if (sess.roleLabel === ROLES.PLAYER && sess.playerId !== params.id.toLowerCase()) {
    return sendJson(res, 403, { error: 'Bạn chỉ có thể xem lịch sử của mình.' });
  }
  const teams = sess.roleLabel === ROLES.TEAM_OPS ? await getAllowedTeamIds(sess) : null;
  const { databaseSchema: schema } = await getWorkspaceMeta();
  const { rows: [player] } = await pool.query(
    `SELECT "teamId" FROM "${schema}"._player WHERE id = $1 AND ("deletedAt" IS NULL OR $2)`,
    [params.id, sess.roleLabel === ROLES.ADMIN]
  );
  if (!player) return sendJson(res, 404, { error: 'Không tìm thấy tuyển thủ.' });
  if (teams && !teams.includes(player.teamId)) return sendJson(res, 403, { error: 'Tuyển thủ nằm ngoài phạm vi phụ trách.' });

  const { rows } = await pool.query(
    `SELECT h.action, h.from_team_id, h.to_team_id, f.name AS from_team_name, t.name AS to_team_name,
            h.before_contract, h.after_contract, h.reason, h.created_at
     FROM public.portal_player_history h
     LEFT JOIN "${schema}"._team f ON f.id = h.from_team_id
     LEFT JOIN "${schema}"._team t ON t.id = h.to_team_id
     WHERE h.player_id = $1 AND ($2::uuid[] IS NULL OR
       ((h.from_team_id IS NULL OR h.from_team_id = ANY($2::uuid[])) AND
        (h.to_team_id IS NULL OR h.to_team_id = ANY($2::uuid[]))))
     ORDER BY h.id DESC`, [params.id, teams]
  );
  return sendJson(res, 200, { history: rows });
}

module.exports = { handleListPlayers, handleCreatePlayer, handleUpdatePlayer, handleDeletePlayer, handlePlayerHistory };
