'use strict';

const { ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, logAudit } = require('../../utils/scope');

async function handlePlayerDashboard(req, res) {
  const sess = await requireAuth(req, res, [ROLES.PLAYER]);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const [playerRes, teamsRes, appsRes] = await Promise.all([
    pool.query(
      `SELECT p.id, p.name, p.nickname, p."inGameRole", p."emailPrimaryEmail" AS email,
              p."phonePrimaryPhoneNumber" AS phone, p."dateOfBirth",
              p."contractStatus", p."contractStartDate", p."contractEndDate",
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
      `SELECT a.id, a.team_id, t.name AS team_name, t."gameTitle" AS team_game, a.message, a.status, a.created_at
       FROM public.portal_team_applications a
       LEFT JOIN "${schema}"._team t ON t.id = a.team_id
       WHERE a.player_id = $1
       ORDER BY a.created_at DESC
       LIMIT 20`,
      [sess.playerId]
    ),
  ]);

  return sendJson(res, 200, {
    player: playerRes.rows[0] || null,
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

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  try {
    await pool.query(
      `UPDATE "${schema}"._player
       SET nickname = $1, "inGameRole" = $2, "phonePrimaryPhoneNumber" = $3, "dateOfBirth" = $4, "updatedAt" = now()
       WHERE id = $5 AND "deletedAt" IS NULL`,
      [nickname, inGameRole || null, phone || null, dob || null, sess.playerId]
    );
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'UPDATE_OWN_PROFILE', targetType: 'PLAYER', targetId: sess.playerId });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể cập nhật (kiểm tra tuổi >= 14 hoặc trùng IGN): ${err.message}` });
  }
  return sendJson(res, 200, { message: 'Đã cập nhật hồ sơ tuyển thủ lên Supabase!' });
}

async function handlePlayerApplyTeam(req, res) {
  const sess = await requireAuth(req, res, [ROLES.PLAYER]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const teamId = String(body.teamId || '').trim();
  const message = String(body.message || '').trim().slice(0, 300);
  if (!isUuid(teamId)) return sendJson(res, 400, { error: 'Vui lòng chọn đội tuyển hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const [teamRes, playerRes] = await Promise.all([
    pool.query(`SELECT id, name, "teamStatus" FROM "${schema}"._team WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`, [teamId]),
    pool.query(`SELECT id, "teamId" FROM "${schema}"._player WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`, [sess.playerId]),
  ]);
  if (teamRes.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy đội tuyển.' });
  if (!['ACTIVE', 'RECRUITING'].includes(teamRes.rows[0].teamStatus)) {
    return sendJson(res, 400, { error: 'Đội tuyển này hiện đang ngừng hoạt động (Inactive), không nhận đơn.' });
  }
  if (playerRes.rows[0]?.teamId === teamId) {
    return sendJson(res, 409, { error: 'Bạn hiện đã là thành viên của đội tuyển này.' });
  }

  const dup = await pool.query(
    `SELECT id FROM public.portal_team_applications WHERE player_id = $1 AND team_id = $2 AND status = 'PENDING' LIMIT 1`,
    [sess.playerId, teamId]
  );
  if (dup.rows.length > 0) {
    return sendJson(res, 409, { error: 'Bạn đã gửi yêu cầu gia nhập đội này và đang chờ duyệt.' });
  }

  const ins = await pool.query(
    `INSERT INTO public.portal_team_applications (player_id, player_email, team_id, message, status) VALUES ($1, $2, $3, $4, 'PENDING') RETURNING id`,
    [sess.playerId, sess.email, teamId, message]
  );
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'APPLY_TEAM', targetType: 'TEAM_APPLICATION', targetId: ins.rows[0].id, details: { teamId, teamName: teamRes.rows[0].name } });
  return sendJson(res, 201, { applicationId: ins.rows[0].id, message: 'Đã gửi yêu cầu gia nhập đội! Chờ Team Operations Staff duyệt.' });
}

async function handleWithdrawApplication(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.PLAYER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID đơn không hợp lệ.' });

  const upd = await pool.query(
    `UPDATE public.portal_team_applications
     SET status = 'WITHDRAWN', updated_at = now()
     WHERE id = $1 AND player_id = $2 AND status = 'PENDING'
     RETURNING id`,
    [params.id, sess.playerId]
  );
  if (upd.rows.length === 0) {
    return sendJson(res, 404, { error: 'Không tìm thấy đơn đang chờ duyệt để hủy.' });
  }
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'WITHDRAW_TEAM_APP', targetType: 'TEAM_APPLICATION', targetId: params.id });
  return sendJson(res, 200, { message: 'Đã hủy đơn xin gia nhập đội.' });
}

module.exports = {
  handlePlayerDashboard,
  handlePlayerProfileUpdate,
  handlePlayerApplyTeam,
  handleWithdrawApplication,
};
