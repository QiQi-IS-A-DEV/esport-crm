'use strict';

const { ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, getAllowedTeamIds, isTeamAllowed, logAudit } = require('../../utils/scope');

const VALID_STAGES = new Set(ENUM_OPTIONS.opportunityStage.map((o) => o.value));
const VALID_EVAL_STATUS = new Set(ENUM_OPTIONS.evaluationStatus.map((o) => o.value));

async function handleListOpportunities(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const [oppsRes, staffRes] = await Promise.all([
    pool.query(`
      SELECT o.id, o.name, o.stage,
             COALESCE(o."amountAmountMicros", 0)::bigint / 1000000 AS amount_usd,
             o."closeDate", o."contractStartDate", o."contractEndDate", o."contractDuration",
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
      ORDER BY o."createdAt" DESC
    `),
    pool.query(`
      SELECT wm.id, TRIM(CONCAT(COALESCE(wm."nameFirstName", ''), ' ', COALESCE(wm."nameLastName", ''))) AS full_name, wm."userEmail" AS email
      FROM "${schema}"."workspaceMember" wm
      JOIN core."userWorkspace" uw ON uw."userId" = wm."userId"
      JOIN core."roleTarget" rt ON rt."userWorkspaceId" = uw.id
      JOIN core.role r ON r.id = rt."roleId"
      WHERE wm."deletedAt" IS NULL AND uw."deletedAt" IS NULL
        AND r.label IN ('Partnership Staff', 'Partnership Manager')
      ORDER BY wm."createdAt" ASC
    `),
  ]);

  const allowedTeams = await getAllowedTeamIds(sess);
  const visibleRows = oppsRes.rows.filter((o) => {
    if (sess.roleLabel !== ROLES.PARTNERSHIP_MANAGER || allowedTeams === null) return true;
    return !o.team_id || allowedTeams.includes(o.team_id);
  });

  const rows = visibleRows.map((o) => {
    const canEdit = sess.roleLabel === ROLES.ADMIN || (
      sess.roleLabel === ROLES.PARTNERSHIP_STAFF && sess.memberId && (
        o.owner_id ? o.owner_id === sess.memberId : (!o.created_by_member_id || o.created_by_member_id === sess.memberId)
      )
    );
    return { ...o, amount_usd: Number(o.amount_usd || 0), canEdit };
  });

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

async function handleCreateOpportunity(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const stage = String(body.stage || 'NEW').trim();
  const amountUsd = Number(body.amountUsd || 0);
  const companyId = body.companyId ? String(body.companyId).trim() : null;
  const pointOfContactId = body.pointOfContactId ? String(body.pointOfContactId).trim() : null;
  const closeDate = body.closeDate ? String(body.closeDate).trim() : null;
  const contractStartDate = body.contractStartDate ? String(body.contractStartDate).trim() : null;
  const contractEndDate = body.contractEndDate ? String(body.contractEndDate).trim() : null;
  const committedBenefits = String(body.committedBenefits || '').trim();
  const teamId = body.teamId ? String(body.teamId).trim() : null;

  if (name.length < 2) return sendJson(res, 400, { error: 'Tên cơ hội hợp tác tối thiểu 2 ký tự.' });
  if (!VALID_STAGES.has(stage)) return sendJson(res, 400, { error: 'Giai đoạn Pipeline không hợp lệ.' });
  if (companyId && !isUuid(companyId)) return sendJson(res, 400, { error: 'companyId không hợp lệ.' });
  if (pointOfContactId && !isUuid(pointOfContactId)) return sendJson(res, 400, { error: 'pointOfContactId không hợp lệ.' });
  if (teamId && !isUuid(teamId)) return sendJson(res, 400, { error: 'teamId không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const ownerId = sess.roleLabel === ROLES.PARTNERSHIP_STAFF ? sess.memberId : (isUuid(body.ownerId) ? body.ownerId : null);

  try {
    const ins = await pool.query(
      `INSERT INTO "${ws.databaseSchema}".opportunity (
         name, stage, "amountAmountMicros", "amountCurrencyCode", "closeDate",
         "contractStartDate", "contractEndDate", "committedBenefits",
         "companyId", "pointOfContactId", "ownerId",
         "createdBySource", "createdByName", "createdByWorkspaceMemberId",
         "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId"
       ) VALUES ($1, $2, $3, 'USD', $4, $5, $6, $7, $8, $9, $10, 'MANUAL', $11, $12, 'MANUAL', $11, $12)
       RETURNING id, name, stage, "contractDuration"`,
      [
        name, stage, Math.round(amountUsd * 1000000), closeDate,
        contractStartDate, contractEndDate, committedBenefits || null,
        companyId, pointOfContactId, ownerId,
        sess.fullName, sess.memberId || null,
      ]
    );
    const created = ins.rows[0];
    if (teamId) {
      await pool.query(
        `INSERT INTO public.portal_opportunity_reviews (opportunity_id, team_id) VALUES ($1, $2)
         ON CONFLICT (opportunity_id) DO UPDATE SET team_id = EXCLUDED.team_id, updated_at = now()`,
        [created.id, teamId]
      );
    }
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'CREATE_OPPORTUNITY', targetType: 'OPPORTUNITY', targetId: created.id, details: { name, stage, amountUsd } });
    return sendJson(res, 201, { opportunity: created, message: `Đã tạo cơ hội "${name}".` });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể tạo cơ hội: ${err.message}` });
  }
}

async function handleUpdateOpportunity(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID cơ hội không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const cur = await pool.query(
    `SELECT id, "ownerId", "createdByWorkspaceMemberId" FROM "${schema}".opportunity WHERE id = $1 AND "deletedAt" IS NULL`,
    [params.id]
  );
  if (cur.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy cơ hội.' });

  const row = cur.rows[0];
  const isOwner = sess.memberId && (
    row.ownerId ? row.ownerId === sess.memberId : (!row.createdByWorkspaceMemberId || row.createdByWorkspaceMemberId === sess.memberId)
  );
  if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF && !isOwner) {
    return sendJson(res, 403, { error: 'Cơ hội này đang được phân công cho nhân viên khác phụ trách.' });
  }

  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const stage = String(body.stage || '').trim();
  const amountUsd = Number(body.amountUsd || 0);
  const companyId = body.companyId ? String(body.companyId).trim() : null;
  const pointOfContactId = body.pointOfContactId ? String(body.pointOfContactId).trim() : null;
  const closeDate = body.closeDate ? String(body.closeDate).trim() : null;
  const contractStartDate = body.contractStartDate ? String(body.contractStartDate).trim() : null;
  const contractEndDate = body.contractEndDate ? String(body.contractEndDate).trim() : null;
  const committedBenefits = String(body.committedBenefits || '').trim();

  if (name.length < 2 || !VALID_STAGES.has(stage)) {
    return sendJson(res, 400, { error: 'Tên cơ hội hoặc giai đoạn không hợp lệ.' });
  }

  try {
    const upd = await pool.query(
      `UPDATE "${schema}".opportunity
       SET name = $1, stage = $2, "amountAmountMicros" = $3, "closeDate" = $4,
           "contractStartDate" = $5, "contractEndDate" = $6, "committedBenefits" = $7,
           "companyId" = $8, "pointOfContactId" = $9,
           "updatedAt" = now(), "updatedByName" = $10, "updatedByWorkspaceMemberId" = $11
       WHERE id = $12 AND "deletedAt" IS NULL
       RETURNING id, stage, "contractDuration"`,
      [
        name, stage, Math.round(amountUsd * 1000000), closeDate,
        contractStartDate, contractEndDate, committedBenefits || null,
        companyId, pointOfContactId, sess.fullName, sess.memberId || null, params.id,
      ]
    );
    await pool.query(
      `UPDATE public.portal_opportunity_reviews
       SET evaluation_status = 'PENDING_REVIEW', updated_at = now()
       WHERE opportunity_id = $1 AND evaluation_status <> 'PENDING_REVIEW'`,
      [params.id]
    );
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'UPDATE_OPPORTUNITY', targetType: 'OPPORTUNITY', targetId: params.id, details: { name, stage, amountUsd } });
    return sendJson(res, 200, { opportunity: upd.rows[0], message: `Đã cập nhật cơ hội "${name}".` });
  } catch (err) {
    return sendJson(res, 400, { error: `Ràng buộc dữ liệu: ${err.message}` });
  }
}

async function handleDeleteOpportunity(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID cơ hội không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const cur = await pool.query(
    `SELECT id, name, "ownerId", "createdByWorkspaceMemberId" FROM "${schema}".opportunity WHERE id = $1 AND "deletedAt" IS NULL`,
    [params.id]
  );
  if (cur.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy cơ hội.' });

  const row = cur.rows[0];
  const isOwner = sess.memberId && (
    row.ownerId ? row.ownerId === sess.memberId : (!row.createdByWorkspaceMemberId || row.createdByWorkspaceMemberId === sess.memberId)
  );
  if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF && !isOwner) {
    return sendJson(res, 403, { error: 'Không có quyền xóa cơ hội thuộc nhân viên khác.' });
  }

  await pool.query(`UPDATE "${schema}".opportunity SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [params.id]);
  await pool.query(`DELETE FROM public.portal_opportunity_reviews WHERE opportunity_id = $1`, [params.id]);
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'DELETE_OPPORTUNITY', targetType: 'OPPORTUNITY', targetId: params.id, details: { name: row.name } });
  return sendJson(res, 200, { message: `Đã xóa cơ hội "${row.name}".` });
}

async function handleAssignOpportunity(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID cơ hội không hợp lệ.' });

  const body = await readJsonBody(req);
  const ownerId = body.ownerId ? String(body.ownerId).trim() : null;
  const teamId = body.teamId ? String(body.teamId).trim() : null;
  if (ownerId && !isUuid(ownerId)) return sendJson(res, 400, { error: 'ownerId không hợp lệ.' });
  if (teamId && (!isUuid(teamId) || !(await isTeamAllowed(sess, teamId)))) {
    return sendJson(res, 403, { error: 'Chỉ được gắn đội tuyển nằm trong phạm vi phụ trách.' });
  }

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  if (ownerId) {
    const chk = await pool.query(
      `SELECT wm.id FROM "${schema}"."workspaceMember" wm
       JOIN core."userWorkspace" uw ON uw."userId" = wm."userId"
       JOIN core."roleTarget" rt ON rt."userWorkspaceId" = uw.id
       JOIN core.role r ON r.id = rt."roleId"
       WHERE wm.id = $1 AND wm."deletedAt" IS NULL AND uw."deletedAt" IS NULL
         AND r.label IN ('Partnership Staff', 'Partnership Manager', 'Admin')
       LIMIT 1`,
      [ownerId]
    );
    if (chk.rows.length === 0) {
      return sendJson(res, 400, { error: 'Nhân viên phụ trách phải thuộc bộ phận Partnership hoặc Admin.' });
    }
  }
  if (teamId) {
    const tChk = await pool.query(`SELECT id FROM "${schema}"._team WHERE id = $1 AND "deletedAt" IS NULL`, [teamId]);
    if (tChk.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy đội tuyển.' });
  }

  const revChk = await pool.query(`SELECT team_id FROM public.portal_opportunity_reviews WHERE opportunity_id = $1`, [params.id]);
  if (revChk.rows[0]?.team_id && !(await isTeamAllowed(sess, revChk.rows[0].team_id))) {
    return sendJson(res, 403, { error: 'Cơ hội này gắn với đội tuyển ngoài phạm vi phụ trách của bạn.' });
  }

  const upd = await pool.query(
    `UPDATE "${schema}".opportunity SET "ownerId" = $1, "updatedAt" = now() WHERE id = $2 AND "deletedAt" IS NULL RETURNING id, name`,
    [ownerId, params.id]
  );
  if (upd.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy cơ hội.' });

  if (body.teamId !== undefined) {
    await pool.query(
      `INSERT INTO public.portal_opportunity_reviews (opportunity_id, team_id) VALUES ($1, $2)
       ON CONFLICT (opportunity_id) DO UPDATE SET team_id = EXCLUDED.team_id, updated_at = now()`,
      [params.id, teamId]
    );
  }

  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'ASSIGN_OPPORTUNITY_OWNER', targetType: 'OPPORTUNITY', targetId: params.id, details: { ownerId, teamId } });
  return sendJson(res, 200, { message: `Đã phân công phụ trách cho "${upd.rows[0].name}".` });
}

async function handleEvaluateOpportunity(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID cơ hội không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const oppChk = await pool.query(
    `SELECT o.id, rev.team_id
     FROM "${ws.databaseSchema}".opportunity o
     LEFT JOIN public.portal_opportunity_reviews rev ON rev.opportunity_id = o.id
     WHERE o.id = $1 AND o."deletedAt" IS NULL`,
    [params.id]
  );
  if (oppChk.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy cơ hội hợp tác.' });
  if (oppChk.rows[0].team_id && !(await isTeamAllowed(sess, oppChk.rows[0].team_id))) {
    return sendJson(res, 403, { error: 'Cơ hội này gắn với đội tuyển ngoài phạm vi phụ trách của bạn.' });
  }

  const body = await readJsonBody(req);
  const evaluationStatus = String(body.evaluationStatus || '').trim();
  const evaluationScore = body.evaluationScore === '' || body.evaluationScore == null ? null : Number(body.evaluationScore);
  const evaluationNote = String(body.evaluationNote || '').trim().slice(0, 500);

  if (!VALID_EVAL_STATUS.has(evaluationStatus)) return sendJson(res, 400, { error: 'Trạng thái đánh giá không hợp lệ.' });
  if (evaluationScore !== null && (Number.isNaN(evaluationScore) || evaluationScore < 1 || evaluationScore > 5)) {
    return sendJson(res, 400, { error: 'Điểm đánh giá phải từ 1 đến 5.' });
  }

  await pool.query(
    `INSERT INTO public.portal_opportunity_reviews (opportunity_id, evaluation_status, evaluation_score, evaluation_note, evaluated_by, evaluated_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, now(), now())
     ON CONFLICT (opportunity_id) DO UPDATE SET
       evaluation_status = EXCLUDED.evaluation_status,
       evaluation_score = EXCLUDED.evaluation_score,
       evaluation_note = EXCLUDED.evaluation_note,
       evaluated_by = EXCLUDED.evaluated_by,
       evaluated_at = now(),
       updated_at = now()`,
    [params.id, evaluationStatus, evaluationScore, evaluationNote, sess.email]
  );

  await logAudit({
    actorEmail: sess.email,
    actorRole: sess.roleLabel,
    action: 'EVALUATE_OPPORTUNITY',
    targetType: 'OPPORTUNITY',
    targetId: params.id,
    details: { evaluationStatus, evaluationScore },
  });

  return sendJson(res, 200, { message: 'Đã lưu đánh giá kết quả cơ hội hợp tác!' });
}

module.exports = {
  handleListOpportunities,
  handleCreateOpportunity,
  handleUpdateOpportunity,
  handleDeleteOpportunity,
  handleAssignOpportunity,
  handleEvaluateOpportunity,
};
