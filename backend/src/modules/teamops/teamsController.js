'use strict';

const { ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds } = require('../../utils/scope');
const { effectiveStatus, RosterError, mutate, checkScope, audit } = require('./roster');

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
            (SELECT COUNT(*)::int FROM "${schema}"._player p WHERE p."teamId" = t.id AND p."deletedAt" IS NULL AND ${effectiveStatus} = 'ACTIVE') AS active_player_count,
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

  return mutate(res, async (client, schema) => {
    const ins = await client.query(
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
      await client.query(
        `INSERT INTO public.portal_user_scopes (workspace_member_id, user_email, team_id, scope_role, assigned_by)
         VALUES ($1, $2, $3, 'OPS', $2) ON CONFLICT (workspace_member_id, team_id) DO NOTHING`,
        [sess.memberId, sess.email, created.id]
      );
    }

    await audit(client, sess, 'CREATE_TEAM', 'TEAM', created.id, { name });
    return { team: created, message: `Đã tạo đội tuyển "${name}".` };
  }, 201);
}

async function handleUpdateTeam(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;

  const teamId = params.id;
  if (!isUuid(teamId)) return sendJson(res, 400, { error: 'ID đội tuyển không hợp lệ.' });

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

  return mutate(res, async (client, schema) => {
    await checkScope(client, sess, teamId);
    const upd = await client.query(
      `UPDATE "${schema}"._team
       SET name = $1, "gameTitle" = $2, "teamManager" = $3, "teamStatus" = $4,
           "contactEmailPrimaryEmail" = $5, "contactPhonePrimaryPhoneNumber" = $6,
           "updatedAt" = now(), "updatedByName" = $7, "updatedByWorkspaceMemberId" = $8
       WHERE id = $9 AND "deletedAt" IS NULL
       RETURNING id, name`,
      [name, gameTitle, teamManager || null, teamStatus, contactEmail || null, contactPhone || null, sess.fullName, sess.memberId || null, teamId]
    );
    if (!upd.rows.length) throw new RosterError(404, 'Không tìm thấy đội tuyển.');
    await audit(client, sess, 'UPDATE_TEAM', 'TEAM', teamId, { name, teamStatus });
    return { message: `Đã cập nhật đội tuyển "${name}".` };
  });
}

async function handleDeleteTeam(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.TEAM_OPS]);
  if (!sess) return;

  const teamId = params.id;
  if (!isUuid(teamId)) return sendJson(res, 400, { error: 'ID đội tuyển không hợp lệ.' });

  return mutate(res, async (client, schema) => {
    await checkScope(client, sess, teamId);
    // Admission takes FOR SHARE on the destination. Wait for those transactions
    // before checking its current roster, then keep the team locked until commit.
    const { rows: [team] } = await client.query(
      `SELECT id, name FROM "${schema}"._team WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE`, [teamId]
    );
    if (!team) throw new RosterError(404, 'Không tìm thấy đội tuyển.');
    const players = await client.query(
      `SELECT 1 FROM "${schema}"._player WHERE "teamId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [teamId]
    );
    if (players.rows.length) {
      throw new RosterError(409, 'Vui lòng chuyển hoặc gỡ tuyển thủ trước khi xóa đội.');
    }

    const deals = await client.query(
      `SELECT 1 FROM public.portal_opportunity_reviews r
       JOIN "${schema}".opportunity o ON o.id = r.opportunity_id
       WHERE r.team_id = $1 AND o."deletedAt" IS NULL LIMIT 1`, [teamId]
    );
    if (deals.rows.length) {
      throw new RosterError(409, 'Hãy chuyển các cơ hội tài trợ sang đội khác hoặc chọn Chung CLB trước khi xóa đội.');
    }
    await client.query(`UPDATE "${schema}"._team SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [teamId]);
    await client.query(`DELETE FROM public.portal_user_scopes WHERE team_id = $1`, [teamId]);
    await client.query(
      `UPDATE public.portal_team_applications
       SET status = 'REJECTED', rejection_reason = 'Đội tuyển đã bị xóa.', reviewed_by = $1, updated_at = now()
       WHERE team_id = $2 AND status = 'PENDING'`,
      [sess.email, teamId]
    );
    await audit(client, sess, 'DELETE_TEAM', 'TEAM', teamId, { name: team.name });
    return { message: `Đã xóa đội tuyển "${team.name}".` };
  });
}

module.exports = {
  handleListTeams,
  handleCreateTeam,
  handleUpdateTeam,
  handleDeleteTeam,
};
