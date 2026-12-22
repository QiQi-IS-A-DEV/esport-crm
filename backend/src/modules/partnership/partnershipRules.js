'use strict';

const { ROLES } = require('../../config/env');
const { pool, getWorkspaceMeta } = require('../../db/pool');
const { sendJson, isUuid } = require('../../utils/http');
const { logAudit } = require('../../utils/scope');

class PartnershipError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new PartnershipError(status, message);
}

// Use one connection for validation, row locks and changes. Audit after release
// because the replica's pool may be limited to a single connection.
async function writePartnership(res, sess, work) {
  const ws = await getWorkspaceMeta();
  const db = await pool.connect();
  let result;
  try {
    await db.query('BEGIN');
    result = await work(db, ws);
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    if (err instanceof PartnershipError) return sendJson(res, err.status, { error: err.message });
    if (err.code === '23505') return sendJson(res, 409, { error: 'Dữ liệu đã tồn tại.' });
    if (err.code === '23503') return sendJson(res, 409, { error: 'Liên kết dữ liệu không còn hợp lệ.' });
    if (err.code?.startsWith('22') || err.code === '23514') {
      return sendJson(res, 400, { error: 'Dữ liệu không đáp ứng ràng buộc nghiệp vụ.' });
    }
    throw err;
  } finally {
    db.release();
  }
  await logAudit({ actorEmail: sess.email, actorRole: sess.roleLabel, ...result.audit });
  return sendJson(res, result.status || 200, result.payload);
}

function optionalId(value, field) {
  if (value == null || value === '') return null;
  if (!isUuid(value)) fail(400, field + ' không hợp lệ.');
  return value.toLowerCase();
}

function usdMicros(value) {
  if (value == null || value === '') return '0';
  const text = String(value).trim();
  if (!['string', 'number'].includes(typeof value) || !/^\d+(?:\.\d{1,6})?$/.test(text)) {
    fail(400, 'Số tiền phải không âm và có tối đa 6 chữ số thập phân.');
  }
  const [whole, fraction = ''] = text.split('.');
  if (whole.length > 13) fail(400, 'Số tiền vượt quá giới hạn.');
  const micros = BigInt(whole + fraction.padEnd(6, '0'));
  if (micros > 9223372036854775807n) fail(400, 'Số tiền vượt quá giới hạn.');
  return micros.toString();
}

async function checkOwner(db, ws, ownerId) {
  if (!ownerId) return;
  const owner = await db.query(
    `SELECT wm.id FROM "${ws.databaseSchema}"."workspaceMember" wm
     JOIN core."userWorkspace" uw ON uw."userId" = wm."userId" AND uw."workspaceId" = $2
     JOIN core."roleTarget" rt ON rt."userWorkspaceId" = uw.id
     JOIN core.role r ON r.id = rt."roleId"
     LEFT JOIN public.portal_user_status st ON st.workspace_member_id = wm.id
     WHERE wm.id = $1 AND wm."deletedAt" IS NULL AND uw."deletedAt" IS NULL
       AND st.is_active IS DISTINCT FROM FALSE
       AND r.label IN ('Partnership Staff', 'Partnership Manager', 'Admin')
     LIMIT 1`,
    [ownerId, ws.id]
  );
  if (!owner.rows.length) fail(400, 'Người phụ trách phải thuộc bộ phận Đối tác hoặc Admin và đang hoạt động.');
}

async function lockCompany(db, schema, sess, id, { editing = false, existingLink = false } = {}) {
  const { rows: [company] } = await db.query(
    `SELECT id, name, "accountOwnerId" FROM "${schema}".company
     WHERE id = $1 AND "deletedAt" IS NULL FOR ${editing ? 'UPDATE' : 'SHARE'}`,
    [id]
  );
  if (!company) fail(404, 'Không tìm thấy đối tác.');
  if (!existingLink && sess.roleLabel === ROLES.PARTNERSHIP_STAFF && company.accountOwnerId && company.accountOwnerId !== sess.memberId) {
    fail(403, 'Đối tác này do nhân viên khác phụ trách.');
  }
  return company;
}

module.exports = { writePartnership, fail, optionalId, usdMicros, checkOwner, lockCompany };
