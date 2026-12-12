'use strict';

const { Pool } = require('pg');
const { PG_CONFIG } = require('../config/env');

const pool = new Pool(PG_CONFIG);

async function getWorkspaceMeta() {
  const res = await pool.query(`
    SELECT id, "displayName", "databaseSchema", "inviteHash"
    FROM core.workspace
    WHERE "deletedAt" IS NULL
    ORDER BY "createdAt" ASC
    LIMIT 1
  `);
  if (res.rows.length === 0) {
    throw new Error('Workspace not initialized');
  }
  return res.rows[0];
}

module.exports = { pool, getWorkspaceMeta };
