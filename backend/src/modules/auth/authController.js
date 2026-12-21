'use strict';

const { ROLES, STAFF_ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { hashPassword, verifyPassword } = require('../../utils/crypto');
const { sendJson, parseCookies, getRequestOrigin, readJsonBody, setSecurityHeaders } = require('../../utils/http');
const { callTwenty, getMemberWithRole, getAccessToken, getDefaultCrmPath } = require('../../utils/twentyClient');
const { logAudit } = require('../../utils/scope');
const { createSessionCookie, getSession, destroySession } = require('./sessionStore');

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
        const roleLabel = member?.role_label || 'Member';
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

  const sess = await getSession(req);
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
  const sess = await getSession(req);
  if (!sess) return sendJson(res, 200, { authenticated: false });
  if (sess.memberId) {
    const st = await pool.query(`SELECT is_active FROM public.portal_user_status WHERE workspace_member_id = $1 LIMIT 1`, [sess.memberId]);
    if (st.rows[0]?.is_active === false) {
      await destroySession(req);
      return sendJson(res, 200, { authenticated: false });
    }
  }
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

async function handleLogin(req, res) {
  const body = await readJsonBody(req);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const origin = getRequestOrigin(req);

  if (!email || !password) {
    return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ email và mật khẩu.' });
  }

  const playerAccRes = await pool.query(
    `SELECT id, email, password_hash, full_name, player_id, COALESCE(is_active, true) AS is_active FROM public.portal_player_accounts WHERE LOWER(email) = LOWER($1) LIMIT 1`,
    [email]
  );
  if (playerAccRes.rows.length > 0) {
    const acc = playerAccRes.rows[0];
    if (acc.is_active === false) {
      return sendJson(res, 403, { error: 'Tài khoản tuyển thủ này đang bị Admin tạm khóa.' });
    }
    if (!verifyPassword(password, acc.password_hash)) {
      return sendJson(res, 401, { error: 'Email hoặc mật khẩu không đúng.' });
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

  const ws = await getWorkspaceMeta();
  const member = await getMemberWithRole(email, ws.databaseSchema);
  if (member?.member_id) {
    const st = await pool.query(`SELECT is_active FROM public.portal_user_status WHERE workspace_member_id = $1 LIMIT 1`, [member.member_id]);
    if (st.rows[0]?.is_active === false) {
      return sendJson(res, 403, { error: 'Tài khoản này đang bị Admin tạm khóa.' });
    }
  }

  const reqRes = await pool.query(`SELECT status, requested_role_label FROM public.portal_role_requests WHERE LOWER(email) = LOWER($1) LIMIT 1`, [email]);
  const roleLabel = member?.role_label || ROLES.PENDING;
  const fullName = member ? `${member.first_name || ''} ${member.last_name || ''}`.trim() || email : email;

  if (roleLabel === ROLES.PENDING) {
    return sendJson(res, 200, { email, fullName, roleLabel, isPending: true, requestedRole: reqRes.rows[0]?.requested_role_label || null });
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

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const [dupPlayer, dupMember] = await Promise.all([
    pool.query(`SELECT id FROM public.portal_player_accounts WHERE LOWER(email) = LOWER($1) LIMIT 1`, [email]),
    getMemberWithRole(email, schema),
  ]);
  if (dupPlayer.rows.length > 0 || dupMember) {
    return sendJson(res, 409, { error: 'Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập.' });
  }

  if (requestedRole === ROLES.PLAYER) {
    if (!nickname) return sendJson(res, 400, { error: 'Tuyển thủ vui lòng nhập Nickname (IGN).' });
    const existing = await pool.query(`SELECT id FROM "${schema}"._player WHERE LOWER("emailPrimaryEmail") = LOWER($1) AND "deletedAt" IS NULL LIMIT 1`, [email]);
    let playerId = existing.rows[0]?.id || null;
    if (!playerId) {
      try {
        const ins = await pool.query(
          `INSERT INTO "${schema}"._player (name, nickname, "inGameRole", "emailPrimaryEmail", "createdBySource", "createdByName", "updatedBySource", "updatedByName")
           VALUES ($1, $2, $3, $4, 'MANUAL', $1, 'MANUAL', $1) RETURNING id`,
          [fullName, nickname, inGameRole || 'Flex', email]
        );
        playerId = ins.rows[0].id;
      } catch (err) {
        return sendJson(res, 400, { error: `Không thể tạo hồ sơ tuyển thủ: ${err.message}` });
      }
    }
    await pool.query(`INSERT INTO public.portal_player_accounts (email, password_hash, full_name, player_id) VALUES ($1, $2, $3, $4)`, [email, hashPassword(password), fullName, playerId]);
    await logAudit({ actorEmail: email, actorRole: ROLES.PLAYER, action: 'REGISTER_PLAYER', targetType: 'PLAYER', targetId: playerId, details: { nickname } });
    const cookie = await createSessionCookie({ email, fullName, roleLabel: ROLES.PLAYER, playerId });
    return sendJson(res, 201, { autoActivated: true, roleLabel: ROLES.PLAYER, email, fullName, redirectMode: 'PORTAL_DASHBOARD', enumOptions: ENUM_OPTIONS, message: 'Đăng ký Tuyển thủ thành công!' }, { 'Set-Cookie': cookie });
  }

  if (!STAFF_ROLES.has(requestedRole)) return sendJson(res, 400, { error: 'Vai trò đăng ký không hợp lệ.' });
  if (!ws.inviteHash) return sendJson(res, 500, { error: 'Workspace chưa bật Invite Link.' });

  try {
    await callTwenty(
      '/metadata',
      `mutation SignUp($email: String!, $password: String!, $hash: String!, $wsId: UUID!) {
        signUpInWorkspace(email: $email, password: $password, workspaceInviteHash: $hash, workspaceId: $wsId) { workspace { id } }
      }`,
      { email, password, hash: ws.inviteHash, wsId: ws.id },
      null,
      origin
    );
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể đăng ký: ${err.message}` });
  }

  const parts = fullName.split(/\s+/);
  await pool.query(
    `UPDATE "${schema}"."workspaceMember" SET "nameFirstName" = $1, "nameLastName" = $2 WHERE LOWER("userEmail") = LOWER($3) AND "deletedAt" IS NULL`,
    [parts[0], parts.slice(1).join(' '), email]
  );
  const member = await getMemberWithRole(email, schema);
  await pool.query(
    `INSERT INTO public.portal_role_requests (user_id, workspace_member_id, user_workspace_id, full_name, email, requested_role_label, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
     ON CONFLICT (email) DO UPDATE SET user_id = EXCLUDED.user_id, workspace_member_id = EXCLUDED.workspace_member_id,
       user_workspace_id = EXCLUDED.user_workspace_id, full_name = EXCLUDED.full_name,
       requested_role_label = EXCLUDED.requested_role_label, status = 'PENDING', updated_at = now()`,
    [member?.user_id || null, member?.member_id || null, member?.user_workspace_id || null, fullName, email, requestedRole]
  );

  return sendJson(res, 201, {
    autoActivated: false,
    roleLabel: ROLES.PENDING,
    requestedRole,
    email,
    message: `Đã tạo tài khoản ${email}. Vai trò "${requestedRole}" đang chờ Admin duyệt.`,
  });
}

async function handleChangePassword(req, res) {
  const sess = await getSession(req);
  if (!sess) return sendJson(res, 401, { error: 'Vui lòng đăng nhập.' });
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
