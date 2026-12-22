'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { FRONTEND_DIR, ROLES } = require('./config/env');
const { MIME_TYPES, setSecurityHeaders, sendJson, checkFetchMetadata } = require('./utils/http');
const { SessionUnavailable } = require('./modules/auth/sessionStore');
const { getActiveSession } = require('./utils/scope');
const { handleWhoAmI, handleMe, handleLogin, handleRegister, handleLogout, handleChangePassword } = require('./modules/auth/authController');
const { handleRoleAlerts } = require('./modules/common/alertsController');
const { handleReports } = require('./modules/common/reportsController');
const { handlePlayerDashboard, handlePlayerProfileUpdate, handlePlayerApplyTeam, handleWithdrawApplication } = require('./modules/player/playerController');
const { handleTeamOpsData, handleTeamOpsDecide } = require('./modules/teamops/teamopsController');
const { handleListTeams, handleCreateTeam, handleUpdateTeam, handleDeleteTeam } = require('./modules/teamops/teamsController');
const { handleListPlayers, handleCreatePlayer, handleUpdatePlayer, handleDeletePlayer, handlePlayerHistory } = require('./modules/teamops/playersController');
const { handleListCompaniesAndPeople, handleCreateCompany, handleUpdateCompany, handleDeleteCompany, handleAssignCompanyOwner, handleCreatePerson, handleUpdatePerson, handleDeletePerson } = require('./modules/partnership/companiesController');
const { handleListOpportunities, handleCreateOpportunity, handleUpdateOpportunity, handleDeleteOpportunity, handleAssignOpportunity, handleEvaluateOpportunity } = require('./modules/partnership/opportunitiesController');
const { handleAdminData, handleAdminDecide, handleAdminUpdateUserStatus, handleAdminUpdateUserScopes, handleAdminUpdatePlayerAccountStatus } = require('./modules/admin/adminController');
const { proxyToTwenty } = require('./proxy/twentyProxy');
const { handleReadiness } = require('./readiness');

const ROUTES = [
  ['GET', '/portal-api/healthz', (_req, res) => sendJson(res, 200, { status: 'ok' })],
  ['GET', '/portal-api/readyz', handleReadiness],
  ['GET', '/portal-api/whoami', handleWhoAmI],
  ['GET', '/portal-api/auth/me', handleMe],
  ['POST', '/portal-api/auth/login', handleLogin],
  ['POST', '/portal-api/auth/register', handleRegister],
  ['POST', '/portal-api/auth/logout', handleLogout],
  ['POST', '/portal-api/auth/change-password', handleChangePassword],
  ['GET', '/portal-api/alerts', handleRoleAlerts],
  ['GET', '/portal-api/reports', handleReports],

  ['GET', '/portal-api/player/dashboard', handlePlayerDashboard],
  ['POST', '/portal-api/player/profile', handlePlayerProfileUpdate],
  ['POST', '/portal-api/player/apply', handlePlayerApplyTeam],
  ['POST', '/portal-api/player/applications/:id/withdraw', handleWithdrawApplication],

  ['GET', '/portal-api/teams', handleListTeams],
  ['POST', '/portal-api/teams', handleCreateTeam],
  ['PATCH', '/portal-api/teams/:id', handleUpdateTeam],
  ['DELETE', '/portal-api/teams/:id', handleDeleteTeam],

  ['GET', '/portal-api/players', handleListPlayers],
  ['GET', '/portal-api/players/:id/history', handlePlayerHistory],
  ['POST', '/portal-api/players', handleCreatePlayer],
  ['PATCH', '/portal-api/players/:id', handleUpdatePlayer],
  ['DELETE', '/portal-api/players/:id', handleDeletePlayer],

  ['GET', '/portal-api/teamops/data', handleTeamOpsData],
  ['POST', '/portal-api/teamops/decide', handleTeamOpsDecide],

  ['GET', '/portal-api/partnership/companies', handleListCompaniesAndPeople],
  ['POST', '/portal-api/partnership/companies', handleCreateCompany],
  ['PATCH', '/portal-api/partnership/companies/:id', handleUpdateCompany],
  ['DELETE', '/portal-api/partnership/companies/:id', handleDeleteCompany],
  ['POST', '/portal-api/partnership/companies/:id/assign-owner', handleAssignCompanyOwner],
  ['POST', '/portal-api/partnership/people', handleCreatePerson],
  ['PATCH', '/portal-api/partnership/people/:id', handleUpdatePerson],
  ['DELETE', '/portal-api/partnership/people/:id', handleDeletePerson],

  ['GET', '/portal-api/partnership/opportunities', handleListOpportunities],
  ['POST', '/portal-api/partnership/opportunities', handleCreateOpportunity],
  ['PATCH', '/portal-api/partnership/opportunities/:id', handleUpdateOpportunity],
  ['DELETE', '/portal-api/partnership/opportunities/:id', handleDeleteOpportunity],
  ['POST', '/portal-api/partnership/opportunities/:id/assign', handleAssignOpportunity],
  ['POST', '/portal-api/partnership/opportunities/:id/evaluate', handleEvaluateOpportunity],

  ['GET', '/portal-api/admin/data', handleAdminData],
  ['POST', '/portal-api/admin/decide', handleAdminDecide],
  ['POST', '/portal-api/admin/users/:id/status', handleAdminUpdateUserStatus],
  ['PUT', '/portal-api/admin/users/:id/scopes', handleAdminUpdateUserScopes],
  ['POST', '/portal-api/admin/player-accounts/:id/status', handleAdminUpdatePlayerAccountStatus],
];

function matchRoute(method, pathname) {
  const segs = pathname.split('/').filter(Boolean);
  for (const [m, pattern, handler] of ROUTES) {
    if (m !== method) continue;
    const pSegs = pattern.split('/').filter(Boolean);
    if (segs.length !== pSegs.length) continue;
    const params = {};
    let matched = true;
    for (let i = 0; i < pSegs.length; i += 1) {
      if (pSegs[i].startsWith(':')) {
        params[pSegs[i].slice(1)] = decodeURIComponent(segs[i]);
      } else if (pSegs[i] !== segs[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return { handler, params };
  }
  return null;
}

function serveFrontendAsset(assetPath, res) {
  const safePath = assetPath === '/' ? '/index.html' : assetPath;
  const fullPath = path.normalize(path.join(FRONTEND_DIR, safePath));
  if (!fullPath.startsWith(FRONTEND_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath);
    setSecurityHeaders(res, false);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

async function routeRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    if (pathname.startsWith('/portal-api/')) {
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && !checkFetchMetadata(req)) {
        return sendJson(res, 403, { error: 'Cross-site write request blocked' });
      }
      const found = matchRoute(req.method, pathname);
      if (!found) return sendJson(res, 404, { error: 'Not Found' });
      return await found.handler(req, res, found.params);
    }

    if (req.method === 'GET' && (pathname === '/portal' || pathname === '/portal/')) {
      return serveFrontendAsset('/index.html', res);
    }

    if (req.method === 'GET' && pathname.startsWith('/portal-assets/')) {
      return serveFrontendAsset(pathname.slice('/portal-assets'.length), res);
    }

    // Twenty CRM UI & GraphQL/Metadata/REST endpoints are strictly reserved for Admin only.
    const isPublicStatic = pathname.startsWith('/assets/') || pathname.startsWith('/images/') || pathname === '/favicon.ico' || pathname === '/manifest.json';
    if (!isPublicStatic) {
      const sess = await getActiveSession(req);
      if (!sess || sess.roleLabel !== ROLES.ADMIN) {
        const isApiCall = pathname.startsWith('/graphql') || pathname.startsWith('/metadata') || pathname.startsWith('/rest/') || pathname.startsWith('/files/') || req.method !== 'GET';
        if (isApiCall) {
          return sendJson(res, 403, { error: 'Chỉ tài khoản Root Admin mới được phép truy cập Twenty CRM.' });
        }
        res.writeHead(302, { Location: '/portal' });
        res.end();
        return;
      }
    }

    return proxyToTwenty(req, res);
  } catch (err) {
    if (err instanceof SessionUnavailable) return sendJson(res, 503, { error: err.message });
    console.error('[Server Error]', err);
    return sendJson(res, 500, { error: `Lỗi máy chủ: ${err.message}` });
  }
}

module.exports = { routeRequest };
