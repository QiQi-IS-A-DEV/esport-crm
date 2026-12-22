'use strict';

const { ROLES, ENUM_OPTIONS } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, readJsonBody, isUuid } = require('../../utils/http');
const { requireAuth } = require('../../utils/scope');

const { writePartnership, fail, optionalId, usdMicros, checkOwner, lockCompany } = require('./partnershipRules');

const VALID_PARTNER_TYPES = new Set(ENUM_OPTIONS.partnerType.map((o) => o.value));

async function handleListCompaniesAndPeople(req, res) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;

  const ws = await getWorkspaceMeta();
  const schema = ws.databaseSchema;

  const staff = sess.roleLabel === ROLES.PARTNERSHIP_STAFF;
  const [companiesRes, peopleRes] = await Promise.all([
    pool.query(`
      SELECT c.id, c.name, c."partnerType", c."domainNamePrimaryLinkUrl" AS domain_url,
             c."addressAddressCity" AS city,
             COALESCE(c."annualRevenueAmountMicros", 0)::numeric / 1000000 AS annual_revenue_usd,
             c."accountOwnerId" AS owner_id,
             TRIM(CONCAT(COALESCE(wm."nameFirstName", ''), ' ', COALESCE(wm."nameLastName", ''))) AS owner_name,
             wm."userEmail" AS owner_email,
             (SELECT COUNT(*)::int FROM "${schema}".person pe WHERE pe."companyId" = c.id AND pe."deletedAt" IS NULL) AS contact_count,
             (SELECT COUNT(*)::int FROM "${schema}".opportunity op WHERE op."companyId" = c.id AND op."deletedAt" IS NULL
               AND (NOT $1::boolean OR COALESCE(op."ownerId", op."createdByWorkspaceMemberId") = $2::uuid)) AS opp_count
      FROM "${schema}".company c
      LEFT JOIN "${schema}"."workspaceMember" wm ON wm.id = c."accountOwnerId" AND wm."deletedAt" IS NULL
      WHERE c."deletedAt" IS NULL
      ORDER BY c.name ASC
    `, [staff, sess.memberId]),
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

async function saveCompany(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (params && !isUuid(params.id)) return sendJson(res, 400, { error: 'ID đối tác không hợp lệ.' });
  const body = await readJsonBody(req);
  const name = String(body.name || '').trim();
  const partnerType = String(body.partnerType || (params ? '' : 'NHA_TAI_TRO_CHINH')).trim();
  const domainUrl = String(body.domainUrl || '').trim();
  const city = String(body.city || '').trim();
  if (name.length < 2) return sendJson(res, 400, { error: 'Tên đối tác tối thiểu 2 ký tự.' });
  if (!VALID_PARTNER_TYPES.has(partnerType)) return sendJson(res, 400, { error: 'Loại đối tác không hợp lệ.' });

  return writePartnership(res, sess, async (db, ws) => {
    const schema = ws.databaseSchema;
    const values = [name, partnerType, domainUrl || null, city || null, usdMicros(body.annualRevenueUsd), sess.fullName, sess.memberId || null];
    if (params) {
      await lockCompany(db, schema, sess, params.id, { editing: true });
      await db.query(
        `UPDATE "${schema}".company
         SET name = $1, "partnerType" = $2, "domainNamePrimaryLinkUrl" = $3, "addressAddressCity" = $4,
             "annualRevenueAmountMicros" = $5, "annualRevenueCurrencyCode" = 'USD',
             "updatedAt" = now(), "updatedByName" = $6, "updatedByWorkspaceMemberId" = $7
         WHERE id = $8`, [...values, params.id]
      );
      return {
        payload: { message: `Đã cập nhật đối tác "${name}".` },
        audit: { action: 'UPDATE_COMPANY', targetType: 'COMPANY', targetId: params.id, details: { name } },
      };
    }
    const ownerId = sess.roleLabel === ROLES.PARTNERSHIP_STAFF ? sess.memberId : optionalId(body.ownerId, 'ownerId');
    if (sess.roleLabel === ROLES.ADMIN) await checkOwner(db, ws, ownerId);
    const { rows: [company] } = await db.query(
      `INSERT INTO "${schema}".company (
         name, "partnerType", "domainNamePrimaryLinkUrl", "addressAddressCity",
         "annualRevenueAmountMicros", "annualRevenueCurrencyCode", "accountOwnerId",
         "createdBySource", "createdByName", "createdByWorkspaceMemberId",
         "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId"
       ) VALUES ($1, $2, $3, $4, $5, 'USD', $8, 'MANUAL', $6, $7, 'MANUAL', $6, $7)
       RETURNING id, name`, [...values, ownerId]
    );
    return {
      status: 201,
      payload: { company, message: `Đã thêm đối tác "${name}".` },
      audit: { action: 'CREATE_COMPANY', targetType: 'COMPANY', targetId: company.id, details: { name, partnerType } },
    };
  });
}

function handleCreateCompany(req, res) {
  return saveCompany(req, res, null);
}

function handleUpdateCompany(req, res, params) {
  return saveCompany(req, res, params);
}

async function handleAssignCompanyOwner(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_MANAGER]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID đối tác không hợp lệ.' });
  const body = await readJsonBody(req);
  if (body.ownerId === undefined) return sendJson(res, 400, { error: 'Thiếu trường ownerId.' });
  return writePartnership(res, sess, async (db, ws) => {
    const ownerId = optionalId(body.ownerId, 'ownerId');
    await checkOwner(db, ws, ownerId);
    const upd = await db.query(
      `UPDATE "${ws.databaseSchema}".company SET "accountOwnerId" = $1, "updatedAt" = now()
       WHERE id = $2 AND "deletedAt" IS NULL RETURNING id, name`,
      [ownerId, params.id]
    );
    if (!upd.rows.length) fail(404, 'Không tìm thấy đối tác.');
    return {
      payload: { message: `Đã phân công nhân viên phụ trách đối tác "${upd.rows[0].name}".` },
      audit: { action: 'ASSIGN_COMPANY_OWNER', targetType: 'COMPANY', targetId: params.id, details: { ownerId } },
    };
  });
}

// Opportunity writers hold a shared lock on the contact. Lock the contact
// first, then verify its current company and any outstanding references.
async function lockPerson(db, schema, sess, id, destinationId = null) {
  const { rows: [person] } = await db.query(
    `SELECT id, "companyId" FROM "${schema}".person WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE`,
    [id]
  );
  if (!person) fail(404, 'Không tìm thấy người liên hệ.');
  if (person.companyId) await lockCompany(db, schema, sess, person.companyId);
  if (destinationId && destinationId !== person.companyId) await lockCompany(db, schema, sess, destinationId);
  if (!destinationId || destinationId !== person.companyId) {
    const refs = await db.query(
      `SELECT 1 FROM "${schema}".opportunity WHERE "pointOfContactId" = $1 AND "deletedAt" IS NULL
       AND ($2::uuid IS NULL OR "companyId" IS DISTINCT FROM $2::uuid) LIMIT 1`, [id, destinationId]
    );
    if (refs.rows.length) fail(409, 'Vui lòng đổi đầu mối các cơ hội liên quan trước khi chuyển hoặc xóa người liên hệ.');
  }
}

async function savePerson(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (params && !isUuid(params.id)) return sendJson(res, 400, { error: 'ID người liên hệ không hợp lệ.' });
  const body = await readJsonBody(req);
  const firstName = String(body.firstName || '').trim();
  const lastName = String(body.lastName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const jobTitle = String(body.jobTitle || '').trim();
  const companyId = String(body.companyId || '').trim().toLowerCase();
  if (!firstName || !isUuid(companyId)) return sendJson(res, 400, { error: 'Vui lòng nhập tên và chọn doanh nghiệp.' });
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return sendJson(res, 400, { error: 'Email không hợp lệ.' });

  return writePartnership(res, sess, async (db, ws) => {
    const schema = ws.databaseSchema;
    const values = [firstName, lastName || null, email || null, phone || null, jobTitle || null, companyId, sess.fullName, sess.memberId || null];
    const details = { firstName, lastName, companyId };
    if (params) {
      await lockPerson(db, schema, sess, params.id, companyId);
      await db.query(
        `UPDATE "${schema}".person
         SET "nameFirstName" = $1, "nameLastName" = $2, "emailsPrimaryEmail" = $3,
             "phonesPrimaryPhoneNumber" = $4, "jobTitle" = $5, "companyId" = $6, "updatedAt" = now(),
             "updatedByName" = $7, "updatedByWorkspaceMemberId" = $8
         WHERE id = $9`, [...values, params.id]
      );
      return {
        payload: { message: 'Đã cập nhật thông tin người đại diện.' },
        audit: { action: 'UPDATE_PERSON', targetType: 'PERSON', targetId: params.id, details },
      };
    }
    await lockCompany(db, schema, sess, companyId);
    const { rows: [person] } = await db.query(
      `INSERT INTO "${schema}".person (
         "nameFirstName", "nameLastName", "emailsPrimaryEmail", "phonesPrimaryPhoneNumber",
         "jobTitle", "companyId", "createdBySource", "createdByName", "createdByWorkspaceMemberId",
         "updatedBySource", "updatedByName", "updatedByWorkspaceMemberId"
       ) VALUES ($1, $2, $3, $4, $5, $6, 'MANUAL', $7, $8, 'MANUAL', $7, $8)
       RETURNING id`, values
    );
    return {
      status: 201,
      payload: { id: person.id, message: `Đã thêm người liên hệ "${[firstName, lastName].filter(Boolean).join(' ')}".` },
      audit: { action: 'CREATE_PERSON', targetType: 'PERSON', targetId: person.id, details },
    };
  });
}

function handleCreatePerson(req, res) {
  return savePerson(req, res, null);
}

function handleUpdatePerson(req, res, params) {
  return savePerson(req, res, params);
}

async function handleDeleteCompany(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID đối tác không hợp lệ.' });
  return writePartnership(res, sess, async (db, ws) => {
    const schema = ws.databaseSchema;
    const company = await lockCompany(db, schema, sess, params.id, { editing: true });
    const refs = await db.query(
      `SELECT 1 FROM "${schema}".opportunity WHERE "companyId" = $1 AND "deletedAt" IS NULL
       UNION ALL
       SELECT 1 FROM "${schema}".person WHERE "companyId" = $1 AND "deletedAt" IS NULL LIMIT 1`, [params.id]
    );
    if (refs.rows.length) fail(409, 'Không thể xóa doanh nghiệp đang có người đại diện hoặc cơ hội hợp tác liên kết.');
    await db.query(`UPDATE "${schema}".company SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [params.id]);
    return {
      payload: { message: `Đã xóa đối tác "${company.name}".` },
      audit: { action: 'DELETE_COMPANY', targetType: 'COMPANY', targetId: params.id, details: { name: company.name } },
    };
  });
}

async function handleDeletePerson(req, res, params) {
  const sess = await requireAuth(req, res, [ROLES.ADMIN, ROLES.PARTNERSHIP_STAFF]);
  if (!sess) return;
  if (!isUuid(params.id)) return sendJson(res, 400, { error: 'ID người liên hệ không hợp lệ.' });
  return writePartnership(res, sess, async (db, ws) => {
    await lockPerson(db, ws.databaseSchema, sess, params.id);
    await db.query(`UPDATE "${ws.databaseSchema}".person SET "deletedAt" = now(), "updatedAt" = now() WHERE id = $1`, [params.id]);
    return {
      payload: { message: 'Đã xóa người đại diện liên hệ.' },
      audit: { action: 'DELETE_PERSON', targetType: 'PERSON', targetId: params.id },
    };
  });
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
