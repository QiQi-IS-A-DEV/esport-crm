'use strict';

const { ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds, isTeamAllowed, logAudit } = require('../../utils/scope');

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
      `SELECT a.id, a.player_id, a.player_email, a.team_id, a.message, a.status, a.created_at,
              p.name AS player_name, p.nickname AS player_nickname, p."inGameRole" AS player_role,
              t.name AS team_name, t."gameTitle" AS team_game
       FROM public.portal_team_applications a
       LEFT JOIN "${schema}"._player p ON p.id = a.player_id
       LEFT JOIN "${schema}"._team t ON t.id = a.team_id
       ${appScopeSql}
       ORDER BY a.created_at DESC
       LIMIT 50`,
      params
    ),
    pool.query(
      `SELECT p.id, p.name, p.nickname, p."inGameRole", p."contractStatus", p."contractStartDate", p."contractEndDate", p."teamId", t.name AS team_name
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

  const appRes = await pool.query(`SELECT * FROM public.portal_team_applications WHERE id = $1`, [appId]);
  if (appRes.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy đơn.' });
  const appRow = appRes.rows[0];
  if (appRow.status !== 'PENDING') {
    return sendJson(res, 409, { error: `Đơn này đã ở trạng thái "${appRow.status}", không thể xử lý lại.` });
  }

  if (!(await isTeamAllowed(sess, appRow.team_id))) {
    return sendJson(res, 403, { error: 'Bạn không được phân công duyệt đơn của đội tuyển này.' });
  }

  if (action === 'REJECT') {
    await pool.query(
      `UPDATE public.portal_team_applications SET status = 'REJECTED', reviewed_by = $1, updated_at = now() WHERE id = $2`,
      [sess.email, appId]
    );
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'REJECT_TEAM_APP', targetType: 'TEAM_APPLICATION', targetId: appId });
    return sendJson(res, 200, { message: 'Đã từ chối đơn gia nhập đội.' });
  }

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const teamCheck = await pool.query(
    `SELECT id, "teamStatus" FROM "${schema}"._team WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
    [appRow.team_id]
  );
  if (teamCheck.rows.length === 0 || teamCheck.rows[0].teamStatus === 'INACTIVE') {
    return sendJson(res, 400, { error: 'Đội tuyển không tồn tại hoặc đang Inactive.' });
  }

  const today = new Date().toISOString().slice(0, 10);
  const nextYear = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  try {
    await pool.query(
      `UPDATE "${schema}"._player
       SET "teamId" = $1, "contractStatus" = 'ACTIVE',
           "contractStartDate" = COALESCE("contractStartDate", $2::date),
           "contractEndDate" = COALESCE("contractEndDate", $3::date),
           "updatedAt" = now()
       WHERE id = $4 AND "deletedAt" IS NULL`,
      [appRow.team_id, today, nextYear, appRow.player_id]
    );
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể thêm vào đội: ${err.message}` });
  }

  await Promise.all([
    pool.query(
      `UPDATE public.portal_team_applications SET status = 'APPROVED', reviewed_by = $1, updated_at = now() WHERE id = $2`,
      [sess.email, appId]
    ),
    pool.query(
      `UPDATE public.portal_team_applications SET status = 'CANCELLED', reviewed_by = 'system-superseded', updated_at = now()
       WHERE player_id = $1 AND id <> $2 AND status = 'PENDING'`,
      [appRow.player_id, appId]
    ),
  ]);
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'APPROVE_TEAM_APP', targetType: 'TEAM_APPLICATION', targetId: appId, details: { teamId: appRow.team_id, playerId: appRow.player_id } });
  return sendJson(res, 200, { message: 'Đã duyệt tuyển thủ vào đội & kích hoạt hợp đồng 1 năm!' });
}

module.exports = {
  handleTeamOpsData,
  handleTeamOpsDecide,
};
