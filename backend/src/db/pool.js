'use strict';

const { Pool } = require('pg');
const { PG_CONFIG } = require('../config/env');

const pool = new Pool(PG_CONFIG);

// Each process serves one workspace. Do not cache invite links.
let cachedWorkspace;
let expiresAt = 0;
let loading;

async function getWorkspaceMeta({ includeInvite = false } = {}) {
  if (includeInvite) return loadWorkspace(true);
  if (cachedWorkspace && Date.now() < expiresAt) return cachedWorkspace;
  if (!loading) {
    loading = loadWorkspace(false).then(workspace => {
      cachedWorkspace = workspace;
      expiresAt = Date.now() + 60_000;
      return workspace;
    }).finally(() => { loading = undefined; });
  }
  return loading;
}

async function loadWorkspace(includeInvite) {
  const res = await pool.query(`
    SELECT id, "displayName", "databaseSchema"${includeInvite ? ', "inviteHash"' : ''}
    FROM core.workspace
    WHERE "deletedAt" IS NULL
    ORDER BY "createdAt" ASC
    LIMIT 1
  `);
  if (res.rows.length === 0) {
    throw new Error('Workspace not initialized');
  }
  return Object.freeze(res.rows[0]);
}

module.exports = { pool, getWorkspaceMeta };
