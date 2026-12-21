'use strict';

const { ROLES } = require('../config/env');
const { pool } = require('../db/pool');
const { sendJson } = require('./http');
const { getSession, destroySession } = require('../modules/auth/sessionStore');

async function requireAuth(req, res, allowedRoles = null) {
  const sess = await getSession(req);
  if (!sess) {
    sendJson(res, 401, { error: 'Vui lòng đăng nhập để tiếp tục.' });
    return null;
  }

  if (sess.memberId) {
    const statusRes = await pool.query(
      `SELECT is_active FROM public.portal_user_status WHERE workspace_member_id = $1 LIMIT 1`,
      [sess.memberId]
    );
    if (statusRes.rows[0]?.is_active === false) {
      await destroySession(req);
      sendJson(res, 403, { error: 'Tài khoản đã bị Admin tạm khóa.' });
      return null;
    }
  } else if (sess.roleLabel === ROLES.PLAYER && sess.playerId) {
    const pRes = await pool.query(
      `SELECT is_active FROM public.portal_player_accounts WHERE player_id = $1 LIMIT 1`,
      [sess.playerId]
    );
    if (pRes.rows[0]?.is_active === false) {
      await destroySession(req);
      sendJson(res, 403, { error: 'Tài khoản tuyển thủ đã bị Admin tạm khóa.' });
      return null;
    }
  }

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
  requireAuth,
  getAllowedTeamIds,
  isTeamAllowed,
  logAudit,
};
