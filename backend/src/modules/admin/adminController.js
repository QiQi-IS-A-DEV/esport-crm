'use strict';

const { ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, getRequestOrigin, isUuid } = require('../../utils/http');
const { callTwenty } = require('../../utils/twentyClient');
const { requireAuth, logAudit } = require('../../utils/scope');
const { revokeSessionsForEmail } = require('../auth/sessionStore');

async function handleAdminData(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN]);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const [summaryRes, requests, members, playerAccounts, teams, roles, scopesRes, auditLogs] = await Promise.all([
    pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM "${schema}"._team WHERE "deletedAt" IS NULL) AS teams,
        (SELECT COUNT(*)::int FROM "${schema}"._player WHERE "deletedAt" IS NULL) AS players,
        (SELECT COUNT(*)::int FROM "${schema}".company WHERE "deletedAt" IS NULL) AS companies,
        (SELECT COUNT(*)::int FROM "${schema}".opportunity WHERE "deletedAt" IS NULL) AS opportunities,
        (SELECT COALESCE(SUM("amountAmountMicros"), 0)::bigint / 1000000 FROM "${schema}".opportunity WHERE "deletedAt" IS NULL AND stage = 'PROPOSAL') AS signed_usd,
        (SELECT COUNT(*)::int FROM public.portal_role_requests WHERE status = 'PENDING') AS pending_roles,
        (SELECT COUNT(*)::int FROM public.portal_team_applications WHERE status = 'PENDING') AS pending_apps
    `),
    pool.query(`SELECT * FROM public.portal_role_requests ORDER BY created_at DESC LIMIT 50`),
    pool.query(`
      SELECT wm.id AS member_id, wm."nameFirstName" AS first_name, wm."nameLastName" AS last_name, wm."userEmail" AS email,
             COALESCE(st.is_active, true) AS is_active,
             COALESCE(
               (
                 SELECT r.label
                 FROM core."roleTarget" rt
                 JOIN core.role r ON r.id = rt."roleId"
                 WHERE rt."userWorkspaceId" = uw.id AND r."isSystemSideEffect" = false
                 ORDER BY CASE WHEN r.label = 'Pending Member' THEN 1 ELSE 0 END, r."createdAt" DESC
                 LIMIT 1
               ),
               'Pending Member'
             ) AS current_role
      FROM "${schema}"."workspaceMember" wm
      JOIN core."userWorkspace" uw ON uw."userId" = wm."userId"
      LEFT JOIN public.portal_user_status st ON st.workspace_member_id = wm.id
      WHERE wm."deletedAt" IS NULL AND uw."deletedAt" IS NULL
      ORDER BY wm."createdAt" ASC
    `),
    pool.query(`
      SELECT pa.id, pa.email, pa.full_name, pa.player_id, COALESCE(pa.is_active, true) AS is_active,
             p.nickname, t.name AS team_name
      FROM public.portal_player_accounts pa
      LEFT JOIN "${schema}"._player p ON p.id = pa.player_id AND p."deletedAt" IS NULL
      LEFT JOIN "${schema}"._team t ON t.id = p."teamId" AND t."deletedAt" IS NULL
      ORDER BY pa.created_at DESC
    `),
    pool.query(`SELECT id, name, "gameTitle", "teamStatus" FROM "${schema}"._team WHERE "deletedAt" IS NULL ORDER BY name ASC`),
    pool.query(`
      SELECT id, label FROM core.role
      WHERE "isSystemSideEffect" = false AND label <> 'Workspace Custom Application'
      ORDER BY label ASC
    `),
    pool.query(`SELECT workspace_member_id, team_id FROM public.portal_user_scopes`),
    pool.query(`SELECT id, actor_email, actor_role, action, target_type, target_id, details, created_at FROM public.portal_audit_logs ORDER BY created_at DESC LIMIT 40`),
  ]);

  const scopesByMember = {};
  for (const row of scopesRes.rows) {
    (scopesByMember[row.workspace_member_id] ||= []).push(row.team_id);
  }

  const enrichedMembers = members.rows.map((m) => ({
    ...m,
    assigned_team_ids: scopesByMember[m.member_id] || [],
  }));

  const s = summaryRes.rows[0] || {};
  return sendJson(res, 200, {
    summary: {
      teams: Number(s.teams || 0),
      players: Number(s.players || 0),
      companies: Number(s.companies || 0),
      opportunities: Number(s.opportunities || 0),
      signedRevenueUsd: Number(s.signed_usd || 0),
      pendingRoles: Number(s.pending_roles || 0),
      pendingApps: Number(s.pending_apps || 0),
    },
    requests: requests.rows,
    members: enrichedMembers,
    playerAccounts: playerAccounts.rows,
    teams: teams.rows,
    roles: roles.rows,
    auditLogs: auditLogs.rows,
  });
}

async function handleAdminDecide(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const requestId = body.requestId ? String(body.requestId) : null;
  const memberIdInput = body.memberId ? String(body.memberId) : null;
  const action = String(body.action || 'APPROVE').toUpperCase();
  const roleLabel = String(body.roleLabel || '').trim();

  if (!['APPROVE', 'REJECT'].includes(action)) {
    return sendJson(res, 400, { error: 'action phải là APPROVE hoặc REJECT.' });
  }

  if (action === 'REJECT') {
    if (!requestId) return sendJson(res, 400, { error: 'Thiếu requestId.' });
    await pool.query(
      `UPDATE public.portal_role_requests SET status = 'REJECTED', reviewed_by = $1, updated_at = now() WHERE id = $2`,
      [sess.email, requestId]
    );
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'REJECT_ROLE_REQUEST', targetType: 'ROLE_REQUEST', targetId: requestId });
    return sendJson(res, 200, { message: 'Đã từ chối yêu cầu.' });
  }

  let targetMemberId = memberIdInput;
  if (!targetMemberId && requestId) {
    const rRes = await pool.query(`SELECT workspace_member_id FROM public.portal_role_requests WHERE id = $1`, [requestId]);
    targetMemberId = rRes.rows[0]?.workspace_member_id;
  }
  if (!targetMemberId || !roleLabel) return sendJson(res, 400, { error: 'Thiếu thông tin thành viên hoặc Role.' });

  const roleRow = await pool.query(
    `SELECT id, label FROM core.role WHERE label = $1 AND "isSystemSideEffect" = false LIMIT 1`,
    [roleLabel]
  );
  if (roleRow.rows.length === 0) return sendJson(res, 404, { error: `Không tìm thấy Role "${roleLabel}".` });

  if (!sess.accessToken) {
    return sendJson(res, 401, { error: 'Phiên Admin không có token API. Vui lòng đăng xuất và đăng nhập lại.' });
  }

  await callTwenty(
    '/metadata',
    `mutation AssignRole($memberId: UUID!, $roleId: UUID!) {
      updateWorkspaceMemberRole(workspaceMemberId: $memberId, roleId: $roleId) { id }
    }`,
    { memberId: targetMemberId, roleId: roleRow.rows[0].id },
    sess.accessToken,
    getRequestOrigin(req)
  );

  const filterClause = requestId ? 'id = $3' : 'workspace_member_id = $3';
  await pool.query(
    `UPDATE public.portal_role_requests SET status = 'APPROVED', requested_role_label = $1, reviewed_by = $2, updated_at = now() WHERE ${filterClause}`,
    [roleRow.rows[0].label, sess.email, requestId || targetMemberId]
  );

  const ws = await getWorkspaceMeta();
  const targetMember = await pool.query(
    `SELECT "userEmail" AS email FROM "${ws.databaseSchema}"."workspaceMember" WHERE id = $1 LIMIT 1`,
    [targetMemberId]
  );
  if (targetMember.rows[0]?.email) {
    await revokeSessionsForEmail(targetMember.rows[0].email);
  }

  await logAudit({
    actorEmail: sess.email,
    actorRole: sess.roleLabel,
    action: 'ASSIGN_ROLE',
    targetType: 'WORKSPACE_MEMBER',
    targetId: targetMemberId,
    details: { roleLabel: roleRow.rows[0].label },
  });

  return sendJson(res, 200, { message: `Đã cấp quyền "${roleRow.rows[0].label}" thành công!` });
}

async function handleAdminUpdateUserStatus(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN]);
  if (!sess) return;

  const memberId = params.id;
  if (!isUuid(memberId)) return sendJson(res, 400, { error: 'memberId không hợp lệ.' });
  if (memberId === sess.memberId) {
    return sendJson(res, 400, { error: 'Không thể tự khóa tài khoản Admin đang đăng nhập.' });
  }

  const body = await readJsonBody(req);
  const isActive = Boolean(body.isActive);
  const notes = String(body.notes || '').trim().slice(0, 300);

  const ws = await getWorkspaceMeta();
  const mRes = await pool.query(
    `SELECT id, "userEmail" AS email FROM "${ws.databaseSchema}"."workspaceMember" WHERE id = $1 AND "deletedAt" IS NULL`,
    [memberId]
  );
  if (mRes.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy thành viên.' });

  const targetEmail = mRes.rows[0].email;
  await pool.query(
    `INSERT INTO public.portal_user_status (workspace_member_id, email, is_active, notes, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (workspace_member_id) DO UPDATE SET is_active = EXCLUDED.is_active, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [memberId, targetEmail, isActive, notes, sess.email]
  );

  if (!isActive) await revokeSessionsForEmail(targetEmail);

  await logAudit({
    actorEmail: sess.email,
    actorRole: sess.roleLabel,
    action: isActive ? 'UNLOCK_USER' : 'LOCK_USER',
    targetType: 'WORKSPACE_MEMBER',
    targetId: memberId,
    details: { targetEmail, isActive },
  });

  return sendJson(res, 200, {
    message: isActive ? `Đã mở khóa tài khoản ${targetEmail}.` : `Đã tạm khóa tài khoản ${targetEmail}.`,
  });
}

async function handleAdminUpdateUserScopes(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN]);
  if (!sess) return;

  const memberId = params.id;
  if (!isUuid(memberId)) return sendJson(res, 400, { error: 'memberId không hợp lệ.' });

  const body = await readJsonBody(req);
  const rawTeamIds = Array.isArray(body.teamIds) ? body.teamIds : [];
  const teamIds = [...new Set(rawTeamIds.filter(isUuid))];

  const ws = await getWorkspaceMeta();
  const mRes = await pool.query(
    `SELECT id, "userEmail" AS email FROM "${ws.databaseSchema}"."workspaceMember" WHERE id = $1 AND "deletedAt" IS NULL`,
    [memberId]
  );
  if (mRes.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy thành viên.' });
  const targetEmail = mRes.rows[0].email;

  await pool.query(`DELETE FROM public.portal_user_scopes WHERE workspace_member_id = $1`, [memberId]);
  for (const tid of teamIds) {
    await pool.query(
      `INSERT INTO public.portal_user_scopes (workspace_member_id, user_email, team_id, scope_role, assigned_by)
       VALUES ($1, $2, $3, 'ASSIGNED', $4)
       ON CONFLICT (workspace_member_id, team_id) DO NOTHING`,
      [memberId, targetEmail, tid, sess.email]
    );
  }

  await logAudit({
    actorEmail: sess.email,
    actorRole: sess.roleLabel,
    action: 'UPDATE_USER_TEAM_SCOPES',
    targetType: 'WORKSPACE_MEMBER',
    targetId: memberId,
    details: { targetEmail, teamCount: teamIds.length, teamIds },
  });

  return sendJson(res, 200, {
    message: `Đã cập nhật phạm vi ${teamIds.length} đội tuyển cho ${targetEmail}.`,
    teamIds,
  });
}

async function handleAdminUpdatePlayerAccountStatus(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID tài khoản tuyển thủ không hợp lệ.' });

  const body = await readJsonBody(req);
  const isActive = Boolean(body.isActive);
  const upd = await pool.query(
    `UPDATE public.portal_player_accounts SET is_active = $1, updated_at = now() WHERE id = $2 RETURNING id, email`,
    [isActive, params.id]
  );
  if (upd.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy tài khoản tuyển thủ.' });

  const targetEmail = upd.rows[0].email;
  if (!isActive) await revokeSessionsForEmail(targetEmail);

  await logAudit({
    actorEmail: sess.email,
    actorRole: sess.roleLabel,
    action: isActive ? 'UNLOCK_PLAYER_ACCOUNT' : 'LOCK_PLAYER_ACCOUNT',
    targetType: 'PLAYER_ACCOUNT',
    targetId: params.id,
    details: { targetEmail, isActive },
  });

  return sendJson(res, 200, {
    message: isActive ? `Đã mở khóa tuyển thủ ${targetEmail}.` : `Đã tạm khóa tuyển thủ ${targetEmail}.`,
  });
}

module.exports = {
  handleAdminData,
  handleAdminDecide,
  handleAdminUpdateUserStatus,
  handleAdminUpdateUserScopes,
  handleAdminUpdatePlayerAccountStatus,
};
