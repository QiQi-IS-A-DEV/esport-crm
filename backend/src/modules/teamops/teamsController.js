'use strict';

const { ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds, isTeamAllowed, logAudit } = require('../../utils/scope');

const VALID_GAMES = new Set(ENUM_OPTIONS.gameTitle.map((o) => o.value));
const VALID_STATUSES = new Set(ENUM_OPTIONS.teamStatus.map((o) => o.value));

async function handleListTeams(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS, ROLES.PARTNERSHIP_MANAGER, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;

  const allowedTeamIds = await getAllowedTeamIds(sess);
  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const params = [];
  let whereScope = '';
  if (allowedTeamIds !== null) {
    if (allowedTeamIds.length === 0) return sendJson(res, 200, { teams: [], canEdit: sess.roleLabel === ROLES.TEAM_OPS });
    params.push(allowedTeamIds);
    whereScope = `AND t.id = ANY($1::uuid[])`;
  }

  const result = await pool.query(
    `SELECT t.id, t.name, t."gameTitle", t."teamManager", t."teamStatus",
            t."contactEmailPrimaryEmail" AS "contactEmail",
            t."contactPhonePrimaryPhoneNumber" AS "contactPhone",
            t."createdAt",
            (SELECT COUNT(*)::int FROM "${schema}"._player p WHERE p."teamId" = t.id AND p."deletedAt" IS NULL) AS player_count,
            (SELECT COUNT(*)::int FROM "${schema}"._player p WHERE p."teamId" = t.id AND p."deletedAt" IS NULL AND p."contractStatus" = 'ACTIVE') AS active_player_count,
            (SELECT COUNT(*)::int FROM public.portal_team_applications a WHERE a.team_id = t.id AND a.status = 'PENDING') AS pending_app_count
     FROM "${schema}"._team t
     WHERE t."deletedAt" IS NULL ${whereScope}
     ORDER BY t.name ASC`,
    params
  );

  return sendJson(res, 200, {
    teams: result.rows,
    canEdit: sess.roleLabel === ROLES.ADMIN || sess.roleLabel === ROLES.TEAM_OPS,
  });
}

async function handleCreateTeam(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const gameTitle = String(body.gameTitle || 'LIEN_MINH').trim();
  const teamManager = String(body.teamManager || '').trim();
  const teamStatus = String(body.teamStatus || 'RECRUITING').trim();
  const contactEmail = String(body.contactEmail || '').trim();
  const contactPhone = String(body.contactPhone || '').trim();

  if (name.length < 2) return sendJson(res, 400, { error: 'Tên đội tuyển tối thiểu 2 ký tự.' });
  if (!VALID_GAMES.has(gameTitle)) return sendJson(res, 400, { error: 'Bộ môn thi đấu không hợp lệ.' });
  if (!VALID_STATUSES.has(teamStatus)) return sendJson(res, 400, { error: 'Trạng thái đội không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  try {
    const ins = await pool.query(
      `INSERT INTO "${schema}"._team (
         name, "gameTitle", "teamManager", "teamStatus",
         "contactEmailPrimaryEmail", "contactPhonePrimaryPhoneNumber",
         "createdBySource", "createdByName", "createdByWorkspaceMemberId",
         "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId"
       ) VALUES ($1, $2, $3, $4, $5, $6, 'MANUAL', $7, $8, 'MANUAL', $7, $8)
       RETURNING id, name, "gameTitle", "teamManager", "teamStatus"`,
      [name, gameTitle, teamManager || null, teamStatus, contactEmail || null, contactPhone || null, sess.fullName, sess.memberId || null]
    );
    const created = ins.rows[0];

    if (sess.roleLabel === ROLES.TEAM_OPS && sess.memberId) {
      await pool.query(
        `INSERT INTO public.portal_user_scopes (workspace_member_id, user_email, team_id, scope_role, assigned_by)
         VALUES ($1, $2, $3, 'OPS', $2) ON CONFLICT (workspace_member_id, team_id) DO NOTHING`,
        [sess.memberId, sess.email, created.id]
      );
    }

    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'CREATE_TEAM', targetType: 'TEAM', targetId: created.id, details: { name } });
    return sendJson(res, 201, { team: created, message: `Đã tạo đội tuyển "${name}".` });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể tạo đội tuyển: ${err.message}` });
  }
}

async function handleUpdateTeam(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;

  const teamId = params.id;
  if (!isUuid(teamId)) return sendJson(res, 400, { error: 'ID đội tuyển không hợp lệ.' });
  if (!(await isTeamAllowed(sess, teamId))) {
    return sendJson(res, 403, { error: 'Bạn không được phân công quản lý đội tuyển này.' });
  }

  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const gameTitle = String(body.gameTitle || '').trim();
  const teamManager = String(body.teamManager || '').trim();
  const teamStatus = String(body.teamStatus || '').trim();
  const contactEmail = String(body.contactEmail || '').trim();
  const contactPhone = String(body.contactPhone || '').trim();

  if (name.length < 2) return sendJson(res, 400, { error: 'Tên đội tuyển tối thiểu 2 ký tự.' });
  if (!VALID_GAMES.has(gameTitle)) return sendJson(res, 400, { error: 'Bộ môn thi đấu không hợp lệ.' });
  if (!VALID_STATUSES.has(teamStatus)) return sendJson(res, 400, { error: 'Trạng thái đội không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  try {
    const upd = await pool.query(
      `UPDATE "${ws.databaseSchema}"._team
       SET name = $1, "gameTitle" = $2, "teamManager" = $3, "teamStatus" = $4,
           "contactEmailPrimaryEmail" = $5, "contactPhonePrimaryPhoneNumber" = $6,
           "updatedAt" = now(), "updatedByName" = $7, "updatedByWorkspaceMemberId" = $8
       WHERE id = $9 AND "deletedAt" IS NULL
       RETURNING id, name`,
      [name, gameTitle, teamManager || null, teamStatus, contactEmail || null, contactPhone || null, sess.fullName, sess.memberId || null, teamId]
    );
    if (upd.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy đội tuyển.' });

    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'UPDATE_TEAM', targetType: 'TEAM', targetId: teamId, details: { name, teamStatus } });
    return sendJson(res, 200, { message: `Đã cập nhật đội tuyển "${name}".` });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể cập nhật đội tuyển: ${err.message}` });
  }
}

async function handleDeleteTeam(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;

  const teamId = params.id;
  if (!isUuid(teamId)) return sendJson(res, 400, { error: 'ID đội tuyển không hợp lệ.' });
  if (!(await isTeamAllowed(sess, teamId))) {
    return sendJson(res, 403, { error: 'Bạn không được phân công quản lý đội tuyển này.' });
  }

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const activePlayers = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM "${schema}"._player WHERE "teamId" = $1 AND "deletedAt" IS NULL`,
    [teamId]
  );
  if (activePlayers.rows[0].cnt > 0) {
    return sendJson(res, 409, { error: 'Đội tuyển vẫn còn tuyển thủ trực thuộc. Vui lòng chuyển hoặc gỡ tuyển thủ trước khi xóa đội.' });
  }

  const del = await pool.query(
    `UPDATE "${schema}"._team SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1 AND "deletedAt" IS NULL RETURNING id, name`,
    [teamId]
  );
  if (del.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy đội tuyển.' });

  await Promise.all([
    pool.query(`DELETE FROM public.portal_user_scopes WHERE team_id = $1`, [teamId]),
    pool.query(
      `UPDATE public.portal_team_applications SET status = 'REJECTED', reviewed_by = $1, updated_at = now() WHERE team_id = $2 AND status = 'PENDING'`,
      [sess.email, teamId]
    ),
  ]);

  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'DELETE_TEAM', targetType: 'TEAM', targetId: teamId, details: { name: del.rows[0].name } });
  return sendJson(res, 200, { message: `Đã xóa đội tuyển "${del.rows[0].name}".` });
}

module.exports = {
  handleListTeams,
  handleCreateTeam,
  handleUpdateTeam,
  handleDeleteTeam,
};
