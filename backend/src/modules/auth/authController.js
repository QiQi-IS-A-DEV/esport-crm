'use strict';

const { ROLES, STAFF_ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { hashPassword, verifyPassword } = require('../../utils/crypto');
const { sendJson, parseCookies, getRequestOrigin, readJsonBody, setSecurityHeaders } = require('../../utils/http');
const { callTwenty, getMemberWithRole, getAccessToken, getDefaultCrmPath } = require('../../utils/twentyClient');
const { logAudit, withAccountTransaction, getActiveSession, requireAuth } = require('../../utils/scope');
const { createSessionCookie, destroySession } = require('./sessionStore');

async function getAssignedTeamsSummary(memberId, roleLabel) {
  if (roleLabel === ROLES.PLAYER || roleLabel === ROLES.PENDING) return [];
  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  if (roleLabel === ROLES.ADMIN) {
    const all = await pool.query(`SELECT id, name, "gameTitle", "teamStatus" FROM "${schema}"._team WHERE "deletedAt" IS NULL ORDER BY name ASC`);
    return all.rows;
  }
  if (!memberId) return [];
  const scoped = await pool.query(
    `SELECT t.id, t.name, t."gameTitle", t."teamStatus"
     FROM public.portal_user_scopes s
     JOIN "${schema}"._team t ON t.id = s.team_id AND t."deletedAt" IS NULL
     WHERE s.workspace_member_id = $1
     ORDER BY t.name ASC`,
    [memberId]
  );
  return scoped.rows;
}

async function handleWhoAmI(req, res) {
  const cookies = parseCookies(req);
  const authHeader = req.headers.authorization || '';
  let bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!bearer && cookies.tokenPair) {
    try {
      const tp = JSON.parse(cookies.tokenPair);
      bearer = tp?.accessOrWorkspaceAgnosticToken?.token || tp?.accessToken?.token || null;
    } catch {
      bearer = null;
    }
  }

  if (bearer) {
    try {
      const data = await callTwenty('/metadata', 'query { currentUser { id email firstName lastName } }', {}, bearer);
      const cu = data?.currentUser;
      if (cu?.email) {
        const ws = await getWorkspaceMeta();
        const member = await getMemberWithRole(cu.email, ws.databaseSchema);
        if (!member || member.role_label === ROLES.PENDING) return sendJson(res, 200, { authenticated: false });
        const state = await getMemberState(member.member_id, cu.email);
        if (!state.is_active || (state.status && state.status !== 'APPROVED')) {
          return sendJson(res, 200, { authenticated: false });
        }
        const roleLabel = member.role_label;
        const fullName = member
          ? `${member.first_name || ''} ${member.last_name || ''}`.trim() || cu.email
          : `${cu.firstName || ''} ${cu.lastName || ''}`.trim() || cu.email;
        return sendJson(res, 200, {
          authenticated: true,
          email: cu.email,
          fullName,
          roleLabel,
          memberId: member?.member_id || null,
          defaultCrmPath: getDefaultCrmPath(roleLabel),
        });
      }
    } catch {
      // Fallback to Portal session
    }
  }

  const sess = await getActiveSession(req);
  if (!sess) return sendJson(res, 200, { authenticated: false });
  return sendJson(res, 200, {
    authenticated: true,
    email: sess.email,
    fullName: sess.fullName,
    roleLabel: sess.roleLabel,
    memberId: sess.memberId || null,
    defaultCrmPath: getDefaultCrmPath(sess.roleLabel),
  });
}

async function handleMe(req, res) {
  const sess = await getActiveSession(req);
  if (!sess) return sendJson(res, 200, { authenticated: false });
  const assignedTeams = await getAssignedTeamsSummary(sess.memberId, sess.roleLabel);
  return sendJson(res, 200, {
    authenticated: true,
    email: sess.email,
    fullName: sess.fullName,
    roleLabel: sess.roleLabel,
    memberId: sess.memberId || null,
    assignedTeams,
    defaultCrmPath: sess.roleLabel === ROLES.ADMIN ? getDefaultCrmPath(sess.roleLabel) : null,
    crmRedirectUrl: sess.roleLabel === ROLES.ADMIN ? (sess.crmRedirectUrl || null) : null,
    enumOptions: ENUM_OPTIONS,
  });
}

async function getMemberState(memberId, email) {
  const result = await pool.query(
    `SELECT COALESCE(st.is_active, true) AS is_active, rr.status, rr.requested_role_label
     FROM (SELECT $1::uuid AS member_id) m
     LEFT JOIN public.portal_user_status st ON st.workspace_member_id = m.member_id
     LEFT JOIN public.portal_role_requests rr ON rr.workspace_member_id = m.member_id
       OR (rr.workspace_member_id IS NULL AND LOWER(rr.email) = LOWER($2))`,
    [memberId, email]
  );
  return result.rows[0];
}

async function handleLogin(req, res) {
  const body = await readJsonBody(req);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const origin = getRequestOrigin(req);

  if (!email || !password) {
    return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ email và mật khẩu.' });
  }

  const ws = await getWorkspaceMeta();
  const playerAccRes = await pool.query(
    `SELECT pa.email, pa.password_hash, pa.full_name, pa.player_id, pa.is_active, p.id AS profile_id
     FROM public.portal_player_accounts pa
     LEFT JOIN "${ws.databaseSchema}"._player p ON p.id = pa.player_id AND p."deletedAt" IS NULL
     WHERE LOWER(pa.email) = LOWER($1) LIMIT 1`,
    [email]
  );
  if (playerAccRes.rows.length > 0) {
    const acc = playerAccRes.rows[0];
    if (!verifyPassword(password, acc.password_hash)) {
      return sendJson(res, 401, { error: 'Email hoặc mật khẩu không đúng.' });
    }
    if (!acc.is_active || !acc.profile_id) {
      return sendJson(res, 403, { error: 'Tài khoản bị khóa hoặc hồ sơ tuyển thủ không còn hoạt động. Vui lòng liên hệ Admin.' });
    }
    const cookie = await createSessionCookie({ email: acc.email, fullName: acc.full_name, roleLabel: ROLES.PLAYER, playerId: acc.player_id });
    await logAudit({ actorEmail: acc.email, actorRole: ROLES.PLAYER, action: 'LOGIN', targetType: 'SESSION' });
    return sendJson(
      res,
      200,
      { email: acc.email, fullName: acc.full_name, roleLabel: ROLES.PLAYER, isPending: false, redirectMode: 'PORTAL_DASHBOARD', enumOptions: ENUM_OPTIONS },
      { 'Set-Cookie': cookie }
    );
  }

  let loginToken;
  try {
    const ltData = await callTwenty(
      '/metadata',
      `mutation Login($email: String!, $password: String!, $origin: String!) {
        getLoginTokenFromCredentials(email: $email, password: $password, origin: $origin) { loginToken { token } }
      }`,
      { email, password, origin },
      null,
      origin
    );
    loginToken = ltData?.getLoginTokenFromCredentials?.loginToken?.token;
  } catch {
    return sendJson(res, 401, { error: 'Email hoặc mật khẩu không đúng.' });
  }
  if (!loginToken) return sendJson(res, 401, { error: 'Không thể xác thực tài khoản.' });

  const member = await getMemberWithRole(email, ws.databaseSchema);
  const state = await getMemberState(member?.member_id, email);
  if (!state.is_active) {
    return sendJson(res, 403, { error: 'Tài khoản này đang bị Admin tạm khóa.' });
  }
  if (state.status === 'REJECTED') {
    return sendJson(res, 403, {
      isRejected: true, requestedRole: state.requested_role_label,
      error: 'Yêu cầu cấp quyền đã bị từ chối. Vui lòng liên hệ Admin để được hỗ trợ.',
    });
  }

  const roleLabel = member?.role_label || ROLES.PENDING;
  const fullName = member ? `${member.first_name || ''} ${member.last_name || ''}`.trim() || email : email;
  if (roleLabel === ROLES.PENDING || state.status === 'PENDING') {
    return sendJson(res, 200, { email, fullName, roleLabel: ROLES.PENDING, isPending: true, requestedRole: state.requested_role_label || null });
  }

  let accessToken = null;
  if (roleLabel === ROLES.ADMIN) {
    try {
      accessToken = await getAccessToken(email, password, origin);
    } catch {
      accessToken = null;
    }
  }

  const crmRedirectUrl = roleLabel === ROLES.ADMIN ? `/verify?loginToken=${encodeURIComponent(loginToken)}` : null;
  const assignedTeams = await getAssignedTeamsSummary(member?.member_id, roleLabel);
  const cookie = await createSessionCookie({
    email,
    fullName,
    roleLabel,
    memberId: member?.member_id || null,
    userWorkspaceId: member?.user_workspace_id || null,
    accessToken,
    crmRedirectUrl,
  });

  await logAudit({ actorEmail: email, actorRole: roleLabel, action: 'LOGIN', targetType: 'SESSION' });

  return sendJson(
    res,
    200,
    {
      email,
      fullName,
      roleLabel,
      memberId: member?.member_id || null,
      assignedTeams,
      isPending: false,
      redirectMode: 'PORTAL_DASHBOARD',
      defaultCrmPath: roleLabel === ROLES.ADMIN ? getDefaultCrmPath(roleLabel) : null,
      crmRedirectUrl,
      enumOptions: ENUM_OPTIONS,
    },
    { 'Set-Cookie': cookie }
  );
}

async function handleRegister(req, res) {
  const body = await readJsonBody(req);
  const fullName = String(body.fullName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const requestedRole = String(body.requestedRole || '').trim();
  const nickname = String(body.nickname || '').trim();
  const inGameRole = String(body.inGameRole || '').trim();
  const origin = getRequestOrigin(req);

  if (fullName.length < 2) return sendJson(res, 400, { error: 'Vui lòng nhập họ tên (ít nhất 2 ký tự).' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: 'Email không đúng định dạng.' });
  if (password.length < 8) return sendJson(res, 400, { error: 'Mật khẩu phải có ít nhất 8 ký tự.' });

  const isPlayer = requestedRole === ROLES.PLAYER;
  const ws = await getWorkspaceMeta({ includeInvite: !isPlayer });
  const schema = ws.databaseSchema;
  if (isPlayer && !nickname) return sendJson(res, 400, { error: 'Tuyển thủ vui lòng nhập Nickname (IGN).' });
  if (!isPlayer && !STAFF_ROLES.has(requestedRole)) return sendJson(res, 400, { error: 'Vai trò đăng ký không hợp lệ.' });
  if (!isPlayer && !ws.inviteHash) return sendJson(res, 500, { error: 'Workspace chưa bật Invite Link.' });

  const duplicate = { status: 409, error: 'Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập.' };
  let result;
  let workspaceCreated = false;
  try {
    result = await withAccountTransaction(async (client) => {
      // Serialize both registration paths across Portal replicas for the same email.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`portal:register:${email}`]);
      const taken = await client.query(
        `SELECT 1 FROM public.portal_player_accounts WHERE LOWER(email) = $1
         UNION ALL SELECT 1 FROM "${schema}"."workspaceMember" WHERE LOWER("userEmail") = $1 AND "deletedAt" IS NULL
         UNION ALL SELECT 1 FROM public.portal_role_requests WHERE LOWER(email) = $1
         LIMIT 1`,
        [email]
      );
      if (taken.rows.length) return duplicate;

      if (isPlayer) {
        // An email entered on the registration form is not proof of ownership.
        const existing = await client.query(
          `SELECT id FROM "${schema}"._player WHERE LOWER("emailPrimaryEmail") = $1 AND "deletedAt" IS NULL LIMIT 1`,
          [email]
        );
        if (existing.rows.length) {
          return { status: 409, error: 'Đã có hồ sơ tuyển thủ dùng email này. Vui lòng liên hệ Admin để xác minh danh tính và hỗ trợ liên kết.' };
        }

        const ins = await client.query(
          `INSERT INTO "${schema}"._player (name, nickname, "inGameRole", "emailPrimaryEmail", "createdBySource", "createdByName", "updatedBySource", "updatedByName")
           VALUES ($1, $2, $3, $4, 'MANUAL', $1, 'MANUAL', $1) RETURNING id`,
          [fullName, nickname, inGameRole || 'Flex', email]
        );
        const playerId = ins.rows[0].id;
        await client.query(
          `INSERT INTO public.portal_player_accounts (email, password_hash, full_name, player_id) VALUES ($1, $2, $3, $4)`,
          [email, hashPassword(password), fullName, playerId]
        );
        return { playerId };
      }

      try {
        await callTwenty(
          '/metadata',
          `mutation SignUp($email: String!, $password: String!, $hash: String!, $wsId: UUID!) {
            signUpInWorkspace(email: $email, password: $password, workspaceInviteHash: $hash, workspaceId: $wsId) { workspace { id } }
          }`,
          { email, password, hash: ws.inviteHash, wsId: ws.id }, null, origin
        );
        workspaceCreated = true;
      } catch {
        return { status: 400, error: 'Không thể tạo tài khoản Twenty. Vui lòng kiểm tra thông tin hoặc liên hệ Admin.' };
      }

      const parts = fullName.split(/\s+/);
      const inserted = await client.query(
        `WITH member AS (
           UPDATE "${schema}"."workspaceMember" SET "nameFirstName" = $1, "nameLastName" = $2
           WHERE LOWER("userEmail") = $3 AND "deletedAt" IS NULL RETURNING id, "userId"
         )
         INSERT INTO public.portal_role_requests (user_id, workspace_member_id, user_workspace_id, full_name, email, requested_role_label, status)
         SELECT m."userId", m.id, uw.id, $4, $3, $5, 'PENDING'
         FROM member m JOIN core."userWorkspace" uw ON uw."userId" = m."userId"
         WHERE uw."workspaceId" = $6 AND uw."deletedAt" IS NULL RETURNING id`,
        [parts[0], parts.slice(1).join(' '), email, fullName, requestedRole, ws.id]
      );
      if (inserted.rows.length !== 1) throw new Error('Workspace member missing');
      return { requestId: inserted.rows[0].id };
    });
  } catch (err) {
    // The Twenty API commits independently from the Portal database transaction.
    if (workspaceCreated) return sendJson(res, 503, { error: 'Twenty đã tạo tài khoản nhưng chưa ghi được yêu cầu. Vui lòng liên hệ Admin để kiểm tra và cấp quyền.' });
    if (err.code === '23505') return sendJson(res, 409, { error: 'Email hoặc nickname đã được sử dụng.' });
    if (err.code === '22P02' || err.code === '23514') return sendJson(res, 400, { error: 'Thông tin hồ sơ tuyển thủ không hợp lệ.' });
    throw err;
  }
  if (result.error) return sendJson(res, result.status, { error: result.error });

  if (isPlayer) {
    const { playerId } = result;
    await logAudit({ actorEmail: email, actorRole: ROLES.PLAYER, action: 'REGISTER_PLAYER', targetType: 'PLAYER', targetId: playerId, details: { nickname } });
    const cookie = await createSessionCookie({ email, fullName, roleLabel: ROLES.PLAYER, playerId });
    return sendJson(res, 201, { autoActivated: true, roleLabel: ROLES.PLAYER, email, fullName, redirectMode: 'PORTAL_DASHBOARD', enumOptions: ENUM_OPTIONS, message: 'Đăng ký Tuyển thủ thành công!' }, { 'Set-Cookie': cookie });
  }

  await logAudit({ actorEmail: email, actorRole: ROLES.PENDING, action: 'REQUEST_ROLE', targetType: 'ROLE_REQUEST', targetId: result.requestId, details: { requestedRole } });
  return sendJson(res, 201, {
    autoActivated: false,
    roleLabel: ROLES.PENDING,
    requestedRole,
    email,
    message: `Đã tạo tài khoản ${email}. Vai trò "${requestedRole}" đang chờ Admin duyệt.`,
  });
}

async function handleChangePassword(req, res) {
  const sess = await requireAuth(req, res);
  if (!sess) return;
  if (sess.roleLabel !== ROLES.PLAYER) {
    return sendJson(res, 400, { error: 'Tài khoản Workspace đổi mật khẩu trực tiếp trong phần cài đặt Twenty CRM.' });
  }
  const body = await readJsonBody(req);
  const currentPassword = String(body.currentPassword || '');
  const newPassword = String(body.newPassword || '');
  if (!currentPassword || newPassword.length < 8) {
    return sendJson(res, 400, { error: 'Mật khẩu mới phải có ít nhất 8 ký tự.' });
  }
  const accRes = await pool.query(`SELECT id, password_hash FROM public.portal_player_accounts WHERE LOWER(email) = LOWER($1) LIMIT 1`, [sess.email]);
  if (accRes.rows.length === 0 || !verifyPassword(currentPassword, accRes.rows[0].password_hash)) {
    return sendJson(res, 401, { error: 'Mật khẩu hiện tại không đúng.' });
  }
  await pool.query(`UPDATE public.portal_player_accounts SET password_hash = $1, updated_at = now() WHERE id = $2`, [hashPassword(newPassword), accRes.rows[0].id]);
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'CHANGE_PASSWORD', targetType: 'PLAYER_ACCOUNT', targetId: accRes.rows[0].id });
  return sendJson(res, 200, { message: 'Đổi mật khẩu thành công!' });
}

async function handleLogout(req, res) {
  await destroySession(req);
  setSecurityHeaders(res, true);
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Set-Cookie': [
      'esports_portal_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
      'twenty-session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
      'tokenPair=; Path=/; SameSite=Lax; Max-Age=0',
    ],
    'Clear-Site-Data': '"cookies", "storage"',
  });
  res.end(JSON.stringify({ ok: true }));
}

module.exports = {
  handleWhoAmI,
  handleMe,
  handleLogin,
  handleRegister,
  handleLogout,
  handleChangePassword,
};
