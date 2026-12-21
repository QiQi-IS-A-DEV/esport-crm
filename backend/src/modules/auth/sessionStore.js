'use strict';

const crypto = require('node:crypto');
const Redis = require('ioredis');
const { SESSION_TTL_MS, SESSION_SECRET } = require('../../config/env');
const { signToken, verifySignedToken } = require('../../utils/crypto');
const { parseCookies } = require('../../utils/http');

const url = process.env.PORTAL_REDIS_URL || process.env.REDIS_URL;
if (!SESSION_SECRET || !url) throw new Error('Portal requires ENCRYPTION_KEY and a Redis URL');
const redis = new Redis(url, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 0,
  connectTimeout: 2000,
  commandTimeout: 2000,
  autoResendUnfulfilledCommands: false,
});
redis.on('error', () => console.warn('Portal Redis unavailable'));
const prefix = process.env.PORTAL_SESSION_PREFIX || 'esports:portal:v1';
const key = crypto.hkdfSync('sha256', SESSION_SECRET, prefix, 'portal-session-data', 32);

class SessionUnavailable extends Error {}

async function run(operation) {
  try {
    return await operation();
  } catch {
    throw new SessionUnavailable('Kho phiên đăng nhập tạm thời không khả dụng.');
  }
}

function account(email) {
  return crypto.createHmac('sha256', key).update(email.trim().toLowerCase()).digest('hex');
}

function readId(req) {
  const value = parseCookies(req).esports_portal_session;
  if (!/^[a-f0-9]{64}:[a-f0-9]{48}\.[a-f0-9]{64}$/.test(value)) return null;
  return verifySignedToken(value);
}

// A session may contain a Twenty admin token. Bind the encrypted payload to its ID.
function seal(sid, data) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(sid));
  const body = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function open(sid, encoded) {
  const bytes = Buffer.from(encoded, 'base64');
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(sid));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
}

const sessionKey = sid => `${prefix}:{${sid.split(':')[0]}}:session:${sid.split(':')[1]}`;
const generationKey = user => `${prefix}:{${user}}:generation`;

async function createSessionCookie(sessionData) {
  const user = account(sessionData.email);
  const sid = user + ':' + crypto.randomBytes(24).toString('hex');
  // All devices share a generation. Removing it invalidates them without scanning Redis.
  const generation = await run(async () => {
    const results = await redis.multi()
      .set(generationKey(user), crypto.randomBytes(24).toString('hex'), 'PX', SESSION_TTL_MS, 'NX')
      .pexpire(generationKey(user), SESSION_TTL_MS)
      .get(generationKey(user))
      .exec();
    if (results.some(([err]) => err) || !results[2][1]) throw new Error();
    return results[2][1];
  });
  const payload = seal(sid, { ...sessionData, generation, expiresAt: Date.now() + SESSION_TTL_MS });
  await run(() => redis.set(sessionKey(sid), payload, 'PX', SESSION_TTL_MS));
  return `esports_portal_session=${encodeURIComponent(signToken(sid))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`;
}

async function getSession(req) {
  const sid = readId(req);
  if (!sid) return null;
  const [payload, current] = await run(() => redis.mget(sessionKey(sid), generationKey(sid.split(':')[0])));
  if (!payload || !current) return null;
  const { generation, ...session } = await run(() => open(sid, payload));
  if (generation !== current || Date.now() >= session.expiresAt) return null;
  return { sid, ...session };
}

async function destroySession(req) {
  const sid = readId(req);
  if (sid) await run(() => redis.del(sessionKey(sid)));
}

async function revokeSessionsForEmail(email) {
  await run(() => redis.del(generationKey(account(email))));
}

async function sessionReady() {
  return redis.status === 'ready' && await redis.ping() === 'PONG';
}

module.exports = {
  createSessionCookie, getSession, destroySession, revokeSessionsForEmail,
  sessionReady, SessionUnavailable,
};
