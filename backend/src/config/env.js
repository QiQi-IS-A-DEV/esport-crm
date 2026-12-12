'use strict';

const crypto = require('node:crypto');
const path = require('node:path');

const CRM_INTERNAL_URL = (process.env.CRM_INTERNAL_URL || 'http://server:3000').replace(/\/+$/, '');

const ROLES = {
  ADMIN: 'Admin',
  TEAM_OPS: 'Team Operations Staff',
  PARTNERSHIP_STAFF: 'Partnership Staff',
  PARTNERSHIP_MANAGER: 'Partnership Manager',
  PLAYER: 'Player',
  PENDING: 'Pending Member',
};

const ENUM_OPTIONS = {
  gameTitle: [
    { value: 'LIEN_MINH', label: 'Liên Minh' },
    { value: 'VALORANT', label: 'Valorant' },
    { value: 'CS2', label: 'CS2' },
    { value: 'DOTA_2', label: 'Dota 2' },
  ],
  teamStatus: [
    { value: 'ACTIVE', label: 'Active' },
    { value: 'RECRUITING', label: 'Recruiting' },
    { value: 'INACTIVE', label: 'Inactive' },
  ],
  contractStatus: [
    { value: 'ACTIVE', label: 'Active' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'TERMINATED', label: 'Terminated' },
  ],
  partnerType: [
    { value: 'NHA_TAI_TRO_CHINH', label: 'Nhà tài trợ chính' },
    { value: 'GAMING_GEAR', label: 'Gaming Gear' },
    { value: 'DOI_TAC_TRUYEN_THONG', label: 'Đối tác truyền thông' },
    { value: 'DON_VI_TO_CHUC', label: 'Đơn vị tổ chức' },
  ],
  opportunityStage: [
    { value: 'NEW', label: 'Tiếp Cận' },
    { value: 'SCREENING', label: 'Gửi Đề Xuất' },
    { value: 'MEETING', label: 'Đàm Phán' },
    { value: 'PROPOSAL', label: 'Ký Kết' },
    { value: 'CUSTOMER', label: 'Từ Chối' },
  ],
  evaluationStatus: [
    { value: 'PENDING_REVIEW', label: 'Chờ đánh giá' },
    { value: 'APPROVED', label: 'Đạt / Phê duyệt' },
    { value: 'NEEDS_REVISION', label: 'Cần điều chỉnh' },
    { value: 'REJECTED', label: 'Không đạt' },
  ],
};

module.exports = {
  PORT: Number(process.env.PORTAL_PORT || 8080),
  CRM_INTERNAL_URL,
  CRM_TARGET: new URL(CRM_INTERNAL_URL),
  CRM_PUBLIC_URL: (process.env.CRM_PUBLIC_URL || '').replace(/\/+$/, ''),
  SESSION_SECRET: process.env.ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex'),
  SESSION_TTL_MS: 4 * 60 * 60 * 1000,
  FRONTEND_DIR: path.resolve(__dirname, '../../../frontend'),
  ROLES,
  STAFF_ROLES: new Set([ROLES.TEAM_OPS, ROLES.PARTNERSHIP_STAFF, ROLES.PARTNERSHIP_MANAGER]),
  ENUM_OPTIONS,
  PG_CONFIG: {
    connectionString: process.env.PG_DATABASE_URL,
    ssl: process.env.PG_SSL_ALLOW_SELF_SIGNED === 'false' ? undefined : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX_CONNECTIONS_PORTAL || 2),
    idleTimeoutMillis: Number(process.env.PG_POOL_IDLE_TIMEOUT_MS || 10000),
    allowExitOnIdle: true,
  },
};
