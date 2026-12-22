'use strict';

// Các truy vấn bên dưới dùng bí danh o cho cơ hội và p cho tuyển thủ.
const staffOpportunity = 'COALESCE(o."ownerId", o."createdByWorkspaceMemberId") = $1::uuid';
const expiringSponsorship = `o.stage = 'PROPOSAL'
  AND o."contractEndDate"::date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30`;
const expiringPlayerContract = `p."contractStatus" = 'ACTIVE'
  AND p."contractEndDate"::date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30`;

module.exports = { staffOpportunity, expiringSponsorship, expiringPlayerContract };
