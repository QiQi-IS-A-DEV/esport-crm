'use strict';

const { ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth } = require('../../utils/scope');
const {
  RosterError, effectiveStatus, mutate, lockPlayer, receivingTeam, requireFreeAgent, audit,
} = require('../teamops/roster');

async function handlePlayerDashboard(req, res) {
  const sess = await requireAuth(req, res, [ROLES.PLAYER]);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const [playerRes, teamsRes, appsRes] = await Promise.all([
    pool.query(
      `SELECT p.id, p.name, p.nickname, p."inGameRole", p."emailPrimaryEmail" AS email,
              p."phonePrimaryPhoneNumber" AS phone, p."dateOfBirth",
              ${effectiveStatus} AS "contractStatus", p."contractStartDate", p."contractEndDate",
              p."teamId", t.name AS team_name, t."gameTitle" AS team_game, t."teamManager" AS team_manager
       FROM "${schema}"._player p
       LEFT JOIN "${schema}"._team t ON t.id = p."teamId" AND t."deletedAt" IS NULL
       WHERE p.id = $1 AND p."deletedAt" IS NULL`,
      [sess.playerId]
    ),
    pool.query(
      `SELECT id, name, "gameTitle", "teamManager", "teamStatus"
       FROM "${schema}"._team
       WHERE "deletedAt" IS NULL AND "teamStatus" IN ('ACTIVE', 'RECRUITING')
       ORDER BY name ASC`
    ),
    pool.query(
      `SELECT a.id, a.team_id, t.name AS team_name, t."gameTitle" AS team_game, a.message, a.status, a.rejection_reason, a.created_at
       FROM public.portal_team_applications a
       LEFT JOIN "${schema}"._team t ON t.id = a.team_id
       WHERE a.player_id = $1
       ORDER BY (a.status = 'PENDING') DESC, a.created_at DESC
       LIMIT 20`,
      [sess.playerId]
    ),
  ]);

  if (!playerRes.rows.length) return sendJson(res, 404, { error: 'Không tìm thấy tuyển thủ.' });
  return sendJson(res, 200, {
    player: playerRes.rows[0],
    teams: teamsRes.rows,
    applications: appsRes.rows,
  });
}

async function handlePlayerProfileUpdate(req, res) {
  const sess = await requireAuth(req, res, [ROLES.PLAYER]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const nickname = String(body.nickname || '').trim();
  const inGameRole = String(body.inGameRole || '').trim();
  const phone = String(body.phone || '').trim();
  const dob = body.dateOfBirth ? String(body.dateOfBirth).trim() : null;
  if (!nickname) return sendJson(res, 400, { error: 'Nickname (IGN) không được để trống.' });

  return mutate(res, async (client, schema) => {
    const updated = await client.query(
      `UPDATE "${schema}"._player
       SET nickname = $1, "inGameRole" = $2, "phonePrimaryPhoneNumber" = $3, "dateOfBirth" = $4, "updatedAt" = now()
       WHERE id = $5 AND "deletedAt" IS NULL`,
      [nickname, inGameRole || null, phone || null, dob || null, sess.playerId]
    );
    if (!updated.rowCount) throw new RosterError(404, 'Không tìm thấy tuyển thủ.');
    await audit(client, sess, 'UPDATE_OWN_PROFILE', 'PLAYER', sess.playerId);
    return { message: 'Đã cập nhật hồ sơ tuyển thủ.' };
  });
}

async function handlePlayerApplyTeam(req, res) {
  const sess = await requireAuth(req, res, [ROLES.PLAYER]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const teamId = String(body.teamId || '').trim();
  const message = String(body.message || '').trim().slice(0, 300);
  if (!isUuid(teamId)) return sendJson(res, 400, { error: 'Vui lòng chọn đội tuyển hợp lệ.' });

  return mutate(res, async (client, schema) => {
    const player = await lockPlayer(client, schema, sess.playerId);
    requireFreeAgent(player);
    const team = await receivingTeam(client, schema, teamId);
    const { rows } = await client.query(
      `INSERT INTO public.portal_team_applications (player_id, player_email, team_id, message, status)
       VALUES ($1, $2, $3, $4, 'PENDING') RETURNING id`,
      [player.id, sess.email, team.id, message]
    );
    await audit(client, sess, 'APPLY_TEAM', 'TEAM_APPLICATION', rows[0].id, { teamId, teamName: team.name });
    return { applicationId: rows[0].id, message: 'Đã gửi đơn gia nhập đội. Đơn đang chờ xét duyệt.' };
  }, 201);
}

async function handleWithdrawApplication(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.PLAYER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID đơn không hợp lệ.' });

  return mutate(res, async (client, schema) => {
    await lockPlayer(client, schema, sess.playerId);
    const upd = await client.query(
      `UPDATE public.portal_team_applications SET status = 'WITHDRAWN', updated_at = now()
       WHERE id = $1 AND player_id = $2 AND status = 'PENDING' RETURNING id`,
      [params.id, sess.playerId]
    );
    if (!upd.rows.length) throw new RosterError(404, 'Không tìm thấy đơn đang chờ duyệt để hủy.');
    await audit(client, sess, 'WITHDRAW_TEAM_APP', 'TEAM_APPLICATION', params.id);
    return { message: 'Đã hủy đơn xin gia nhập đội.' };
  });
}

module.exports = {
  handlePlayerDashboard,
  handlePlayerProfileUpdate,
  handlePlayerApplyTeam,
  handleWithdrawApplication,
};
