'use strict';

const { pool, getWorkspaceMeta } = require('./pool');
const rosterSql = require('./rosterSql');

async function initPortalSchema({ seed = true } = {}) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.portal_role_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid,
      workspace_member_id uuid,
      user_workspace_id uuid,
      full_name text NOT NULL,
      email text NOT NULL UNIQUE,
      requested_role_label text NOT NULL,
      note text DEFAULT '',
      status text NOT NULL DEFAULT 'PENDING',
      reviewed_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.portal_player_accounts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      full_name text NOT NULL,
      player_id uuid,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    ALTER TABLE public.portal_player_accounts
      ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

    CREATE TABLE IF NOT EXISTS public.portal_team_applications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      player_id uuid NOT NULL,
      player_email text NOT NULL,
      team_id uuid NOT NULL,
      message text DEFAULT '',
      status text NOT NULL DEFAULT 'PENDING',
      reviewed_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.portal_user_scopes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      workspace_member_id uuid NOT NULL,
      user_email text NOT NULL,
      team_id uuid NOT NULL,
      scope_role text NOT NULL DEFAULT 'ASSIGNED',
      assigned_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (workspace_member_id, team_id)
    );

    CREATE TABLE IF NOT EXISTS public.portal_user_status (
      workspace_member_id uuid PRIMARY KEY,
      email text NOT NULL UNIQUE,
      is_active boolean NOT NULL DEFAULT true,
      notes text DEFAULT '',
      updated_by text,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.portal_opportunity_reviews (
      opportunity_id uuid PRIMARY KEY,
      team_id uuid,
      evaluation_status text NOT NULL DEFAULT 'PENDING_REVIEW',
      evaluation_score integer,
      evaluation_note text DEFAULT '',
      evaluated_by text,
      evaluated_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.portal_audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      actor_email text NOT NULL,
      actor_role text NOT NULL,
      action text NOT NULL,
      target_type text NOT NULL,
      target_id text,
      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    ${rosterSql}
  `);

  if (seed) await seedInitialScopesAndOwners();
}

async function seedInitialScopesAndOwners() {
  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const scopeCount = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.portal_user_scopes`);
  if (scopeCount.rows[0].cnt === 0) {
    const [membersRes, teamsRes] = await Promise.all([
      pool.query(`SELECT id, "userEmail" FROM "${schema}"."workspaceMember" WHERE "deletedAt" IS NULL`),
      pool.query(`SELECT id, name FROM "${schema}"._team WHERE "deletedAt" IS NULL ORDER BY "createdAt" ASC`),
    ]);

    const byEmail = Object.fromEntries(membersRes.rows.map((m) => [m.userEmail.toLowerCase(), m]));
    const gam = teamsRes.rows.find((t) => t.name.includes('GAM')) || teamsRes.rows[0];
    const vikings = teamsRes.rows.find((t) => t.name.includes('Vikings')) || teamsRes.rows[1];

    const seeds = [];
    if (byEmail['manager@esportscrm.vn'] && gam) {
      seeds.push([byEmail['manager@esportscrm.vn'].id, 'manager@esportscrm.vn', gam.id, 'MANAGER']);
    }
    if (byEmail['teamops@esportscrm.vn'] && gam) {
      seeds.push([byEmail['teamops@esportscrm.vn'].id, 'teamops@esportscrm.vn', gam.id, 'OPS']);
    }
    if (byEmail['teamops@esportscrm.vn'] && vikings && vikings.id !== gam?.id) {
      seeds.push([byEmail['teamops@esportscrm.vn'].id, 'teamops@esportscrm.vn', vikings.id, 'OPS']);
    }
    for (const [mid, email, tid, srole] of seeds) {
      await pool.query(
        `INSERT INTO public.portal_user_scopes (workspace_member_id, user_email, team_id, scope_role, assigned_by)
         VALUES ($1, $2, $3, $4, 'system-seed') ON CONFLICT (workspace_member_id, team_id) DO NOTHING`,
        [mid, email, tid, srole]
      );
    }
  }

  // Assign initial Partnership Staff owner to half of unassigned opportunities so demo workflow works immediately
  const partnerRes = await pool.query(
    `SELECT id FROM "${schema}"."workspaceMember" WHERE LOWER("userEmail") = 'partner@esportscrm.vn' AND "deletedAt" IS NULL LIMIT 1`
  );
  const ownedCount = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM "${schema}".opportunity WHERE "deletedAt" IS NULL AND "ownerId" IS NOT NULL`
  );
  if (partnerRes.rows.length > 0 && ownedCount.rows[0].cnt === 0) {
    const partnerId = partnerRes.rows[0].id;
    await pool.query(
      `UPDATE "${schema}".opportunity
       SET "ownerId" = $1
       WHERE id IN (
         SELECT id FROM "${schema}".opportunity
         WHERE "deletedAt" IS NULL AND "ownerId" IS NULL
         ORDER BY "createdAt" ASC
         LIMIT 3
       )`,
      [partnerId]
    );
    await pool.query(
      `UPDATE "${schema}".company
       SET "accountOwnerId" = $1
       WHERE id IN (
         SELECT id FROM "${schema}".company
         WHERE "deletedAt" IS NULL AND "accountOwnerId" IS NULL
         ORDER BY "createdAt" ASC
         LIMIT 3
       )`,
      [partnerId]
    );
  }
}

module.exports = { initPortalSchema };
