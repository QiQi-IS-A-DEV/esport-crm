'use strict';

// From backend/: npm ci, then node --test test/portal.test.js
// PostgreSQL 17+ tools must be on PATH or set PG_BIN (e.g. C:\Program Files\PostgreSQL\17\bin).
// Run as an ordinary user. The harness never reads .env or uses an existing database.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { before, after, beforeEach, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { start } = require('./harness.cjs');

let db, admin, ops, staff, manager;
const home = randomUUID(), away = randomUUID();
const password = 'Fixture-Password-1';
const pipeline = '/partnership/opportunities';
const sql = async (query, params) => (await db.pool.query(query, params)).rows;

async function request(user, method, path, body, expected) {
  const response = await fetch(db.url + path, {
    method,
    headers: { 'content-type': 'application/json', cookie: user?.cookie || '' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json();
  if (expected) assert.equal(response.status, expected, `${method} ${path}: ${data.error || response.status}`);
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
const get = async (user, path, expected = 200) => (await request(user, 'GET', path, undefined, expected)).data;
const post = (user, path, body, expected = 200) => request(user, 'POST', path, body, expected);

async function member(name, role) {
  const id = randomUUID();
  const email = name + '@hq.test';
  await sql('INSERT INTO core.role (label, "workspaceId") SELECT $1, id FROM core.workspace ON CONFLICT DO NOTHING', [role]);
  await sql('INSERT INTO core."userWorkspace" (id, "userId", "workspaceId") SELECT $1, $1, id FROM core.workspace', [id]);
  await sql('INSERT INTO core."roleTarget" SELECT $1, id FROM core.role WHERE label = $2', [id, role]);
  await sql('INSERT INTO fixture."workspaceMember" (id, "userId", "userEmail", "nameFirstName") VALUES ($1,$1,$2,$3)', [id, email, name]);
  const { data, cookie } = await post(null, '/auth/login', { email, password });
  assert.equal(data.roleLabel, role);
  assert.ok(cookie);
  return { id, email, cookie };
}

function register(email, expected) {
  return post(null, '/auth/register', {
    email, password, nickname: 'Rookie', fullName: 'HQ Rookie', requestedRole: 'Player',
  }, expected);
}

async function player() {
  const email = randomUUID() + '@hq.test';
  const { cookie } = await register(email, 201);
  const { player: record } = await get({ cookie }, '/player/dashboard');
  assert.equal(record.email, email);
  return { cookie, id: record.id, email };
}

before(async () => {
  db = await start();
  await sql("INSERT INTO fixture._team (id,name) VALUES ($1,'Home'), ($2,'Away')", [home, away]);
  admin = await member('admin', 'Admin');
  ops = await member('ops', 'Team Operations Staff');
  manager = await member('manager', 'Partnership Manager');
  staff = await member('staff', 'Partnership Staff');
  for (const user of [ops, manager, staff]) {
    await request(admin, 'PUT', `/admin/users/${user.id}/scopes`, { teamIds: [home] }, 200);
  }
});

beforeEach(async () => {
  await sql(`TRUNCATE fixture._player, fixture.company, fixture.person, fixture.opportunity,
    portal_opportunity_reviews, portal_player_accounts, portal_team_applications,
    portal_player_history, portal_role_requests, portal_audit_logs`);
});
after(async () => db?.close());

async function staffRequest(email) {
  await post(null, '/auth/register', { email, password, fullName: 'HQ Staff', requestedRole: 'Partnership Staff' }, 201);
  return (await get(admin, '/admin/data')).requests.find(row => row.email === email).id;
}

test('Admin: rejected and pending staff have distinct login responses and no session', async () => {
  const email = 'pending@hq.test';
  const requestId = await staffRequest(email);
  const pending = await post(null, '/auth/login', { email, password });
  assert.equal(pending.data.isPending, true);
  assert.equal(pending.cookie, undefined);
  const decision = { requestId, action: 'REJECT' };
  await post(staff, '/admin/decide', decision, 403);
  await post(admin, '/admin/decide', decision);
  await post(admin, '/admin/decide', decision, 409);
  const denied = await post(null, '/auth/login', { email, password }, 403);
  assert.equal(denied.data.isRejected, true);
  assert.equal(denied.cookie, undefined);
});

test('Admin: only staff roles can be assigned when approving an application', async () => {
  const email = 'newstaff@hq.test';
  const requestId = await staffRequest(email);
  await post(admin, '/admin/decide', { action: 'APPROVE', requestId, roleLabel: 'Admin' }, 400);
  await post(admin, '/admin/decide', { action: 'APPROVE', requestId, roleLabel: 'Partnership Staff' });
  const login = await post(null, '/auth/login', { email, password });
  assert.equal(login.data.roleLabel, 'Partnership Staff');
  await get(login, pipeline);
  await get(login, '/admin/data', 403);
});

test('Admin: locking a player revokes both devices and prevents login', async () => {
  const user = await player();
  const other = await post(null, '/auth/login', { email: user.email, password });
  const { playerAccounts } = await get(admin, '/admin/data');
  const path = `/admin/player-accounts/${playerAccounts[0].id}/status`;
  await post(admin, path, { isActive: false });
  await post(null, '/auth/login', { email: user.email, password }, 403);
  await post(admin, path, { isActive: true });
  for (const device of [user, other]) await get(device, '/player/dashboard', 401);
  await post(null, '/auth/login', { email: user.email, password });
});

test('Player: cannot claim an existing Twenty profile by registering with the same email', async () => {
  await sql(`INSERT INTO fixture._player (name, "emailPrimaryEmail") VALUES ('Existing', 'Existing@hq.test')`);
  await register('existing@hq.test', 409);
  assert.equal((await sql('SELECT * FROM portal_player_accounts')).length, 0);
  assert.equal((await sql('SELECT * FROM fixture._player')).length, 1);
});

test('Player: parallel registrations leave a single linked profile and account', async () => {
  const registrations = await Promise.all(['race@hq.test', 'Race@hq.test'].map(email => register(email, null)));
  assert.deepEqual(registrations.map(r => r.status).sort(), [201, 409]);
  const [{ id }] = await sql('SELECT id FROM fixture._player');
  assert.deepEqual(await sql('SELECT player_id FROM portal_player_accounts'), [{ player_id: id }]);
  assert.equal((await sql('SELECT * FROM fixture._player')).length, 1);
});

test('Player and Team Ops: scope, duplicate submission, approval without contract and cancellation of other offers', async () => {
  const user = await player();
  await get(user, '/admin/data', 403);
  await get(user, '/reports', 403);
  const other = await post(user, '/player/apply', { teamId: away }, 201);
  await post(ops, '/teamops/decide', { applicationId: other.data.applicationId, action: 'APPROVE' }, 403);
  const applications = await Promise.all([1, 2].map(() => request(user, 'POST', '/player/apply', { teamId: home })));
  assert.deepEqual(applications.map(a => a.status).sort(), [201, 409]);
  const { applicationId } = applications.find(a => a.status === 201).data;
  assert.deepEqual((await get(ops, '/teamops/data')).apps.map(a => a.id), [applicationId]);
  await post(ops, '/teamops/decide', { applicationId, action: 'REJECT' }, 400);
  await post(ops, '/teamops/decide', { applicationId, action: 'APPROVE' });
  const result = await get(user, '/player/dashboard');
  assert.equal(result.player.teamId, home);
  for (const key of ['contractStatus', 'contractStartDate', 'contractEndDate']) assert.equal(result.player[key], null);
  assert.equal(result.applications.find(a => a.team_id === away).status, 'CANCELLED');
  await post(user, '/player/apply', { teamId: away }, 409);
});

test('Team Ops and Admin: simultaneous approval and rejection yield one committed decision', async () => {
  const user = await player();
  const { data: { applicationId } } = await post(user, '/player/apply', { teamId: home }, 201);
  const reason = 'Team full';
  // Hold a row lock until both HTTP requests are blocked inside PostgreSQL.
  const gate = await db.pool.connect();
  let results, waiting = 0;
  try {
    await gate.query('BEGIN');
    await gate.query('SELECT id FROM fixture._player WHERE id=$1 FOR UPDATE', [user.id]);
    results = Promise.all([
      request(ops, 'POST', '/teamops/decide', { applicationId, action: 'APPROVE' }),
      request(admin, 'POST', '/teamops/decide', { applicationId, action: 'REJECT', reason }),
    ]);
    for (let i = 0; i < 100 && waiting < 2; i++) {
      const rows = await sql("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'");
      waiting = rows.length;
      if (waiting < 2) await delay(20);
    }
  } finally {
    await gate.query('ROLLBACK');
    gate.release();
  }
  const [approve, reject] = await results;
  assert.equal(waiting, 2, 'Both requests must be in flight at the same time');
  assert.deepEqual([approve.status, reject.status].sort(), [200, 409]);
  const won = approve.status === 200;
  const [row] = await sql('SELECT * FROM portal_team_applications WHERE id=$1', [applicationId]);
  assert.equal(row.status, won ? 'APPROVED' : 'REJECTED');
  assert.equal(row.reviewed_by, won ? ops.email : admin.email);
  assert.equal(row.rejection_reason, won ? null : reason);
  assert.equal((await get(user, '/player/dashboard')).player.teamId, won ? home : null);
  const logs = await sql("SELECT action FROM portal_audit_logs WHERE target_id=$1 AND action IN ('APPROVE_TEAM_APP','REJECT_TEAM_APP')", [applicationId]);
  assert.deepEqual(logs, [{ action: won ? 'APPROVE_TEAM_APP' : 'REJECT_TEAM_APP' }]);
});

test('Two teams approving the same player cannot both gain a roster member', async () => {
  const user = await player();
  const requests = await Promise.all([home, away].map(teamId => post(user, '/player/apply', { teamId }, 201)));
  const decisions = await Promise.all(requests.map(({ data }, index) =>
    request(index === 0 ? ops : admin, 'POST', '/teamops/decide', { applicationId: data.applicationId, action: 'APPROVE' })));
  assert.deepEqual(decisions.map(r => r.status).sort(), [200, 409]);
  const { player: record, applications } = await get(user, '/player/dashboard');
  assert.deepEqual(applications.map(a => a.status).sort(), ['APPROVED', 'CANCELLED']);
  assert.equal(record.teamId, applications.find(a => a.status === 'APPROVED').team_id);
  assert.deepEqual(await sql('SELECT action, to_team_id FROM portal_player_history'), [{ action: 'JOIN', to_team_id: record.teamId }]);
});

test('Team Ops: roster conflict rolls the decision back to pending', async () => {
  const user = await player();
  const { data: { applicationId } } = await post(user, '/player/apply', { teamId: home }, 201);
  await sql(`INSERT INTO fixture._player ("teamId", nickname) VALUES ($1,'rookie')`, [home]);
  await post(ops, '/teamops/decide', { applicationId, action: 'APPROVE' }, 409);
  const result = await get(user, '/player/dashboard');
  assert.equal(result.applications[0].status, 'PENDING');
  assert.equal(result.player.teamId, null);
  assert.deepEqual(await sql('SELECT * FROM portal_player_history'), []);
});

test('Team Ops: signing, renewal, termination, exit and player-visible history', async () => {
  const user = await player();
  const other = await player();
  const { data } = await post(user, '/player/apply', { teamId: home }, 201);
  await post(ops, '/teamops/decide', { applicationId: data.applicationId, action: 'APPROVE' });
  const path = '/players/' + user.id;
  const update = (action, body, expected = 200) => request(ops, 'PATCH', path, { action, ...body }, expected);
  const [{ today, end, extension }] = await sql(`SELECT CURRENT_DATE::text AS today,
    (CURRENT_DATE+30)::text AS end, (CURRENT_DATE+90)::text AS extension`);
  await update('SIGN', { contractStartDate: today, contractEndDate: end });
  await update('RENEW', { contractEndDate: end }, 400);
  await update('RENEW', { contractEndDate: extension });
  await update('EXIT', {}, 409);
  await update('TERMINATE', { reason: 'By mutual agreement' });
  await update('TRANSFER', { teamId: away }, 403);
  await update('EXIT', {});
  assert.equal((await get(user, '/player/dashboard')).player.teamId, null);
  await get(other, path + '/history', 403);
  const { history } = await get(user, path + '/history');
  assert.deepEqual(history.map(h => h.action), ['EXIT', 'TERMINATE', 'RENEW', 'SIGN', 'JOIN']);
  assert.equal(history[2].before_contract.contractEndDate, end);
  assert.equal(history[2].after_contract.contractEndDate, extension);
  await post(user, '/player/apply', { teamId: away }, 201);
  await request(admin, 'DELETE', path, undefined, 200);
  await get(user, '/player/dashboard', 401);
  assert.equal((await sql('SELECT is_active FROM portal_player_accounts WHERE player_id=$1', [user.id]))[0].is_active, false);
  assert.equal((await sql('SELECT status FROM portal_team_applications WHERE team_id=$1', [away]))[0].status, 'CANCELLED');
});

test('Team Ops and Player: expiry alerts require an active contract in the next 30 days', async () => {
  const user = await player();
  await sql(`UPDATE fixture._player SET "teamId"=$1, "contractStatus"='TERMINATED',
    "contractStartDate"=CURRENT_DATE-7, "contractEndDate"=CURRENT_DATE+7 WHERE id=$2`, [home, user.id]);
  await sql(`INSERT INTO fixture._player ("teamId","contractStatus","contractStartDate","contractEndDate") VALUES
    ($1,'ACTIVE',CURRENT_DATE-14,CURRENT_DATE+30), ($1,'ACTIVE',CURRENT_DATE-14,CURRENT_DATE+31),
    ($1,'EXPIRED',CURRENT_DATE-14,CURRENT_DATE-1), ($2,'ACTIVE',CURRENT_DATE-14,CURRENT_DATE+1)`, [home, away]);
  const alerts = async who => (await get(who, '/alerts')).alerts;
  assert.equal((await alerts(ops)).find(a => a.type === 'EXPIRING_CONTRACTS').count, 1);
  assert.equal((await alerts(user)).some(a => a.type === 'CONTRACT_EXPIRING'), false);
  await sql(`UPDATE fixture._player SET "contractStatus"='ACTIVE' WHERE id=$1`, [user.id]);
  assert.equal((await alerts(user)).find(a => a.type === 'CONTRACT_EXPIRING').count, 1);
  await sql(`UPDATE fixture._player SET "teamId"=NULL WHERE id=$1`, [user.id]);
  await post(user, '/player/apply', { teamId: away }, 409);
});

test('Partnership Staff: cannot move a contact from another owner into their own company', async () => {
  const mine = randomUUID(), theirs = randomUUID();
  await sql(`INSERT INTO fixture.company (id,name,"accountOwnerId") VALUES ($1,'HQ',$2),($3,'Other',$4)`,
    [mine, staff.id, theirs, admin.id]);
  const [{ id }] = await sql('INSERT INTO fixture.person ("companyId") VALUES ($1) RETURNING id', [theirs]);
  await request(staff, 'PATCH', '/partnership/people/' + id, { companyId: mine, firstName: 'Kai', lastName: 'Lee' }, 403);
  assert.equal((await sql('SELECT "companyId" FROM fixture.person'))[0].companyId, theirs);
});

test('Partnership Staff and Manager: ownership, global visibility and scoped evaluation', async () => {
  const other = randomUUID();
  await sql(`INSERT INTO fixture.opportunity (id,name,"ownerId","createdByWorkspaceMemberId") VALUES
    (gen_random_uuid(),'Owned',$1,$2), (gen_random_uuid(),'Created',NULL,$1),
    ($3,'Reassigned',$2,$1), (gen_random_uuid(),'Legacy',NULL,NULL)`, [staff.id, admin.id, other]);
  await sql('INSERT INTO portal_opportunity_reviews (opportunity_id,team_id) VALUES ($1,$2)', [other, away]);
  const mine = await get(staff, pipeline);
  assert.deepEqual(mine.opportunities.map(o => o.name).sort(), ['Created', 'Owned']);
  assert.equal(mine.pipelineSummary.find(s => s.stage === 'NEW').count, 2);
  assert.equal((await get(manager, pipeline)).opportunities.length, 4);
  assert.equal((await get(staff, '/reports')).summary.totalCount, 2);
  assert.equal((await get(manager, '/reports')).summary.totalCount, 4);
  const evaluation = { evaluationStatus: 'APPROVED', evaluationScore: 4 };
  const outOfScope = pipeline + '/' + other;
  await post(manager, outOfScope + '/evaluate', evaluation, 403);
  await post(manager, outOfScope + '/assign', { teamId: home, ownerId: staff.id }, 403);
  await request(staff, 'DELETE', outOfScope, undefined, 403);
  const owned = pipeline + '/' + mine.opportunities.find(o => o.name === 'Owned').id;
  await post(manager, owned + '/assign', { teamId: home, ownerId: staff.id });
  await post(manager, owned + '/evaluate', evaluation);
  await post(staff, owned + '/evaluate', evaluation, 403);
  assert.equal((await get(staff, '/reports')).summary.averageScore, 4);
});

test('Partnership: sponsorship alerts exclude expired, unsigned and other staff deals', async () => {
  await sql(`INSERT INTO fixture.company (name) VALUES ('HQ')`);
  await sql(`INSERT INTO fixture.opportunity (name, stage, "ownerId", "companyId", "contractStartDate",
      "contractEndDate", "amountAmountMicros", "amountCurrencyCode")
    SELECT 'Sponsor', stage, owner, c.id, CURRENT_DATE-10, CURRENT_DATE+days, 5000000, 'USD'
    FROM fixture.company c CROSS JOIN (VALUES ('PROPOSAL',$1::uuid,0), ('PROPOSAL',$1,-1),
       ('NEW',$1,3), ('PROPOSAL',$2::uuid,30)) v(stage,owner,days)`, [staff.id, admin.id]);
  for (const [user, count] of [[staff, 1], [manager, 2], [admin, 2]]) {
    const { alerts } = await get(user, '/alerts');
    assert.equal(alerts.find(a => a.type === 'EXPIRING_SPONSORSHIPS').count, count);
    assert.equal((await get(user, '/reports')).expiringSponsorships.length, count);
  }
});

test('Partnership: signed deals need a company, positive amount and both dates on create and edit', async () => {
  const [{ id: companyId }] = await sql(`INSERT INTO fixture.company (name,"accountOwnerId") VALUES ('HQ',$1) RETURNING id`, [staff.id]);
  const deal = { name: 'HQ sponsorship', companyId, stage: 'PROPOSAL', amountUsd: 120.5,
    contractStartDate: '2025-05-01', contractEndDate: '2025-12-31' };
  for (const invalid of [{ companyId: null }, { amountUsd: 0 }, { contractStartDate: null }, { contractEndDate: null }]) {
    await post(staff, pipeline, { ...deal, ...invalid }, 400);
  }
  const { data: { opportunity } } = await post(staff, pipeline, deal, 201);
  await request(staff, 'PATCH', pipeline + '/' + opportunity.id, { ...deal, amountUsd: 0 }, 400);
  await assert.rejects(sql('UPDATE fixture.opportunity SET "contractEndDate"=NULL'), { code: '22P02' });
  const report = await get(admin, '/reports?year=2025');
  assert.equal(report.summary.signedCount, 1);
  assert.equal(report.summary.signedRevenueUsd, 120.5);
  assert.equal(report.signedRevenue.monthly.length, 12);
  assert.equal(report.signedRevenue.monthly[4].amountUsd, 120.5);
  assert.equal(report.signedRevenue.quarterly[1].amountUsd, 120.5);
  await get(manager, '/reports?year=2025&year=2024', 400);
});
