'use strict';

const { ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds } = require('../../utils/scope');
const { staffOpportunity, expiringSponsorship, expiringPlayerContract } = require('./reportFilters');

async function handleRoleAlerts(req, res) {
  const sess = await requireAuth(req, res);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const alerts = [];
  let expiringSponsors = 0;
  let expiringPlayers = 0;

  if (sess.roleLabel === ROLES.ADMIN) {
    const r = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM public.portal_role_requests WHERE status = 'PENDING') AS pending_roles,
        (SELECT COUNT(*)::int FROM public.portal_team_applications WHERE status = 'PENDING') AS pending_apps,
        (SELECT COUNT(*)::int FROM "${schema}"._player p WHERE p."deletedAt" IS NULL AND ${expiringPlayerContract}) AS expiring_players,
        COUNT(*) FILTER (WHERE o."ownerId" IS NULL)::int AS unassigned_opps,
        COUNT(*) FILTER (WHERE ${expiringSponsorship})::int AS expiring_sponsors
      FROM "${schema}".opportunity o
      WHERE o."deletedAt" IS NULL
    `);
    const row = r.rows[0];
    expiringPlayers = row.expiring_players;
    expiringSponsors = row.expiring_sponsors;
    if (row.pending_roles > 0) alerts.push({ type: 'ROLE_REQUESTS', count: row.pending_roles, message: `${row.pending_roles} yêu cầu duyệt Role đang chờ xử lý.` });
    if (row.pending_apps > 0) alerts.push({ type: 'TEAM_APPLICATIONS', count: row.pending_apps, message: `${row.pending_apps} đơn xin gia nhập đội đang chờ.` });
    if (row.unassigned_opps > 0) alerts.push({ type: 'UNASSIGNED_OPPS', count: row.unassigned_opps, message: `${row.unassigned_opps} cơ hội chưa có nhân viên phụ trách.` });
  } else if (sess.roleLabel === ROLES.TEAM_OPS) {
    const allowed = await getAllowedTeamIds(sess);
    if (allowed.length > 0) {
      const r = await pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM public.portal_team_applications WHERE team_id = ANY($1::uuid[]) AND status = 'PENDING') AS pending_apps,
           (SELECT COUNT(*)::int FROM "${schema}"._player p WHERE p."teamId" = ANY($1::uuid[]) AND p."deletedAt" IS NULL AND ${expiringPlayerContract}) AS expiring_contracts`,
        [allowed]
      );
      const row = r.rows[0];
      if (row.pending_apps > 0) alerts.push({ type: 'TEAM_APPLICATIONS', count: row.pending_apps, message: `${row.pending_apps} đơn gia nhập đội cần duyệt.` });
      expiringPlayers = row.expiring_contracts;
    }
  } else if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF) {
    const r = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE rev.evaluation_status = 'NEEDS_REVISION')::int AS need_rev,
              COUNT(*) FILTER (WHERE ${expiringSponsorship})::int AS expiring_sponsors
       FROM "${schema}".opportunity o
       LEFT JOIN public.portal_opportunity_reviews rev ON rev.opportunity_id = o.id
       WHERE o."deletedAt" IS NULL AND ${staffOpportunity}`,
      [sess.memberId]
    );
    expiringSponsors = r.rows[0].expiring_sponsors;
    if (r.rows[0].need_rev > 0) {
      alerts.push({ type: 'NEEDS_REVISION', count: r.rows[0].need_rev, message: `${r.rows[0].need_rev} cơ hội của bạn cần chỉnh sửa theo góp ý Manager.` });
    }
  } else if (sess.roleLabel === ROLES.PARTNERSHIP_MANAGER) {
    const allowed = await getAllowedTeamIds(sess);
    const r = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE ${expiringSponsorship})::int AS expiring_sponsors,
         COUNT(*) FILTER (WHERE o."ownerId" IS NULL)::int AS unassigned,
         COUNT(*) FILTER (WHERE COALESCE(rev.evaluation_status, 'PENDING_REVIEW') = 'PENDING_REVIEW')::int AS pending_eval
       FROM "${schema}".opportunity o
       LEFT JOIN public.portal_opportunity_reviews rev ON rev.opportunity_id = o.id
       WHERE o."deletedAt" IS NULL AND (rev.team_id IS NULL OR rev.team_id = ANY($1::uuid[]))`,
      [allowed]
    );
    const row = r.rows[0];
    expiringSponsors = row.expiring_sponsors;
    if (row.unassigned > 0) alerts.push({ type: 'UNASSIGNED_OPPS', count: row.unassigned, message: `${row.unassigned} cơ hội chưa phân công Partnership Staff.` });
    if (row.pending_eval > 0) alerts.push({ type: 'PENDING_EVAL', count: row.pending_eval, message: `${row.pending_eval} cơ hội đang chờ Manager đánh giá.` });
  } else if (sess.roleLabel === ROLES.PLAYER) {
    const r = await pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM public.portal_team_applications WHERE player_id = $1 AND status = 'PENDING') AS pending_apps,
         (SELECT COUNT(*)::int FROM "${schema}"._player p WHERE p.id = $1 AND p."deletedAt" IS NULL AND ${expiringPlayerContract}) AS expiring`,
      [sess.playerId]
    );
    if (r.rows[0].pending_apps > 0) alerts.push({ type: 'PENDING_APPS', count: r.rows[0].pending_apps, message: `Bạn có ${r.rows[0].pending_apps} đơn xin gia nhập đội đang chờ duyệt.` });
    if (r.rows[0].expiring > 0) alerts.push({ type: 'CONTRACT_EXPIRING', count: 1, message: 'Hợp đồng hiện tại của bạn sắp hết hạn trong 30 ngày.' });
  }

  if (expiringPlayers > 0) alerts.push({ type: 'EXPIRING_CONTRACTS', count: expiringPlayers, message: `${expiringPlayers} hợp đồng tuyển thủ sắp hết hạn trong 30 ngày.` });
  if (expiringSponsors > 0) alerts.push({ type: 'EXPIRING_SPONSORSHIPS', count: expiringSponsors, message: `${expiringSponsors} hợp đồng tài trợ sắp hết hạn trong 30 ngày.` });
  return sendJson(res, 200, { roleLabel: sess.roleLabel, alerts });
}

module.exports = { handleRoleAlerts };
