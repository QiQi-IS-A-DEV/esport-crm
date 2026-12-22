'use strict';

const { ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds } = require('../../utils/scope');
const {
  RosterError, effectiveStatus, mutate, lockPlayer, checkScope, receivingTeam, requireFreeAgent, audit, changeTeam,
} = require('./roster');

async function handleTeamOpsData(req, res) {
  const sess = await requireAuth(req, res, [ROLES.TEAM_OPS, ROLES.ADMIN]);
  if (!sess) return;

  const allowedTeamIds = await getAllowedTeamIds(sess);
  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  if (allowedTeamIds !== null && allowedTeamIds.length === 0) {
    return sendJson(res, 200, { apps: [], players: [], teams: [] });
  }

  const appScopeSql = allowedTeamIds === null ? '' : 'WHERE a.team_id = ANY($1::uuid[])';
  const playerScopeSql = allowedTeamIds === null ? '' : 'AND p."teamId" = ANY($1::uuid[])';
  const teamScopeSql = allowedTeamIds === null ? '' : 'AND t.id = ANY($1::uuid[])';
  const params = allowedTeamIds === null ? [] : [allowedTeamIds];

  const [apps, players, teams] = await Promise.all([
    pool.query(
      `SELECT a.id, a.player_id, a.player_email, a.team_id, a.message, a.status, a.rejection_reason, a.created_at,
              p.name AS player_name, p.nickname AS player_nickname, p."inGameRole" AS player_role,
              t.name AS team_name, t."gameTitle" AS team_game
       FROM public.portal_team_applications a
       LEFT JOIN "${schema}"._player p ON p.id = a.player_id AND p."deletedAt" IS NULL
       LEFT JOIN "${schema}"._team t ON t.id = a.team_id
       ${appScopeSql}
       ORDER BY (a.status = 'PENDING') DESC, a.created_at DESC
       LIMIT 50`,
      params
    ),
    pool.query(
      `SELECT p.id, p.name, p.nickname, p."inGameRole", ${effectiveStatus} AS "contractStatus", p."contractStartDate", p."contractEndDate", p."teamId", t.name AS team_name
       FROM "${schema}"._player p
       LEFT JOIN "${schema}"._team t ON t.id = p."teamId"
       WHERE p."deletedAt" IS NULL ${playerScopeSql}
       ORDER BY p."createdAt" DESC`,
      params
    ),
    pool.query(
      `SELECT t.id, t.name, t."gameTitle", t."teamManager", t."teamStatus"
       FROM "${schema}"._team t
       WHERE t."deletedAt" IS NULL ${teamScopeSql}
       ORDER BY t.name ASC`,
      params
    ),
  ]);

  return sendJson(res, 200, { apps: apps.rows, players: players.rows, teams: teams.rows });
}

async function handleTeamOpsDecide(req, res) {
  const sess = await requireAuth(req, res, [ROLES.TEAM_OPS, ROLES.ADMIN]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const appId = String(body.applicationId || '').trim();
  const action = String(body.action || '').toUpperCase();
  if (!isUuid(appId)) return sendJson(res, 400, { error: 'Thiếu hoặc sai applicationId.' });
  if (!['APPROVE', 'REJECT'].includes(action)) {
    return sendJson(res, 400, { error: 'action phải là APPROVE hoặc REJECT.' });
  }

  const reason = action === 'REJECT' ? String(body.reason || body.rejectionReason || '').trim() : null;
  if (action === 'REJECT' && (!reason || reason.length > 500)) {
    return sendJson(res, 400, { error: 'Nhập lý do từ chối từ 1 đến 500 ký tự.' });
  }

  return mutate(res, async (client, schema) => {
    // Only locate the player here. The conditional UPDATE below decides the winner.
    const { rows: [app] } = await client.query(
      `SELECT team_id, player_id FROM public.portal_team_applications WHERE id = $1`, [appId]
    );
    if (!app) throw new RosterError(404, 'Không tìm thấy đơn.');
    const player = await lockPlayer(client, schema, app.player_id);
    await checkScope(client, sess, app.team_id);
    if (action === 'APPROVE') await receivingTeam(client, schema, app.team_id);

    const decision = await client.query(
      `UPDATE public.portal_team_applications
       SET status = $1, reviewed_by = $2, rejection_reason = $3, updated_at = now()
       WHERE id = $4 AND player_id = $5 AND team_id = $6 AND status = 'PENDING' RETURNING id`,
      [action === 'APPROVE' ? 'APPROVED' : 'REJECTED', sess.email, reason, appId, player.id, app.team_id]
    );
    if (!decision.rows.length) throw new RosterError(409, 'Đơn không còn ở trạng thái chờ duyệt.');
    if (action === 'APPROVE') {
      requireFreeAgent(player);
      await changeTeam(client, schema, sess, player, app.team_id, 'Duyệt đơn gia nhập đội');
    }
    await audit(client, sess, `${action}_TEAM_APP`, 'TEAM_APPLICATION', appId, { teamId: app.team_id, playerId: player.id, reason });
    return {
      message: action === 'APPROVE'
        ? 'Đã duyệt tuyển thủ vào đội. Hợp đồng chưa ký.'
        : 'Đã từ chối đơn gia nhập đội.',
    };
  });
}

module.exports = { handleTeamOpsData, handleTeamOpsDecide };
