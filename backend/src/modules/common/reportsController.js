'use strict';

const { ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson } = require('../../utils/http');
const { requireAuth } = require('../../utils/scope');
const { staffOpportunity, expiringSponsorship } = require('./reportFilters');

// Khoảng trống trên biểu đồ là kỳ không có hợp đồng, kể cả khi cả năm trống.
function revenueSeries(periods, year) {
  const byPeriod = new Map(periods.map(row => [row.period, row]));
  const point = period => byPeriod.get(period) || { period, count: 0, amountUsd: 0 };
  return {
    monthly: Array.from({ length: 12 }, (_, i) => point(`${year}-${String(i + 1).padStart(2, '0')}`)),
    quarterly: Array.from({ length: 4 }, (_, i) => point(`${year}-Q${i + 1}`)),
    yearly: periods.filter(row => row.period.length === 4),
  };
}

async function handleReports(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_MANAGER, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  const mine = sess.roleLabel === ROLES.PARTNERSHIP_STAFF;
  if (mine && !sess.memberId) return sendJson(res, 403, { error: 'Thiếu thông tin nhân viên phụ trách.' });

  const years = new URL(req.url, 'http://localhost').searchParams.getAll('year');
  if (years.length > 1 || (years.length && !/^[1-9]\d{3}$/.test(years[0]))) {
    return sendJson(res, 400, { error: 'Chỉ chọn một năm gồm 4 chữ số từ 1000 đến 9999.' });
  }

  const { databaseSchema: schema } = await getWorkspaceMeta();
  // Một truy vấn để các chỉ số dùng cùng phạm vi quyền và ảnh chụp dữ liệu.
  // Chỉ giá trị USD mới được cộng vào tổng USD, không quy đổi ngầm tiền tệ.
  const { rows: [data] } = await pool.query(`
    WITH visible AS (
      SELECT o.id, o.name, o.stage, o."ownerId" AS owner_id,
             o."contractStartDate"::date AS start_date, o."contractEndDate"::date AS end_date,
             o.stage = 'PROPOSAL' AS signed,
             (${expiringSponsorship}) AS expiring,
             CASE WHEN o."amountCurrencyCode" = 'USD' THEN o."amountAmountMicros" END AS usd_micros,
             CASE WHEN rev.evaluation_status <> 'PENDING_REVIEW' THEN rev.evaluation_score END AS score
      FROM "${schema}".opportunity o
      LEFT JOIN public.portal_opportunity_reviews rev ON rev.opportunity_id = o.id
      WHERE o."deletedAt" IS NULL AND ($2::boolean OR ${staffOpportunity})
    ), stats AS (
      SELECT GROUPING(owner_id) AS overall, owner_id AS "ownerId",
             COUNT(*) AS "totalCount",
             COUNT(*) FILTER (WHERE signed) AS "signedCount",
             COUNT(*) FILTER (WHERE stage = 'CUSTOMER') AS "rejectedCount",
             COUNT(*) FILTER (WHERE stage IN ('NEW', 'SCREENING', 'MEETING')) AS "openCount",
             COUNT(*) FILTER (WHERE expiring) AS "expiringCount",
             COUNT(*) FILTER (WHERE signed AND start_date IS NULL) AS "missingStartDateCount",
             COUNT(*) FILTER (WHERE signed AND usd_micros IS NULL) AS "missingUsdCount",
             COALESCE(SUM(usd_micros) FILTER (WHERE signed), 0)::numeric / 1000000 AS "signedRevenueUsd",
             ROUND(100.0 * COUNT(*) FILTER (WHERE signed) / NULLIF(COUNT(*), 0), 2) AS "conversionRatePct",
             ROUND(100.0 * COUNT(*) FILTER (WHERE signed)
               / NULLIF(COUNT(*) FILTER (WHERE stage IN ('PROPOSAL', 'CUSTOMER')), 0), 2) AS "winRatePct",
             ROUND(AVG(score), 2) AS "averageScore"
      FROM visible
      GROUP BY GROUPING SETS ((), (owner_id))
    ), periods AS (
      SELECT period, COUNT(*) AS count,
             COALESCE(SUM(usd_micros), 0)::numeric / 1000000 AS "amountUsd"
      FROM visible
      CROSS JOIN LATERAL (VALUES (to_char(start_date, 'YYYY')),
                                 (to_char(start_date, 'YYYY-"Q"Q')),
                                 (to_char(start_date, 'YYYY-MM'))) AS buckets(period)
      WHERE signed AND start_date IS NOT NULL
        AND (length(period) = 4 OR EXTRACT(YEAR FROM start_date) = COALESCE($3::int, EXTRACT(YEAR FROM CURRENT_DATE)))
      GROUP BY period
    ), pipeline AS (
      SELECT stage, COUNT(*) AS count, COALESCE(SUM(usd_micros), 0)::numeric / 1000000 AS "totalUsd"
      FROM visible GROUP BY stage
    ), expiring AS (
      SELECT id, name, owner_id AS "ownerId", to_char(end_date, 'YYYY-MM-DD') AS "contractEndDate",
             end_date - CURRENT_DATE AS "daysRemaining"
      FROM visible WHERE expiring
    )
    SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS "asOf",
           (SELECT to_jsonb(s) - 'overall' - 'ownerId' FROM stats s WHERE overall = 1) AS summary,
           (SELECT jsonb_agg((to_jsonb(s) - 'overall') || jsonb_build_object('ownerName',
              CASE WHEN s."ownerId" IS NULL THEN 'Chưa phân công'
                   ELSE COALESCE(NULLIF(TRIM(CONCAT_WS(' ', wm."nameFirstName", wm."nameLastName")), ''),
                                 wm."userEmail", 'Không có tên') END)
              ORDER BY s."signedRevenueUsd" DESC, s."ownerId")
            FROM stats s
            LEFT JOIN "${schema}"."workspaceMember" wm ON wm.id = s."ownerId" AND wm."deletedAt" IS NULL
            WHERE overall = 0) AS "staffPerformance",
           (SELECT jsonb_agg(p ORDER BY period) FROM periods p) AS periods,
           (SELECT jsonb_agg(p) FROM pipeline p) AS pipeline,
           (SELECT jsonb_agg(e ORDER BY "daysRemaining", id) FROM expiring e) AS "expiringSponsorships"
  `, [sess.memberId || null, !mine, years[0] || null]);

  const year = Number(years[0] || data.asOf.slice(0, 4));
  const pipelineSummary = ENUM_OPTIONS.opportunityStage.map(({ value, label }) => {
    const stage = data.pipeline?.find(row => row.stage === value);
    return { stage: value, label, count: stage?.count ?? 0, totalUsd: stage?.totalUsd ?? 0 };
  });
  return sendJson(res, 200, {
    scope: mine ? 'mine' : 'all',
    asOf: data.asOf,
    year,
    summary: data.summary,
    pipelineSummary,
    signedRevenue: revenueSeries(data.periods || [], year),
    staffPerformance: data.staffPerformance || [],
    expiringSponsorships: data.expiringSponsorships || [],
  });
}

module.exports = { handleReports };
