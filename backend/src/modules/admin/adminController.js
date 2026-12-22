'use strict';

const { ROLES, STAFF_ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, getRequestOrigin, isUuid } = require('../../utils/http');
const { callTwenty } = require('../../utils/twentyClient');
const { requireAuth, logAudit, withAccountTransaction } = require('../../utils/scope');
const { revokeSessionsForEmail } = require('../auth/sessionStore');

const workspaceRoles = [ROLES.ADMIN, ...STAFF_ROLES, ROLES.PENDING];

async function handleAdminData(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN]);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  // pg returns one result per statement in simple query mode. Keep
  // parameterized statements separate; never inline request values.
  const [batch, members, roles] = await Promise.all([
    pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM "${schema}"._team WHERE "deletedAt" IS NULL) AS teams,
        (SELECT COUNT(*)::int FROM "${schema}"._player WHERE "deletedAt" IS NULL) AS players,
        (SELECT COUNT(*)::int FROM "${schema}".company WHERE "deletedAt" IS NULL) AS companies,
        (SELECT COUNT(*)::int FROM "${schema}".opportunity WHERE "deletedAt" IS NULL) AS opportunities,
        (SELECT COALESCE(SUM("amountAmountMicros"), 0)::numeric / 1000000 FROM "${schema}".opportunity WHERE "deletedAt" IS NULL AND stage = 'PROPOSAL' AND "amountCurrencyCode" = 'USD') AS signed_usd,
        (SELECT COUNT(*)::int FROM public.portal_role_requests WHERE status = 'PENDING') AS pending_roles,
        (SELECT COUNT(*)::int FROM public.portal_team_applications WHERE status = 'PENDING') AS pending_apps;
      SELECT * FROM public.portal_role_requests ORDER BY (status = 'PENDING') DESC, created_at DESC LIMIT 50;
      SELECT pa.id, pa.email, pa.full_name, pa.player_id, (pa.is_active AND p.id IS NOT NULL) AS is_active,
             p.nickname, t.name AS team_name
      FROM public.portal_player_accounts pa
      LEFT JOIN "${schema}"._player p ON p.id = pa.player_id AND p."deletedAt" IS NULL
      LEFT JOIN "${schema}"._team t ON t.id = p."teamId" AND t."deletedAt" IS NULL
      ORDER BY pa.created_at DESC;
      SELECT id, name, "gameTitle", "teamStatus" FROM "${schema}"._team WHERE "deletedAt" IS NULL ORDER BY name ASC;
      SELECT workspace_member_id, team_id FROM public.portal_user_scopes;
      SELECT id, actor_email, actor_role, action, target_type, target_id, details, created_at FROM public.portal_audit_logs ORDER BY created_at DESC LIMIT 40
    `),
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
      JOIN core."userWorkspace" uw ON uw."userId" = wm."userId" AND uw."workspaceId" = $1
      LEFT JOIN public.portal_user_status st ON st.workspace_member_id = wm.id
      WHERE wm."deletedAt" IS NULL AND uw."deletedAt" IS NULL
      ORDER BY wm."createdAt" ASC
    `, [ws.id]),
    pool.query(`
      SELECT id, label FROM core.role
      WHERE "isSystemSideEffect" = false AND label = ANY($1::text[]) AND "workspaceId" = $2
      ORDER BY label ASC
    `, [workspaceRoles, ws.id]),
  ]);
  const [summaryRes, requests, playerAccounts, teams, scopesRes, auditLogs] = batch;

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
  const { requestId, memberId } = body;
  const action = String(body.action || '').toUpperCase();
  const roleLabel = String(body.roleLabel || '').trim();
  if ((requestId == null) === (memberId == null) || !isUuid(requestId ?? memberId)) {
    return sendJson(res, 400, { error: 'Cần đúng một requestId hoặc memberId hợp lệ.' });
  }
  if (action !== 'APPROVE' && !(action === 'REJECT' && requestId)) {
    return sendJson(res, 400, { error: 'Chỉ được từ chối một yêu cầu đăng ký. Đổi vai trò cần action APPROVE.' });
  }
  if (action === 'APPROVE') {
    if (requestId ? !STAFF_ROLES.has(roleLabel) : !workspaceRoles.includes(roleLabel)) {
      return sendJson(res, 400, { error: 'Vai trò không hợp lệ cho thao tác này.' });
    }
    if (!sess.accessToken) {
      return sendJson(res, 401, { error: 'Phiên Admin không có token API. Vui lòng đăng xuất và đăng nhập lại.' });
    }
  }

  const ws = await getWorkspaceMeta();
  const result = await withAccountTransaction(async (client) => {
    // Lock the request before checking its state. A manual role change cannot
    // overwrite the decision or bypass a pending or rejected application.
    const requests = await client.query(
      `SELECT workspace_member_id, email, status FROM public.portal_role_requests
       WHERE ${requestId ? 'id' : 'workspace_member_id'} = $1 FOR UPDATE`,
      [requestId || memberId]
    );
    const request = requests.rows[0];
    if (requestId && !request) return { status: 404, error: 'Không tìm thấy yêu cầu.' };
    if (requestId && request.status !== 'PENDING') return { status: 409, error: 'Yêu cầu này đã được xử lý.' };
    if (!requestId && request && request.status !== 'APPROVED') {
      return { status: 409, error: 'Không thể đổi vai trò khi yêu cầu đăng ký chưa được duyệt.' };
    }

    const targetMemberId = requestId ? request.workspace_member_id : memberId;
    if (!targetMemberId) return { status: 409, error: 'Yêu cầu chưa liên kết với thành viên Twenty.' };
    if (targetMemberId.toLowerCase() === sess.memberId.toLowerCase()) {
      return { status: 400, error: 'Admin không thể tự thay đổi quyền của mình.' };
    }

    // Twenty writes independently. Do not hold a row lock on its workspaceMember table.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`portal:role:${targetMemberId.toLowerCase()}`]);
    const member = await client.query(
      `SELECT "userEmail" AS email FROM "${ws.databaseSchema}"."workspaceMember" WHERE id = $1 AND "deletedAt" IS NULL`,
      [targetMemberId]
    );
    const email = member.rows[0]?.email;
    if (!email) return { status: 404, error: 'Không tìm thấy thành viên.' };
    if (requestId && request.email.toLowerCase() !== email.toLowerCase()) {
      return { status: 409, error: 'Email thành viên đã thay đổi. Vui lòng kiểm tra lại yêu cầu.' };
    }

    if (action === 'APPROVE') {
      const roles = await client.query(
        `SELECT id FROM core.role WHERE label = $1 AND "isSystemSideEffect" = false AND "workspaceId" = $2 LIMIT 1`,
        [roleLabel, ws.id]
      );
      if (!roles.rows.length) return { status: 404, error: `Không tìm thấy vai trò "${roleLabel}".` };
      const data = await callTwenty(
        '/metadata',
        `mutation AssignRole($memberId: UUID!, $roleId: UUID!) {
          updateWorkspaceMemberRole(workspaceMemberId: $memberId, roleId: $roleId) { id }
        }`,
        { memberId: targetMemberId, roleId: roles.rows[0].id },
        sess.accessToken,
        getRequestOrigin(req)
      );
      if (!data?.updateWorkspaceMemberRole?.id) return { status: 502, error: 'Twenty chưa xác nhận việc cấp quyền.' };
    }
    if (requestId) {
      await client.query(
        `UPDATE public.portal_role_requests SET status = $1, reviewed_by = $2, updated_at = now()
         WHERE id = $3 AND status = 'PENDING'`,
        [action === 'APPROVE' ? 'APPROVED' : 'REJECTED', sess.email, requestId]
      );
    }
    return { email, targetMemberId };
  });
  if (result.error) return sendJson(res, result.status, { error: result.error });

  await revokeSessionsForEmail(result.email);
  await logAudit({
    actorEmail: sess.email,
    actorRole: sess.roleLabel,
    action: action === 'REJECT' ? 'REJECT_ROLE_REQUEST' : 'ASSIGN_ROLE',
    targetType: requestId ? 'ROLE_REQUEST' : 'WORKSPACE_MEMBER',
    targetId: requestId || result.targetMemberId,
    details: { memberId: result.targetMemberId, roleLabel: action === 'APPROVE' ? roleLabel : null },
  });
  return sendJson(res, 200, { message: action === 'REJECT' ? 'Đã từ chối yêu cầu.' : `Đã cấp quyền "${roleLabel}" thành công!` });
}

async function handleAdminUpdateUserStatus(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN]);
  if (!sess) return;

  const memberId = params.id;
  if (!isUuid(memberId)) return sendJson(res, 400, { error: 'memberId không hợp lệ.' });
  if (memberId.toLowerCase() === sess.memberId.toLowerCase()) {
    return sendJson(res, 400, { error: 'Không thể tự khóa tài khoản Admin đang đăng nhập.' });
  }

  const body = await readJsonBody(req);
  if (typeof body.isActive !== 'boolean') return sendJson(res, 400, { error: 'isActive phải là true hoặc false.' });
  const isActive = body.isActive;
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
  if (!Array.isArray(body.teamIds) || !body.teamIds.every(isUuid)) {
    return sendJson(res, 400, { error: 'teamIds phải là danh sách ID đội tuyển hợp lệ.' });
  }
  const teamIds = [...new Set(body.teamIds.map((id) => id.toLowerCase()))];

  const { databaseSchema: schema } = await getWorkspaceMeta();
  const result = await withAccountTransaction(async (client) => {
    const member = await client.query(
      `SELECT "userEmail" AS email FROM "${schema}"."workspaceMember" WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE`,
      [memberId]
    );
    if (!member.rows.length) return { status: 404, error: 'Không tìm thấy thành viên.' };
    const targetEmail = member.rows[0].email;
    if (teamIds.length) {
      const teams = await client.query(
        `SELECT id FROM "${schema}"._team WHERE id = ANY($1::uuid[]) AND "deletedAt" IS NULL ORDER BY id FOR SHARE`,
        [teamIds]
      );
      if (teams.rows.length !== teamIds.length) return { status: 400, error: 'Có đội tuyển không tồn tại hoặc đã bị xóa.' };
    }
    await client.query('DELETE FROM public.portal_user_scopes WHERE workspace_member_id = $1', [memberId]);
    if (teamIds.length) {
      await client.query(
        `INSERT INTO public.portal_user_scopes (workspace_member_id, user_email, team_id, scope_role, assigned_by)
         SELECT $1, $2, team_id, 'ASSIGNED', $4 FROM unnest($3::uuid[]) AS t(team_id)`,
        [memberId, targetEmail, teamIds, sess.email]
      );
    }
    return { targetEmail };
  });
  if (result.error) return sendJson(res, result.status, { error: result.error });
  const { targetEmail } = result;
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
  if (typeof body.isActive !== 'boolean') return sendJson(res, 400, { error: 'isActive phải là true hoặc false.' });
  const isActive = body.isActive;
  const { databaseSchema: schema } = await getWorkspaceMeta();
  const upd = await pool.query(
    `UPDATE public.portal_player_accounts pa SET is_active = $1, updated_at = now()
     WHERE pa.id = $2 AND (NOT $1 OR EXISTS (
       SELECT 1 FROM "${schema}"._player p WHERE p.id = pa.player_id AND p."deletedAt" IS NULL
     )) RETURNING pa.id, pa.email`,
    [isActive, params.id]
  );
  if (upd.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy tài khoản hoặc hồ sơ tuyển thủ đã bị xóa.' });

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
