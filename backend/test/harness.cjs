'use strict';

const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

// Store only Redis keys locally. The real session store still signs cookies,
// encrypts session data and invalidates all devices by generation.
class MemoryRedis {
  data = new Map();
  on() {}
  set(key, value, unit, ttl, mode) {
    if (mode !== 'NX' || !this.data.has(key)) this.data.set(key, value);
  }
  mget(...keys) { return keys.map(key => this.data.get(key)); }
  del(key) { this.data.delete(key); }
  multi() {
    const redis = this;
    return {
      set(...args) { redis.set(...args); return this; },
      pexpire() { return this; },
      get(key) { this.key = key; return this; },
      exec() { return [[null, 'OK'], [null, 1], [null, redis.data.get(this.key)]]; },
    };
  }
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function postgres() {
  const reservation = http.createServer();
  const port = await listen(reservation);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-portal-'));
  const data = path.join(dir, 'data');
  const password = randomUUID();
  const pwfile = path.join(dir, 'pw');
  const run = (exe, args) => execFileSync(path.join(process.env.PG_BIN || '', exe), args, {
    // On Windows the server can inherit pg_ctl's stderr pipe and keep execFileSync waiting.
    windowsHide: true, stdio: exe === 'pg_ctl' ? 'ignore' : ['ignore', 'ignore', 'pipe'],
  });
  const stop = () => {
    if (fs.existsSync(path.join(data, 'postmaster.pid'))) {
      run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  };
  try {
    fs.writeFileSync(pwfile, password, { mode: 0o600 });
    run('initdb', ['-D', data, '-U', 'hq_test', '-A', 'scram-sha-256', '--pwfile', pwfile,
      '--no-sync', '--no-locale', '--encoding=UTF8']);
    fs.unlinkSync(pwfile);
    await new Promise(resolve => reservation.close(resolve));
    // PGDG defaults to /var/run/postgresql, which is not writable by the CI user.
    const socket = process.platform === 'win32' ? '' : " -c unix_socket_directories=''";
    run('pg_ctl', ['-D', data, '-l', path.join(dir, 'server.log'), '-o',
      `-F -h 127.0.0.1 -p ${port} -c timezone=UTC -c statement_timeout=5000${socket}`, '-w', 'start']);
    process.env.PG_DATABASE_URL = `postgresql://hq_test:${password}@127.0.0.1:${port}/postgres?sslmode=disable`;
    return stop;
  } catch (error) {
    reservation.close();
    stop();
    throw error;
  }
}

async function start() {
  const stop = await postgres();
  let pool;
  const twenty = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { query, variables } = JSON.parse(body);
    const data = {};
    if (query.includes('getLoginTokenFromCredentials')) {
      data.getLoginTokenFromCredentials = { loginToken: { token: 'test-login' } };
    } else if (query.includes('getAuthTokensFromLoginToken')) {
      data.getAuthTokensFromLoginToken = { tokens: { accessOrWorkspaceAgnosticToken: { token: 'test-token' } } };
    } else if (query.includes('signUpInWorkspace')) {
      const id = randomUUID();
      await pool.query('INSERT INTO core."userWorkspace" (id,"userId","workspaceId") VALUES ($1,$1,$2)', [id, variables.wsId]);
      await pool.query('INSERT INTO fixture."workspaceMember" (id,"userId","userEmail") VALUES ($1,$1,$2)', [id, variables.email]);
      data.signUpInWorkspace = { workspace: { id: variables.wsId } };
    } else if (query.includes('updateWorkspaceMemberRole') && req.headers.authorization === 'Bearer test-token') {
      await pool.query('INSERT INTO core."roleTarget" SELECT id,$2 FROM core."userWorkspace" WHERE "userId"=$1',
        [variables.memberId, variables.roleId]);
      data.updateWorkspaceMemberRole = { id: variables.memberId };
    }
    res.end(JSON.stringify({ data }));
  });
  const portal = http.createServer();
  const close = async () => {
    portal.close();
    twenty.close();
    try { await pool?.end(); } finally { stop(); }
  };
  try {
    Object.assign(process.env, {
      ENCRYPTION_KEY: randomUUID(),
      PG_SSL_ALLOW_SELF_SIGNED: 'false',
      PG_POOL_MAX_CONNECTIONS_PORTAL: '8',
      CRM_INTERNAL_URL: `http://127.0.0.1:${await listen(twenty)}`,
      CRM_PUBLIC_URL: '',
      PORTAL_REDIS_URL: 'redis://127.0.0.1:1',
    });
    const redis = require.resolve('ioredis');
    require.cache[redis] = { loaded: true, exports: MemoryRedis };
    ({ pool } = require('../src/db/pool'));
    const { initPortalSchema } = require('../src/db/schema');
    const { routeRequest } = require('../src/router');
    await pool.query(fs.readFileSync(path.join(__dirname, 'workspace.sql'), 'utf8'));
    await initPortalSchema({ seed: false });
    const triggers = fs.readFileSync(path.join(__dirname, '../../database/esports-business-logic.sql'), 'utf8');
    await pool.query(triggers.replaceAll(/workspace_[a-z0-9]+/g, 'fixture'));
    portal.on('request', routeRequest);
    const url = `http://127.0.0.1:${await listen(portal)}/portal-api`;
    return { pool, url, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { start };
