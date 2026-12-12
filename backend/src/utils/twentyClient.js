'use strict';

const { CRM_INTERNAL_URL, ROLES } = require('../config/env');
const { pool } = require('../db/pool');

async function callTwenty(endpointPath, query, variables = {}, bearerToken = null, origin = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
  if (origin) headers.Origin = origin;

  const resp = await fetch(`${CRM_INTERNAL_URL}${endpointPath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  });

  const json = await resp.json();
  if (json.errors && json.errors.length > 0) {
    const err = new Error(json.errors[0].message || 'Twenty API error');
    err.code = json.errors[0].extensions?.code;
    throw err;
  }
  return json.data;
}

async function getMemberWithRole(email, schema) {
  const res = await pool.query(
    `
    SELECT wm.id AS member_id,
           wm."userId" AS user_id,
           wm."nameFirstName" AS first_name,
           wm."nameLastName" AS last_name,
           wm."userEmail" AS email,
           uw.id AS user_workspace_id,
           COALESCE(
             (
               SELECT r.label
               FROM core."roleTarget" rt
               JOIN core.role r ON r.id = rt."roleId"
               WHERE rt."userWorkspaceId" = uw.id
                 AND r."isSystemSideEffect" = false
               ORDER BY CASE WHEN r.label = 'Pending Member' THEN 1 ELSE 0 END, r."createdAt" DESC
               LIMIT 1
             ),
             'Pending Member'
           ) AS role_label
    FROM "${schema}"."workspaceMember" wm
    JOIN core."userWorkspace" uw ON uw."userId" = wm."userId"
    WHERE LOWER(wm."userEmail") = LOWER($1)
      AND wm."deletedAt" IS NULL
      AND uw."deletedAt" IS NULL
    LIMIT 1
    `,
    [email]
  );
  return res.rows[0] || null;
}

async function getAccessToken(email, password, origin) {
  const ltData = await callTwenty(
    '/metadata',
    `mutation Login($email: String!, $password: String!, $origin: String!) {
      getLoginTokenFromCredentials(email: $email, password: $password, origin: $origin) {
        loginToken { token }
      }
    }`,
    { email, password, origin },
    null,
    origin
  );
  const loginToken = ltData?.getLoginTokenFromCredentials?.loginToken?.token;
  if (!loginToken) return null;

  const authData = await callTwenty(
    '/metadata',
    `mutation Auth($lt: String!, $origin: String!) {
      getAuthTokensFromLoginToken(loginToken: $lt, origin: $origin) {
        tokens { accessOrWorkspaceAgnosticToken { token } }
      }
    }`,
    { lt: loginToken, origin },
    null,
    origin
  );
  return authData?.getAuthTokensFromLoginToken?.tokens?.accessOrWorkspaceAgnosticToken?.token || null;
}

function getDefaultCrmPath(roleLabel) {
  if (roleLabel === ROLES.TEAM_OPS) return '/objects/players';
  if (roleLabel === ROLES.PARTNERSHIP_STAFF) return '/objects/opportunities';
  if (roleLabel === ROLES.PARTNERSHIP_MANAGER || roleLabel === ROLES.ADMIN) {
    return '/object/dashboard/c1a43265-16b9-4dc1-81f3-a3bda81291e9';
  }
  return '/';
}

module.exports = {
  callTwenty,
  getMemberWithRole,
  getAccessToken,
  getDefaultCrmPath,
};
