'use strict';

const { ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth, logAudit } = require('../../utils/scope');

const VALID_PARTNER_TYPES = new Set(ENUM_OPTIONS.partnerType.map((o) => o.value));

async function handleListCompaniesAndPeople(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const [companiesRes, peopleRes] = await Promise.all([
    pool.query(`
      SELECT c.id, c.name, c."partnerType", c."domainNamePrimaryLinkUrl" AS domain_url,
             c."addressAddressCity" AS city,
             COALESCE(c."annualRevenueAmountMicros", 0)::bigint / 1000000 AS annual_revenue_usd,
             c."accountOwnerId" AS owner_id,
             TRIM(CONCAT(COALESCE(wm."nameFirstName", ''), ' ', COALESCE(wm."nameLastName", ''))) AS owner_name,
             wm."userEmail" AS owner_email,
             (SELECT COUNT(*)::int FROM "${schema}".person pe WHERE pe."companyId" = c.id AND pe."deletedAt" IS NULL) AS contact_count,
             (SELECT COUNT(*)::int FROM "${schema}".opportunity op WHERE op."companyId" = c.id AND op."deletedAt" IS NULL) AS opp_count
      FROM "${schema}".company c
      LEFT JOIN "${schema}"."workspaceMember" wm ON wm.id = c."accountOwnerId" AND wm."deletedAt" IS NULL
      WHERE c."deletedAt" IS NULL
      ORDER BY c.name ASC
    `),
    pool.query(`
      SELECT pe.id, pe."nameFirstName" AS first_name, pe."nameLastName" AS last_name,
             pe."emailsPrimaryEmail" AS email, pe."phonesPrimaryPhoneNumber" AS phone,
             pe."jobTitle" AS job_title, pe."companyId" AS company_id,
             c.name AS company_name
      FROM "${schema}".person pe
      LEFT JOIN "${schema}".company c ON c.id = pe."companyId" AND c."deletedAt" IS NULL
      WHERE pe."deletedAt" IS NULL
      ORDER BY pe."createdAt" DESC
    `),
  ]);

  return sendJson(res, 200, {
    companies: companiesRes.rows,
    people: peopleRes.rows,
    canEdit: sess.roleLabel === ROLES.ADMIN || sess.roleLabel === ROLES.PARTNERSHIP_STAFF,
    canAssignOwner: sess.roleLabel === ROLES.ADMIN || sess.roleLabel === ROLES.PARTNERSHIP_MANAGER,
  });
}

async function handleCreateCompany(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const partnerType = String(body.partnerType || 'NHA_TAI_TRO_CHINH').trim();
  const domainUrl = String(body.domainUrl || '').trim();
  const city = String(body.city || '').trim();
  const annualUsd = Number(body.annualRevenueUsd || 0);

  if (name.length < 2) return sendJson(res, 400, { error: 'Tên đối tác/nhà tài trợ tối thiểu 2 ký tự.' });
  if (!VALID_PARTNER_TYPES.has(partnerType)) return sendJson(res, 400, { error: 'Loại đối tác không hợp lệ.' });
  if (annualUsd < 0 || Number.isNaN(annualUsd)) return sendJson(res, 400, { error: 'Doanh thu năm không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const ownerId = sess.roleLabel === ROLES.PARTNERSHIP_STAFF ? sess.memberId : (isUuid(body.ownerId) ? body.ownerId : null);

  try {
    const ins = await pool.query(
      `INSERT INTO "${ws.databaseSchema}".company (
         name, "partnerType", "domainNamePrimaryLinkUrl", "addressAddressCity",
         "annualRevenueAmountMicros", "annualRevenueCurrencyCode", "accountOwnerId",
         "createdBySource", "createdByName", "createdByWorkspaceMemberId",
         "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId"
       ) VALUES ($1, $2, $3, $4, $5, 'USD', $6, 'MANUAL', $7, $8, 'MANUAL', $7, $8)
       RETURNING id, name`,
      [name, partnerType, domainUrl || null, city || null, Math.round(annualUsd * 1000000), ownerId, sess.fullName, sess.memberId || null]
    );
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'CREATE_COMPANY', targetType: 'COMPANY', targetId: ins.rows[0].id, details: { name, partnerType } });
    return sendJson(res, 201, { company: ins.rows[0], message: `Đã thêm đối tác "${name}".` });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể thêm đối tác: ${err.message}` });
  }
}

async function handleUpdateCompany(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID đối tác không hợp lệ.' });

  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const partnerType = String(body.partnerType || '').trim();
  const domainUrl = String(body.domainUrl || '').trim();
  const city = String(body.city || '').trim();
  const annualUsd = Number(body.annualRevenueUsd || 0);

  if (name.length < 2) return sendJson(res, 400, { error: 'Tên đối tác tối thiểu 2 ký tự.' });
  if (!VALID_PARTNER_TYPES.has(partnerType)) return sendJson(res, 400, { error: 'Loại đối tác không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const cur = await pool.query(`SELECT id, "accountOwnerId" FROM "${schema}".company WHERE id = $1 AND "deletedAt" IS NULL`, [params.id]);
  if (cur.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy đối tác.' });

  if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF && cur.rows[0].accountOwnerId && cur.rows[0].accountOwnerId !== sess.memberId) {
    return sendJson(res, 403, { error: 'Đối tác này do nhân viên khác phụ trách.' });
  }

  await pool.query(
    `UPDATE "${schema}".company
     SET name = $1, "partnerType" = $2, "domainNamePrimaryLinkUrl" = $3, "addressAddressCity" = $4,
         "annualRevenueAmountMicros" = $5, "updatedAt" = now(), "updatedByName" = $6, "updatedByWorkspaceMemberId" = $7
     WHERE id = $8`,
    [name, partnerType, domainUrl || null, city || null, Math.round(annualUsd * 1000000), sess.fullName, sess.memberId || null, params.id]
  );
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'UPDATE_COMPANY', targetType: 'COMPANY', targetId: params.id, details: { name } });
  return sendJson(res, 200, { message: `Đã cập nhật đối tác "${name}".` });
}

async function handleAssignCompanyOwner(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID đối tác không hợp lệ.' });

  const body = await readJsonBody(req);
  const ownerId = body.ownerId ? String(body.ownerId).trim() : null;
  if (ownerId && !isUuid(ownerId)) return sendJson(res, 400, { error: 'ownerId không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  if (ownerId) {
    const chk = await pool.query(
      `SELECT wm.id FROM "${ws.databaseSchema}"."workspaceMember" wm
       JOIN core."userWorkspace" uw ON uw."userId" = wm."userId"
       JOIN core."roleTarget" rt ON rt."userWorkspaceId" = uw.id
       JOIN core.role r ON r.id = rt."roleId"
       WHERE wm.id = $1 AND wm."deletedAt" IS NULL AND uw."deletedAt" IS NULL
         AND r.label IN ('Partnership Staff', 'Partnership Manager', 'Admin')
       LIMIT 1`,
      [ownerId]
    );
    if (chk.rows.length === 0) {
      return sendJson(res, 400, { error: 'Người được phân công phải thuộc bộ phận Đối tác (Partnership) hoặc Admin.' });
    }
  }

  const upd = await pool.query(
    `UPDATE "${ws.databaseSchema}".company SET "accountOwnerId" = $1, "updatedAt" = now() WHERE id = $2 AND "deletedAt" IS NULL RETURNING id, name`,
    [ownerId, params.id]
  );
  if (upd.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy đối tác.' });

  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'ASSIGN_COMPANY_OWNER', targetType: 'COMPANY', targetId: params.id, details: { ownerId } });
  return sendJson(res, 200, { message: `Đã phân công nhân viên phụ trách đối tác "${upd.rows[0].name}".` });
}

async function handleCreatePerson(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;

  const body = await readJsonBody(req);
  const firstName = String(body.firstName || '').trim();
  const lastName = String(body.lastName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const jobTitle = String(body.jobTitle || '').trim();
  const companyId = String(body.companyId || '').trim();

  if (!firstName) return sendJson(res, 400, { error: 'Vui lòng nhập tên người đại diện.' });
  if (!isUuid(companyId)) return sendJson(res, 400, { error: 'Vui lòng chọn doanh nghiệp/nhà tài trợ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const compRes = await pool.query(`SELECT id, "accountOwnerId" FROM "${schema}".company WHERE id = $1 AND "deletedAt" IS NULL`, [companyId]);
  if (compRes.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy doanh nghiệp/nhà tài trợ đã chọn.' });
  if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF && compRes.rows[0].accountOwnerId && compRes.rows[0].accountOwnerId !== sess.memberId) {
    return sendJson(res, 403, { error: 'Doanh nghiệp này do nhân viên khác phụ trách.' });
  }

  try {
    const ins = await pool.query(
      `INSERT INTO "${schema}".person (
         "nameFirstName", "nameLastName", "emailsPrimaryEmail", "phonesPrimaryPhoneNumber",
         "jobTitle", "companyId", "createdBySource", "createdByName", "createdByWorkspaceMemberId",
         "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId"
       ) VALUES ($1, $2, $3, $4, $5, $6, 'MANUAL', $7, $8, 'MANUAL', $7, $8)
       RETURNING id`,
      [firstName, lastName || null, email || null, phone || null, jobTitle || null, companyId, sess.fullName, sess.memberId || null]
    );
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'CREATE_PERSON', targetType: 'PERSON', targetId: ins.rows[0].id, details: { firstName, lastName, companyId } });
    return sendJson(res, 201, { id: ins.rows[0].id, message: `Đã thêm người liên hệ "${firstName} ${lastName}".`.trim() });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể thêm người liên hệ: ${err.message}` });
  }
}

async function handleUpdatePerson(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID người liên hệ không hợp lệ.' });

  const body = await readJsonBody(req);
  const firstName = String(body.firstName || '').trim();
  const lastName = String(body.lastName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const jobTitle = String(body.jobTitle || '').trim();
  const companyId = String(body.companyId || '').trim();

  if (!firstName || !isUuid(companyId)) return sendJson(res, 400, { error: 'Tên và Doanh nghiệp không được để trống.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const compRes = await pool.query(`SELECT id, "accountOwnerId" FROM "${schema}".company WHERE id = $1 AND "deletedAt" IS NULL`, [companyId]);
  if (compRes.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy doanh nghiệp.' });
  if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF && compRes.rows[0].accountOwnerId && compRes.rows[0].accountOwnerId !== sess.memberId) {
    return sendJson(res, 403, { error: 'Doanh nghiệp này do nhân viên khác phụ trách.' });
  }

  try {
    const upd = await pool.query(
      `UPDATE "${schema}".person
       SET "nameFirstName" = $1, "nameLastName" = $2, "emailsPrimaryEmail" = $3,
           "phonesPrimaryPhoneNumber" = $4, "jobTitle" = $5, "companyId" = $6, "updatedAt" = now()
       WHERE id = $7 AND "deletedAt" IS NULL RETURNING id`,
      [firstName, lastName || null, email || null, phone || null, jobTitle || null, companyId, params.id]
    );
    if (upd.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy người liên hệ.' });
    await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'UPDATE_PERSON', targetType: 'PERSON', targetId: params.id, details: { firstName, lastName, companyId } });
    return sendJson(res, 200, { message: 'Đã cập nhật thông tin người đại diện.' });
  } catch (err) {
    return sendJson(res, 400, { error: `Không thể cập nhật: ${err.message}` });
  }
}

async function handleDeleteCompany(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID đối tác không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const cur = await pool.query(`SELECT id, name, "accountOwnerId" FROM "${schema}".company WHERE id = $1 AND "deletedAt" IS NULL`, [params.id]);
  if (cur.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy đối tác.' });
  if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF && cur.rows[0].accountOwnerId && cur.rows[0].accountOwnerId !== sess.memberId) {
    return sendJson(res, 403, { error: 'Đối tác này do nhân viên khác phụ trách.' });
  }

  const refs = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM "${schema}".opportunity WHERE "companyId" = $1 AND "deletedAt" IS NULL) AS opps,
       (SELECT COUNT(*)::int FROM "${schema}".person WHERE "companyId" = $1 AND "deletedAt" IS NULL) AS people`,
    [params.id]
  );
  if (refs.rows[0].opps > 0 || refs.rows[0].people > 0) {
    return sendJson(res, 409, { error: 'Không thể xóa doanh nghiệp đang có người đại diện hoặc cơ hội hợp tác liên kết.' });
  }

  await pool.query(`UPDATE "${schema}".company SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [params.id]);
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'DELETE_COMPANY', targetType: 'COMPANY', targetId: params.id, details: { name: cur.rows[0].name } });
  return sendJson(res, 200, { message: `Đã xóa đối tác "${cur.rows[0].name}".` });
}

async function handleDeletePerson(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID người liên hệ không hợp lệ.' });

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;
  const cur = await pool.query(
    `SELECT p.id, p."nameFirstName", c."accountOwnerId"
     FROM "${schema}".person p
     LEFT JOIN "${schema}".company c ON c.id = p."companyId" AND c."deletedAt" IS NULL
     WHERE p.id = $1 AND p."deletedAt" IS NULL`,
    [params.id]
  );
  if (cur.rows.length === 0) return sendJson(res, 404, { error: 'Không tìm thấy người liên hệ.' });
  if (sess.roleLabel === ROLES.PARTNERSHIP_STAFF && cur.rows[0].accountOwnerId && cur.rows[0].accountOwnerId !== sess.memberId) {
    return sendJson(res, 403, { error: 'Người liên hệ thuộc đối tác do nhân viên khác phụ trách.' });
  }

  const oppRef = await pool.query(`SELECT COUNT(*)::int AS cnt FROM "${schema}".opportunity WHERE "pointOfContactId" = $1 AND "deletedAt" IS NULL`, [params.id]);
  if (oppRef.rows[0].cnt > 0) {
    return sendJson(res, 409, { error: 'Không thể xóa người đang làm đầu mối liên hệ cho cơ hội hợp tác.' });
  }

  await pool.query(`UPDATE "${schema}".person SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [params.id]);
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, action: 'DELETE_PERSON', targetType: 'PERSON', targetId: params.id });
  return sendJson(res, 200, { message: 'Đã xóa người đại diện liên hệ.' });
}

module.exports = {
  handleListCompaniesAndPeople,
  handleCreateCompany,
  handleUpdateCompany,
  handleDeleteCompany,
  handleAssignCompanyOwner,
  handleCreatePerson,
  handleUpdatePerson,
  handleDeletePerson,
};
