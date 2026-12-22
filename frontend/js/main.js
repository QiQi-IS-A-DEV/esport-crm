import { getJson, setStatus, clearStatus } from './api.js';
import { createPanel, makeButton, normalizeText } from './uiTable.js';
import { showAuthPanel, setupPasswordToggles, wireFormValidation } from './validation.js';
import { bindAuthForms } from './auth.js';
import { renderAdminOverview, renderAdminUsers, renderAdminAudit } from './views/adminView.js';
import { renderTeamsSection, renderPlayersSection, renderApplicationsSection } from './views/teamopsView.js';
import { renderPipelineSection, renderCompaniesSection } from './views/partnershipView.js';
import { renderPlayerProfileSection, renderPlayerApplySection } from './views/playerView.js';
import { renderReports } from './views/reportsView.js';
import { icon } from './icons.js';

const byId = id => document.getElementById(id);
const authView = byId('auth-view');
const workspace = byId('workspace-view');
const authStatus = byId('auth-status');
const nav = byId('sidebar-nav');
const sidebar = byId('workspace-nav');
const main = workspace.querySelector('.workspace-main');
const drawerButton = byId('open-nav');
const narrow = window.matchMedia('(max-width: 880px)');
const title = byId('page-title');
const command = byId('command-dialog');
const query = byId('command-input');
const matches = byId('command-results');
const badge = byId('alert-count');
const bell = byId('notifications');
const crmLink = byId('open-crm-link');
const scope = byId('scope-pill');
let activeSession = null;
let menu = [];
let alertRequest = 0;

const roleNames = {
  Admin: 'Quản trị viên', Player: 'Tuyển thủ',
  'Team Operations Staff': 'Vận hành đội tuyển',
  'Partnership Staff': 'Nhân viên đối tác',
  'Partnership Manager': 'Quản lý đối tác',
};
const sections = {
  overview: ['Tổng quan', 'grid', renderAdminOverview, 'Không gian làm việc'],
  teams: ['Đội tuyển', 'team', renderTeamsSection, 'Vận hành'],
  players: ['Tuyển thủ & hợp đồng', 'users', renderPlayersSection, 'Vận hành'],
  apps: ['Đơn gia nhập', 'file', renderApplicationsSection, 'Vận hành'],
  companies: ['Nhà tài trợ & liên hệ', 'building', renderCompaniesSection, 'Đối tác'],
  pipeline: ['Cơ hội hợp tác', 'kanban', renderPipelineSection, 'Đối tác'],
  users: ['Tài khoản & phân quyền', 'shield', renderAdminUsers, 'Quản trị'],
  audit: ['Nhật ký hoạt động', 'history', renderAdminAudit, 'Quản trị'],
  reports: ['Báo cáo tài trợ', 'chart', renderReports, 'Đối tác'],
  profile: ['Hồ sơ & hợp đồng', 'player', renderPlayerProfileSection, 'Cá nhân'],
  apply: ['Tìm đội & ứng tuyển', 'search', renderPlayerApplySection, 'Cá nhân'],
  alerts: ['Thông báo', 'bell', renderAlerts, 'Tiện ích'],
};

function roleMenu(role) {
  const ids = {
    Admin: ['adm-overview', 'adm-teams', 'adm-players', 'adm-apps', 'adm-companies', 'adm-pipeline', 'reports', 'adm-users', 'adm-audit'],
    'Team Operations Staff': ['ops-teams', 'ops-players', 'ops-apps'],
    'Partnership Staff': ['ptr-opps', 'ptr-comp', 'reports'],
    'Partnership Manager': ['mgr-pipe', 'mgr-comp', 'reports', 'mgr-teams', 'mgr-players'],
    Player: ['pl-profile', 'pl-apply'],
  };
  return [...(ids[role] || []), 'alerts'].map(id => {
    const key = id.split('-').at(-1);
    const alias = { opps: 'pipeline', pipe: 'pipeline', comp: 'companies' };
    const [label, symbol, render, group] = sections[alias[key] || key];
    return { id, label: id === 'mgr-pipe' ? 'Giám sát & đánh giá' : label, symbol, render, group };
  });
}

function toggleDrawer(open) {
  const shown = narrow.matches && open;
  sidebar.classList.toggle('is-open', shown);
  byId('nav-shade').hidden = !shown;
  drawerButton.setAttribute('aria-expanded', String(shown));
  sidebar.inert = narrow.matches && !shown;
  main.inert = shown;
  document.body.classList.toggle('drawer-open', shown);
  if (shown) byId('close-nav').focus();
  else if (narrow.matches && !workspace.hidden) drawerButton.focus({ preventScroll: true });
}

function searchMenu() {
  const needle = normalizeText(query.value);
  const filtered = menu.filter(item => normalizeText(item.group + ' ' + item.label).includes(needle));
  matches.replaceChildren();
  filtered.forEach(item => {
    const button = makeButton(item.label, 'command-result', () => navigate(item.id));
    button.prepend(icon(item.symbol));
    button.append(icon('arrow', 16));
    matches.append(button);
  });
  if (!filtered.length) matches.textContent = 'Không có chức năng phù hợp.';
}

function openCommands() {
  if (!activeSession || document.querySelector('dialog[open]')) return;
  if (!byId('nav-shade').hidden) toggleDrawer(false);
  query.value = '';
  searchMenu();
  command.showModal();
  query.focus();
}

query.addEventListener('input', searchMenu);
command.addEventListener('keydown', event => {
  const buttons = [...matches.querySelectorAll('button')];
  if (!buttons.length) return;
  if (event.key === 'Enter' && event.target === query) {
    event.preventDefault();
    buttons[0].click();
  } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    const index = buttons.indexOf(event.target);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = index === -1 && step < 0 ? buttons.length - 1 : (index + step + buttons.length) % buttons.length;
    buttons[next].focus();
  }
});
document.addEventListener('keydown', event => {
  if (!activeSession) return;
  if (event.key === 'Escape' && !byId('nav-shade').hidden) toggleDrawer(false);
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openCommands();
  }
});

byId('jump').prepend(icon('search'));
crmLink.append(icon('external', 15));
bell.prepend(icon('bell', 21));
for (const [id, name] of [['open-nav', 'menu'], ['close-nav', 'close'], ['command-close', 'close'], ['logout-btn', 'logout'], ['modal-close-btn', 'close']]) {
  byId(id).replaceChildren(icon(name, 20));
}
byId('command-close').addEventListener('click', () => command.close());
byId('jump').addEventListener('click', openCommands);
drawerButton.addEventListener('click', () => toggleDrawer(true));
byId('close-nav').addEventListener('click', () => toggleDrawer(false));
byId('nav-shade').addEventListener('click', () => toggleDrawer(false));
narrow.addEventListener('change', () => toggleDrawer(false));
bell.addEventListener('click', () => navigate('alerts'));

async function fetchAlerts() {
  const request = ++alertRequest;
  const { ok, data } = await getJson('/portal-api/alerts');
  if (!ok || !Array.isArray(data.alerts)) throw new Error('Không tải được thông báo.');
  if (request === alertRequest && activeSession) {
    const count = data.alerts.reduce((sum, alert) => sum + Number(alert.count || 0), 0);
    badge.textContent = count > 99 ? '99+' : count;
    badge.hidden = !count;
    bell.setAttribute('aria-label', 'Thông báo: ' + count + ' mục cần chú ý');
  }
  return data.alerts;
}

async function renderAlerts({ container, session, actionsEl }) {
  const admin = session.roleLabel === 'Admin';
  const destinations = {
    ROLE_REQUESTS: 'adm-users', TEAM_APPLICATIONS: admin ? 'adm-apps' : 'ops-apps',
    EXPIRING_CONTRACTS: admin ? 'adm-players' : 'ops-players',
    EXPIRING_SPONSORSHIPS: 'reports', UNASSIGNED_OPPS: admin ? 'adm-pipeline' : 'mgr-pipe',
    PENDING_EVAL: 'mgr-pipe', NEEDS_REVISION: 'ptr-opps',
    PENDING_APPS: 'pl-apply', CONTRACT_EXPIRING: 'pl-profile',
  };
  const refresh = makeButton('Làm mới', 'btn-secondary', load);
  refresh.prepend(icon('refresh', 16));
  actionsEl.replaceChildren(refresh);
  const { card, body } = createPanel({ title: 'Việc cần chú ý' });
  body.setAttribute('aria-live', 'polite');
  container.replaceChildren(card);
  async function load() {
    refresh.disabled = true;
    body.textContent = 'Đang tải thông báo…';
    try {
      const alerts = await fetchAlerts();
      body.textContent = alerts.length ? '' : 'Bạn không có thông báo mới.';
      for (const alert of alerts) {
        const row = document.createElement('div');
        row.className = 'alert-row';
        const message = document.createElement('span');
        message.textContent = alert.message
          .replace('duyệt Role', 'cấp quyền').replace('Partnership Staff', 'nhân viên đối tác')
          .replace('Manager', 'quản lý');
        const target = menu.find(item => item.id === destinations[alert.type]);
        row.append(icon(target?.symbol || 'bell'), message);
        if (target) {
          const link = makeButton(target.label, 'btn-sm primary', () => navigate(target.id, { alert: alert.type }));
          link.append(icon('arrow', 15));
          row.append(link);
        }
        body.append(row);
      }
    } catch {
      body.textContent = 'Không tải được thông báo. Hãy chọn Làm mới để thử lại.';
    } finally {
      refresh.disabled = false;
    }
  }
  await load();
}

// Each selection gets its own nodes, so a slower request cannot replace a newer page.
function freshNode(id) {
  const previous = byId(id);
  const next = previous.cloneNode(false);
  previous.replaceWith(next);
  return next;
}

async function navigate(id, preset = {}, historyMode = 'push') {
  if (!activeSession) return;
  const item = menu.find(section => section.id === id) || menu[0];
  if (command.open) command.close();
  if (sidebar.classList.contains('is-open')) toggleDrawer(false);
  if (location.hash !== '#' + item.id || historyMode === 'replace' || Object.keys(history.state?.preset || {}).length || Object.keys(preset).length) {
    const method = historyMode === 'push' ? 'pushState' : 'replaceState';
    history[method]({ preset }, '', '#' + item.id);
  }
  for (const link of nav.querySelectorAll('button')) {
    if (link.dataset.id === item.id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.title = item.label + ' · EsportsCRM';
  title.textContent = item.label;
  const container = freshNode('workspace-content');
  const actionsEl = freshNode('page-actions');
  const statusEl = freshNode('dash-status');
  clearStatus(statusEl);
  window.scrollTo(0, 0);
  title.focus({ preventScroll: true });
  const loader = document.createElement('div');
  loader.className = 'workspace-loader';
  loader.setAttribute('role', 'status');
  loader.textContent = 'Đang tải dữ liệu…';
  container.append(loader);
  container.setAttribute('aria-busy', 'true');
  try {
    await item.render({ container, actionsEl, statusEl, session: activeSession, navigate, preset, managerMode: item.id === 'mgr-pipe' });
  } catch {
    setStatus(statusEl, 'error', 'Không tải được dữ liệu. Kiểm tra kết nối rồi thử lại.');
  } finally {
    loader.remove();
    container.removeAttribute('aria-busy');
    if (statusEl.classList.contains('error') && !container.childElementCount) {
      container.append(makeButton('Thử lại', 'btn-secondary', () => navigate(item.id, preset, 'replace')));
    }
  }
}

window.addEventListener('popstate', () => {
  if (activeSession) {
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    navigate(location.hash.slice(1), history.state?.preset || {}, 'replace');
  }
});

function enterWorkspace(me) {
  activeSession = me;
  authView.hidden = true;
  workspace.hidden = false;
  const name = me.fullName?.trim() || me.email;
  const parts = name.split(/\s+/);
  byId('side-avatar').textContent = (parts.length > 1 ? parts[0][0] + parts.at(-1)[0] : name.slice(0, 2)).toUpperCase();
  byId('side-user-name').textContent = name;
  byId('side-user-email').textContent = me.email;
  byId('side-user-role').textContent = roleNames[me.roleLabel] || me.roleLabel;
  scope.hidden = !['Team Operations Staff', 'Partnership Manager'].includes(me.roleLabel);
  const teams = (me.assignedTeams || []).map(team => team.name);
  scope.title = scope.textContent = teams.join(', ') || 'Chưa gán đội';
  crmLink.hidden = me.roleLabel !== 'Admin';
  if (!crmLink.hidden) {
    const verified = sessionStorage.getItem('esports_crm_verified') === me.email;
    crmLink.href = (!verified && me.crmRedirectUrl) ? me.crmRedirectUrl : (me.defaultCrmPath || '/');
    crmLink.onclick = () => {
      sessionStorage.setItem('esports_crm_verified', me.email);
      if (me.defaultCrmPath) sessionStorage.setItem('esports_target_landing', me.defaultCrmPath);
    };
  }

  menu = roleMenu(me.roleLabel);
  nav.replaceChildren();
  let currentGroup;
  for (const item of menu) {
    if (item.group !== currentGroup) {
      const heading = document.createElement('span');
      currentGroup = heading.textContent = item.group;
      heading.className = 'nav-group';
      nav.append(heading);
    }
    const link = makeButton(item.label, 'nav-item', () => navigate(item.id));
    link.dataset.id = item.id;
    link.prepend(icon(item.symbol));
    nav.append(link);
  }
  toggleDrawer(false);
  if (location.hash !== '#alerts') fetchAlerts().catch(() => { badge.hidden = true; });
  return navigate(location.hash.slice(1), history.state?.preset || {}, 'replace');
}

function exitWorkspace(expired = false) {
  activeSession = null;
  sessionStorage.removeItem('esports_crm_verified');
  sessionStorage.removeItem('esports_target_landing');
  alertRequest++;
  menu = [];
  workspace.hidden = true;
  toggleDrawer(false);
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  freshNode('workspace-content');
  freshNode('page-actions');
  clearStatus(freshNode('dash-status'));
  for (const id of ['side-avatar', 'side-user-name', 'side-user-email', 'side-user-role', 'sidebar-nav', 'command-results', 'modal-fields']) byId(id).replaceChildren();
  badge.hidden = true;
  bell.setAttribute('aria-label', 'Thông báo');
  scope.title = scope.textContent = '';
  title.textContent = '';
  query.value = '';
  crmLink.removeAttribute('href');
  crmLink.onclick = null;
  history.replaceState(null, '', location.pathname + location.search);
  document.title = 'EsportsCRM · Đăng nhập';
  authView.hidden = false;
  showAuthPanel('panel-login');
  setStatus(authStatus, expired ? 'warning' : 'success', expired ? 'Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.' : 'Đã đăng xuất.');
}

document.addEventListener('portal:session-expired', () => { if (activeSession) exitWorkspace(true); });
document.addEventListener('portal:changed', () => {
  if (activeSession) fetchAlerts().catch(() => { badge.hidden = true; });
});
setupPasswordToggles();
wireFormValidation(byId('login-form'));
wireFormValidation(byId('register-form'));
bindAuthForms({ authStatus, getDashStatus: () => byId('dash-status'), enterWorkspace, onLoggedOut: exitWorkspace });

getJson('/portal-api/auth/me').then(({ ok, data }) => {
  if (ok && data.authenticated && !activeSession) enterWorkspace(data);
});
