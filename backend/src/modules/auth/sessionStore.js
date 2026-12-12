'use strict';

const crypto = require('node:crypto');
const { SESSION_TTL_MS } = require('../../config/env');
const { signToken, verifySignedToken } = require('../../utils/crypto');
const { parseCookies } = require('../../utils/http');

const sessions = new Map();

function createSessionCookie(sessionData) {
  const sid = crypto.randomBytes(24).toString('hex');
  sessions.set(sid, { ...sessionData, expiresAt: Date.now() + SESSION_TTL_MS });
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return `esports_portal_session=${encodeURIComponent(signToken(sid))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function getSession(req) {
  const cookies = parseCookies(req);
  const sid = verifySignedToken(cookies.esports_portal_session);
  if (!sid) return null;
  const sess = sessions.get(sid);
  if (!sess || Date.now() > sess.expiresAt) {
    sessions.delete(sid);
    return null;
  }
  return { sid, ...sess };
}

function destroySession(req) {
  const cookies = parseCookies(req);
  const sid = verifySignedToken(cookies.esports_portal_session);
  if (sid) sessions.delete(sid);
}

function revokeSessionsForEmail(email) {
  const target = String(email || '').toLowerCase();
  for (const [sid, sess] of sessions.entries()) {
    if (String(sess.email || '').toLowerCase() === target) {
      sessions.delete(sid);
    }
  }
}

module.exports = {
  createSessionCookie,
  getSession,
  destroySession,
  revokeSessionsForEmail,
};
