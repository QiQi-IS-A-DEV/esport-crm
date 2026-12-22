'use strict';

const { ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds } = require('../../utils/scope');

const { writePartnership, fail, optionalId, usdMicros, checkOwner, lockCompany } = require('./partnershipRules');

const VALID_STAGES = new Set(ENUM_OPTIONS.opportunityStage.map((o) => o.value));
const VALID_EVAL_STATUS = new Set(ENUM_OPTIONS.evaluationStatus.map((o) => o.value));

async function handleListOpportunities(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const staff = sess.roleLabel === ROLES.PARTNERSHIP_STAFF;
  const [oppsRes, staffRes] = await Promise.all([
    pool.query(`
      SELECT o.id, o.name, o.stage,
             COALESCE(o."amountAmountMicros", 0)::numeric / 1000000 AS amount_usd,
             o."closeDate"::date::text AS "closeDate", o."contractStartDate"::date::text AS "contractStartDate",
             o."contractEndDate"::date::text AS "contractEndDate", o."contractDuration",
             o."committedBenefits", o."companyId" AS company_id, o."pointOfContactId" AS point_of_contact_id,
             o."ownerId" AS owner_id, o."createdByWorkspaceMemberId" AS created_by_member_id,
             c.name AS company_name,
             TRIM(CONCAT(COALESCE(pe."nameFirstName", ''), ' ', COALESCE(pe."nameLastName", ''))) AS contact_name,
             TRIM(CONCAT(COALESCE(wm."nameFirstName", ''), ' ', COALESCE(wm."nameLastName", ''))) AS owner_name,
             wm."userEmail" AS owner_email,
             rev.team_id, t.name AS team_name,
             COALESCE(rev.evaluation_status, 'PENDING_REVIEW') AS evaluation_status,
             rev.evaluation_score, rev.evaluation_note, rev.evaluated_by, rev.evaluated_at
      FROM "${schema}".opportunity o
      LEFT JOIN "${schema}".company c ON c.id = o."companyId" AND c."deletedAt" IS NULL
      LEFT JOIN "${schema}".person pe ON pe.id = o."pointOfContactId" AND pe."deletedAt" IS NULL
      LEFT JOIN "${schema}"."workspaceMember" wm ON wm.id = o."ownerId" AND wm."deletedAt" IS NULL
      LEFT JOIN public.portal_opportunity_reviews rev ON rev.opportunity_id = o.id
      LEFT JOIN "${schema}"._team t ON t.id = rev.team_id AND t."deletedAt" IS NULL
      WHERE o."deletedAt" IS NULL
        AND ($1::boolean IS FALSE OR COALESCE(o."ownerId", o."createdByWorkspaceMemberId") = $2::uuid)
      ORDER BY o."createdAt" DESC
    `, [staff, sess.memberId]),
    pool.query(`
      SELECT wm.id, TRIM(CONCAT(COALESCE(wm."nameFirstName", ''), ' ', COALESCE(wm."nameLastName", ''))) AS full_name, wm."userEmail" AS email
      FROM "${schema}"."workspaceMember" wm
      JOIN core."userWorkspace" uw ON uw."userId" = wm."userId" AND uw."workspaceId" = $1
      JOIN core."roleTarget" rt ON rt."userWorkspaceId" = uw.id
      JOIN core.role r ON r.id = rt."roleId"
      LEFT JOIN public.portal_user_status st ON st.workspace_member_id = wm.id
      WHERE st.is_active IS DISTINCT FROM FALSE AND wm."deletedAt" IS NULL AND uw."deletedAt" IS NULL
        AND r.label IN ('Partnership Staff', 'Partnership Manager')
      ORDER BY wm."createdAt" ASC
    `, [ws.id]),
  ]);

  const allowedTeams = await getAllowedTeamIds(sess);
  const rows = oppsRes.rows.map((o) => ({
    ...o,
    amount_usd: Number(o.amount_usd || 0),
    canEdit: sess.roleLabel === ROLES.ADMIN || staff,
    canAssignAndEvaluate: sess.roleLabel === ROLES.ADMIN || (
      sess.roleLabel === ROLES.PARTNERSHIP_MANAGER && (!o.team_id || allowedTeams.includes(o.team_id))
    ),
  }));

  const pipelineSummary = ENUM_OPTIONS.opportunityStage.map((st) => {
    const matching = rows.filter((r) => r.stage === st.value);
    return {
      stage: st.value,
      label: st.label,
      count: matching.length,
      totalUsd: matching.reduce((acc, r) => acc + r.amount_usd, 0),
    };
  });

  return sendJson(res, 200, {
    opportunities: rows,
    pipelineSummary,
    staffMembers: staffRes.rows,
    canCreate: sess.roleLabel === ROLES.ADMIN || sess.roleLabel === ROLES.PARTNERSHIP_STAFF,
    canAssignAndEvaluate: sess.roleLabel === ROLES.ADMIN || sess.roleLabel === ROLES.PARTNERSHIP_MANAGER,
    scopedTeamIds: allowedTeams,
  });
}

function dateValue(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value || value.startsWith('0000')) {
    fail(400, 'Ngày không hợp lệ. Vui lòng dùng định dạng YYYY-MM-DD.');
  }
  return value;
}

async function checkTeam(db, schema, sess, teamId) {
  if (!teamId) return;
  if (sess.roleLabel !== ROLES.ADMIN) {
    const scope = await db.query(
      `SELECT 1 FROM public.portal_user_scopes WHERE workspace_member_id = $1 AND team_id = $2 FOR SHARE`,
      [sess.memberId, teamId]
    );
    if (!scope.rows.length) fail(403, 'Đội tuyển nằm ngoài phạm vi phụ trách của bạn.');
  }
  const team = await db.query(`SELECT id FROM "${schema}"._team WHERE id = $1 AND "deletedAt" IS NULL FOR SHARE`, [teamId]);
  if (!team.rows.length) fail(404, 'Không tìm thấy đội tuyển.');
}

// Serialize content changes, assignments, evaluations and deletions on the same
// opportunity. Read the team after acquiring the lock to see the last assignment.
async function lockOpportunity(db, schema, sess, id) {
  const { rows: [row] } = await db.query(
    `SELECT id, name, "ownerId", "createdByWorkspaceMemberId", "companyId", "pointOfContactId"
     FROM "${schema}".opportunity WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE`, [id]
  );
  if (!row) fail(404, 'Không tìm thấy cơ hội.');
  if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF &&
      (!sess.memberId || (row.ownerId ?? row.createdByWorkspaceMemberId) !== sess.memberId)) {
    fail(403, 'Bạn không phụ trách cơ hội này.');
  }
  const review = await db.query(
    `SELECT team_id FROM public.portal_opportunity_reviews WHERE opportunity_id = $1 FOR UPDATE`, [id]
  );
  row.teamId = review.rows[0]?.team_id ?? null;
  if (sess.roleLabel === ROLES.PARTNERSHIP_MANAGER) await checkTeam(db, schema, sess, row.teamId);
  return row;
}

async function setReviewPending(db, id, teamId) {
  await db.query(
    `INSERT INTO public.portal_opportunity_reviews (opportunity_id, team_id) VALUES ($1, $2)
     ON CONFLICT (opportunity_id) DO UPDATE SET team_id = EXCLUDED.team_id,
       evaluation_status = 'PENDING_REVIEW', evaluation_score = NULL, evaluation_note = '',
       evaluated_by = NULL, evaluated_at = NULL, updated_at = now()`,
    [id, teamId]
  );
}

async function saveOpportunity(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (params && !isUuid(params.id)) return sendJson(res, 400, { error: 'ID cơ hội không hợp lệ.' });
  const body = await readJsonBody(req);
  return writePartnership(res, sess, async (db, ws) => {
    const schema = ws.databaseSchema;
    const prev = params ? await lockOpportunity(db, schema, sess, params.id) : null;
    const name = String(body.name || '').trim();
    const stage = String(body.stage || (prev ? '' : 'NEW')).trim();
    if (name.length < 2 || !VALID_STAGES.has(stage)) fail(400, 'Tên cơ hội hoặc giai đoạn không hợp lệ.');
    const amount = usdMicros(body.amountUsd);
    const closeDate = dateValue(body.closeDate);
    const start = dateValue(body.contractStartDate);
    const end = dateValue(body.contractEndDate);
    if (start && end && end < start) fail(400, 'Ngày kết thúc phải từ ngày bắt đầu hợp đồng trở đi.');
    const benefits = String(body.committedBenefits || '').trim() || null;
    let companyId = optionalId(body.companyId, 'companyId');
    const contactId = optionalId(body.pointOfContactId, 'pointOfContactId');
    if (contactId) {
      const { rows: [person] } = await db.query(
        `SELECT "companyId" FROM "${schema}".person WHERE id = $1 AND "deletedAt" IS NULL FOR SHARE`, [contactId]
      );
      if (!person) fail(404, 'Không tìm thấy người liên hệ.');
      if (!person.companyId || (companyId && person.companyId !== companyId)) {
        fail(400, 'Người đại diện phải thuộc công ty đã chọn.');
      }
      companyId = person.companyId;
    }
    if (stage === 'PROPOSAL' && (!companyId || BigInt(amount) <= 0n || !start || !end)) {
      fail(400, 'Ký kết cần có công ty, giá trị dương, ngày bắt đầu và ngày kết thúc hợp đồng.');
    }
    if (companyId) {
      // An assigned opportunity can keep its existing references after handover.
      const unchanged = companyId === prev?.companyId && (!contactId || contactId === prev.pointOfContactId);
      await lockCompany(db, schema, sess, companyId, { existingLink: unchanged });
    }
    const values = [name, stage, amount, closeDate, start, end, benefits, companyId, contactId, sess.fullName, sess.memberId || null];
    let opportunity;
    if (prev) {
      if ((body.teamId !== undefined && optionalId(body.teamId, 'teamId') !== prev.teamId) ||
          (body.ownerId !== undefined && optionalId(body.ownerId, 'ownerId') !== prev.ownerId)) {
        fail(403, 'Hãy dùng chức năng phân công để thay đổi người phụ trách hoặc đội tuyển.');
      }
      const upd = await db.query(
        `UPDATE "${schema}".opportunity SET name = $1, stage = $2, "amountAmountMicros" = $3,
           "amountCurrencyCode" = 'USD', "closeDate" = $4, "contractStartDate" = $5,
           "contractEndDate" = $6, "committedBenefits" = $7, "companyId" = $8, "pointOfContactId" = $9,
           "updatedAt" = now(), "updatedByName" = $10, "updatedByWorkspaceMemberId" = $11
         WHERE id = $12 RETURNING id, stage, "contractDuration"`,
        [...values, params.id]
      );
      opportunity = upd.rows[0];
      await setReviewPending(db, opportunity.id, prev.teamId);
    } else {
      const teamId = optionalId(body.teamId, 'teamId');
      await checkTeam(db, schema, sess, teamId);
      const ownerId = sess.roleLabel === ROLES.PARTNERSHIP_STAFF ? sess.memberId : optionalId(body.ownerId, 'ownerId');
      if (sess.roleLabel === ROLES.ADMIN) await checkOwner(db, ws, ownerId);
      const ins = await db.query(
        `INSERT INTO "${schema}".opportunity (
           name, stage, "amountAmountMicros", "amountCurrencyCode", "closeDate",
           "contractStartDate", "contractEndDate", "committedBenefits", "companyId", "pointOfContactId",
           "createdBySource", "createdByName", "createdByWorkspaceMemberId",
           "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId", "ownerId"
         ) VALUES ($1, $2, $3, 'USD', $4, $5, $6, $7, $8, $9, 'MANUAL', $10, $11, 'MANUAL', $10, $11, $12)
         RETURNING id, name, stage, "contractDuration"`,
        [...values, ownerId]
      );
      opportunity = ins.rows[0];
      if (teamId) await setReviewPending(db, opportunity.id, teamId);
    }
    return {
      status: prev ? 200 : 201,
      payload: { opportunity, message: `Đã ${prev ? 'cập nhật' : 'tạo'} cơ hội "${name}".` },
      audit: {
        action: prev ? 'UPDATE_OPPORTUNITY' : 'CREATE_OPPORTUNITY', targetType: 'OPPORTUNITY',
        targetId: opportunity.id, details: { name, stage, amountUsd: Number(body.amountUsd || 0) },
      },
    };
  });
}

function handleCreateOpportunity(req, res) {
  return saveOpportunity(req, res, null);
}

function handleUpdateOpportunity(req, res, params) {
  return saveOpportunity(req, res, params);
}

async function handleDeleteOpportunity(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID cơ hội không hợp lệ.' });
  return writePartnership(res, sess, async (db, ws) => {
    const row = await lockOpportunity(db, ws.databaseSchema, sess, params.id);
    await db.query(`UPDATE "${ws.databaseSchema}".opportunity SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [params.id]);
    await db.query('DELETE FROM public.portal_opportunity_reviews WHERE opportunity_id = $1', [params.id]);
    return {
      payload: { message: `Đã xóa cơ hội "${row.name}".` },
      audit: { action: 'DELETE_OPPORTUNITY', targetType: 'OPPORTUNITY', targetId: params.id, details: { name: row.name } },
    };
  });
}

async function handleAssignOpportunity(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID cơ hội không hợp lệ.' });
  const body = await readJsonBody(req);
  return writePartnership(res, sess, async (db, ws) => {
    const row = await lockOpportunity(db, ws.databaseSchema, sess, params.id);
    const ownerId = body.ownerId === undefined ? row.ownerId : optionalId(body.ownerId, 'ownerId');
    const teamId = body.teamId === undefined ? row.teamId : optionalId(body.teamId, 'teamId');
    if (teamId !== row.teamId) await checkTeam(db, ws.databaseSchema, sess, teamId);
    if (ownerId !== row.ownerId) {
      await checkOwner(db, ws, ownerId);
      await db.query(
        `UPDATE "${ws.databaseSchema}".opportunity SET "ownerId" = $1, "updatedAt" = now() WHERE id = $2`,
        [ownerId, params.id]
      );
    }
    if (teamId !== row.teamId || ownerId !== row.ownerId) await setReviewPending(db, params.id, teamId);
    return {
      payload: { message: `Đã phân công phụ trách cho "${row.name}".` },
      audit: { action: 'ASSIGN_OPPORTUNITY_OWNER', targetType: 'OPPORTUNITY', targetId: params.id, details: { ownerId, teamId } },
    };
  });
}

async function handleEvaluateOpportunity(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID cơ hội không hợp lệ.' });
  const body = await readJsonBody(req);
  const evaluationStatus = String(body.evaluationStatus || '').trim();
  if (!VALID_EVAL_STATUS.has(evaluationStatus)) return sendJson(res, 400, { error: 'Trạng thái đánh giá không hợp lệ.' });
  const pending = evaluationStatus === 'PENDING_REVIEW';
  const score = body.evaluationScore;
  const missingScore = score == null || score === '';
  if (missingScore ? !pending : !['number', 'string'].includes(typeof score) || !/^[1-5]$/.test(String(score))) {
    return sendJson(res, 400, { error: 'Điểm đánh giá phải là số nguyên từ 1 đến 5.' });
  }
  const evaluationScore = pending ? null : Number(score);
  const evaluationNote = String(body.evaluationNote || '').trim().slice(0, 500);
  return writePartnership(res, sess, async (db, ws) => {
    const row = await lockOpportunity(db, ws.databaseSchema, sess, params.id);
    if (pending) {
      await setReviewPending(db, params.id, row.teamId);
    } else {
      await db.query(
        `INSERT INTO public.portal_opportunity_reviews (opportunity_id, evaluation_status, evaluation_score,
           evaluation_note, evaluated_by, evaluated_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, now(), now())
         ON CONFLICT (opportunity_id) DO UPDATE SET
           evaluation_status = EXCLUDED.evaluation_status, evaluation_score = EXCLUDED.evaluation_score,
           evaluation_note = EXCLUDED.evaluation_note, evaluated_by = EXCLUDED.evaluated_by,
           evaluated_at = now(), updated_at = now()`,
        [params.id, evaluationStatus, evaluationScore, evaluationNote, sess.email]
      );
    }
    return {
      payload: { message: 'Đã lưu đánh giá kết quả cơ hội hợp tác.' },
      audit: { action: 'EVALUATE_OPPORTUNITY', targetType: 'OPPORTUNITY', targetId: params.id, details: { evaluationStatus, evaluationScore } },
    };
  });
}

module.exports = {
  handleListOpportunities,
  handleCreateOpportunity,
  handleUpdateOpportunity,
  handleDeleteOpportunity,
  handleAssignOpportunity,
  handleEvaluateOpportunity,
};
