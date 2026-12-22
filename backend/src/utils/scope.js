'use strict';

const { ROLES } = require('../config/env');
const { pool, getWorkspaceMeta } = require('../db/pool');
const { sendJson } = require('./http');
const { getSession, destroySession } = require('../modules/auth/sessionStore');

// Keep all account writes on one client, including deployments with a pool of one.
async function withAccountTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query(result?.error ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function getActiveSession(req, res = null) {
  const sess = await getSession(req);
  if (!sess) {
    if (res) sendJson(res, 401, { error: 'Vui lòng đăng nhập để tiếp tục.' });
    return null;
  }

  const { databaseSchema: schema } = await getWorkspaceMeta();
  let active = false;
  if (sess.roleLabel === ROLES.PLAYER && sess.playerId) {
    const player = await pool.query(
      `SELECT pa.is_active FROM public.portal_player_accounts pa
       JOIN "${schema}"._player p ON p.id = pa.player_id AND p."deletedAt" IS NULL
       WHERE pa.player_id = $1 AND LOWER(pa.email) = LOWER($2)`,
      [sess.playerId, sess.email]
    );
    active = player.rows[0]?.is_active === true;
  } else if (sess.memberId && sess.roleLabel !== ROLES.PENDING) {
    const member = await pool.query(
      `SELECT COALESCE(st.is_active, true) AS is_active
       FROM "${schema}"."workspaceMember" wm
       LEFT JOIN public.portal_user_status st ON st.workspace_member_id = wm.id
       WHERE wm.id = $1 AND LOWER(wm."userEmail") = LOWER($2) AND wm."deletedAt" IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM public.portal_role_requests rr
           WHERE rr.workspace_member_id = wm.id AND rr.status <> 'APPROVED'
         )
         AND EXISTS (
           SELECT 1 FROM core."userWorkspace" uw
           JOIN core."roleTarget" rt ON rt."userWorkspaceId" = uw.id
           JOIN core.role r ON r.id = rt."roleId"
           WHERE uw.id = $3 AND uw."userId" = wm."userId" AND uw."deletedAt" IS NULL
             AND r.label = $4 AND r."isSystemSideEffect" = false
         )`,
      [sess.memberId, sess.email, sess.userWorkspaceId, sess.roleLabel]
    );
    active = member.rows[0]?.is_active === true;
  }

  if (!active) {
    await destroySession(req);
    if (res) sendJson(res, 403, { error: 'Tài khoản bị khóa hoặc quyền truy cập đã thay đổi. Vui lòng đăng nhập lại.' });
    return null;
  }
  return sess;
}

async function requireAuth(req, res, allowedRoles = null) {
  const sess = await getActiveSession(req, res);
  if (!sess) return null;

  if (Array.isArray(allowedRoles) && !allowedRoles.includes(sess.roleLabel)) {
    sendJson(res, 403, { error: `Vai trò "${sess.roleLabel}" không có quyền thực hiện thao tác này.` });
    return null;
  }

  return sess;
}

/**
 * Returns null for Admin (unrestricted), or UUID[] of assigned teams for scoped roles.
 */
async function getAllowedTeamIds(sess) {
  if (sess.roleLabel === ROLES.ADMIN) return null;
  if (!sess.memberId) return [];

  const res = await pool.query(
    `SELECT team_id FROM public.portal_user_scopes WHERE workspace_member_id = $1`,
    [sess.memberId]
  );
  return res.rows.map((r) => r.team_id);
}

async function isTeamAllowed(sess, teamId) {
  const allowed = await getAllowedTeamIds(sess);
  if (allowed === null) return true;
  return allowed.includes(teamId);
}

async function logAudit({ actorEmail, actorRole, action, targetType, targetId = null, details = {} }) {
  try {
    await pool.query(
      `INSERT INTO public.portal_audit_logs (actor_email, actor_role, action, target_type, target_id, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [actorEmail, actorRole, action, targetType, targetId ? String(targetId) : null, JSON.stringify(details)]
    );
  } catch (err) {
    console.error('[Audit Log Warning]', err.message);
  }
}

module.exports = {
  withAccountTransaction,
  getActiveSession,
  requireAuth,
  getAllowedTeamIds,
  isTeamAllowed,
  logAudit,
};
