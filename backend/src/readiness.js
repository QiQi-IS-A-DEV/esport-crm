'use strict';

const { pool } = require('./db/pool');
const { CRM_INTERNAL_URL } = require('./config/env');
const { sendJson } = require('./utils/http');
const { sessionReady } = require('./modules/auth/sessionStore');

// Coalesce probes if a busy pool cannot issue a query immediately.
let pending;

async function checkDependencies() {
  const [db, twenty, redis] = await Promise.all([
    pool.query({
      text: `SELECT 1 FROM core.workspace
             WHERE "deletedAt" IS NULL
               AND to_regclass('public.portal_user_scopes') IS NOT NULL
               AND to_regclass('public.portal_player_accounts') IS NOT NULL
               AND to_regclass('public.portal_role_requests') IS NOT NULL
               AND to_regclass('public.portal_team_applications') IS NOT NULL
               AND to_regclass('public.portal_player_history') IS NOT NULL
               AND to_regclass('public.uq_portal_pending_application') IS NOT NULL
               AND to_regclass('public.uq_portal_player_account') IS NOT NULL
               AND EXISTS (SELECT FROM pg_attribute WHERE attrelid = to_regclass('public.portal_team_applications')
                           AND attname = 'rejection_reason' AND NOT attisdropped)
               AND to_regclass('public.portal_user_status') IS NOT NULL
               AND to_regclass('public.portal_opportunity_reviews') IS NOT NULL
               AND to_regclass('public.portal_audit_logs') IS NOT NULL
               AND to_regclass(format('%I._team', "databaseSchema")) IS NOT NULL
               AND to_regclass(format('%I._player', "databaseSchema")) IS NOT NULL
             LIMIT 1`,
      query_timeout: 2000,
    }),
    fetch(`${CRM_INTERNAL_URL}/healthz`, {
      signal: AbortSignal.timeout(2000),
      redirect: 'error',
    }).then(async response => {
      await response.body?.cancel();
      return response.ok;
    }),
    sessionReady(),
  ]);
  return db.rowCount === 1 && twenty && redis;
}

async function handleReadiness(_req, res) {
  pending ??= checkDependencies().catch(() => false).finally(() => { pending = undefined; });
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => resolve(false), 2500);
  });
  const ready = await Promise.race([pending, deadline]);
  clearTimeout(timer);
  return sendJson(res, ready ? 200 : 503, { status: ready ? 'ready' : 'unavailable' });
}

module.exports = { handleReadiness };
