import { getJson, setStatus, clearStatus } from './api.js';
import { createPanel, makeButton } from './uiTable.js';
import { setupTabs, setupPasswordToggles, wireFormValidation } from './validation.js';
import { bindAuthForms } from './auth.js';
import { renderAdminOverview, renderAdminUsers, renderAdminAudit } from './views/adminView.js';
import { renderTeamsSection, renderPlayersSection, renderApplicationsSection } from './views/teamopsView.js';
import { renderPipelineSection, renderCompaniesSection } from './views/partnershipView.js';
import { renderPlayerProfileSection, renderPlayerApplySection } from './views/playerView.js';
import { renderReports } from './views/reportsView.js';

const authView = document.getElementById('auth-view');
const workspaceView = document.getElementById('workspace-view');
const authStatus = document.getElementById('auth-status');
const dashStatus = document.getElementById('dash-status');
const sidebarNav = document.getElementById('sidebar-nav');
const pageTitle = document.getElementById('page-title');
const scopePill = document.getElementById('scope-pill');
const pageActions = document.getElementById('page-actions');
const contentEl = document.getElementById('workspace-content');
const openCrmLink = document.getElementById('open-crm-link');

function getRoleMenu(roleLabel) {
  if (roleLabel === 'Admin') {
    return [
      { id: 'adm-overview', label: 'Tổng quan hệ thống', render: renderAdminOverview },
      { id: 'adm-teams', label: 'Đội tuyển', render: renderTeamsSection },
      { id: 'adm-apps', label: 'Đơn xin gia nhập đội', render: renderApplicationsSection },
      { id: 'adm-players', label: 'Tuyển thủ & Hợp đồng', render: renderPlayersSection },
      { id: 'adm-companies', label: 'Nhà tài trợ & Liên hệ', render: renderCompaniesSection },
      { id: 'adm-pipeline', label: 'Cơ hội & Pipeline', render: renderPipelineSection },
      { id: 'adm-users', label: 'Tài khoản & Phân quyền', render: renderAdminUsers },
      { id: 'adm-audit', label: 'Nhật ký hoạt động', render: renderAdminAudit },
    ];
  }
  if (roleLabel === 'Team Operations Staff') {
    return [
      { id: 'ops-teams', label: 'Đội tuyển phụ trách', render: renderTeamsSection },
      { id: 'ops-players', label: 'Tuyển thủ & Hợp đồng', render: renderPlayersSection },
      { id: 'ops-apps', label: 'Đơn xin gia nhập đội', render: renderApplicationsSection },
    ];
  }
  if (roleLabel === 'Partnership Staff') {
    return [
      { id: 'ptr-opps', label: 'Cơ hội & Hợp đồng', render: renderPipelineSection },
      { id: 'ptr-comp', label: 'Nhà tài trợ & Liên hệ', render: renderCompaniesSection },
    ];
  }
  if (roleLabel === 'Partnership Manager') {
    return [
      { id: 'mgr-pipe', label: 'Giám sát & Đánh giá', render: (ctx) => renderPipelineSection({ ...ctx, managerMode: true }) },
      { id: 'mgr-comp', label: 'Nhà tài trợ & Liên hệ', render: renderCompaniesSection },
      { id: 'mgr-teams', label: 'Đội tuyển phụ trách', render: renderTeamsSection },
      { id: 'mgr-players', label: 'Tuyển thủ phụ trách', render: renderPlayersSection },
    ];
  }
  return [
    { id: 'pl-profile', label: 'Hồ sơ & Hợp đồng', render: renderPlayerProfileSection },
    { id: 'pl-apply', label: 'Tìm đội & Ứng tuyển', render: renderPlayerApplySection },
  ];
}

async function enterWorkspace(me) {
  authView.hidden = true;
  workspaceView.hidden = false;
  clearStatus(dashStatus);

  document.getElementById('side-user-name').textContent = me.fullName || me.email;
  document.getElementById('side-user-email').textContent = me.email;
  document.getElementById('side-user-role').textContent = me.roleLabel;

  const showScope = ['Team Operations Staff', 'Partnership Manager'].includes(me.roleLabel);
  if (showScope) {
    const names = (me.assignedTeams || []).map((t) => t.name);
    scopePill.textContent = names.length ? `Phạm vi: ${names.join(', ')}` : 'Phạm vi: Chưa gán đội';
    scopePill.hidden = false;
  } else {
    scopePill.hidden = true;
  }

  if (me.roleLabel === 'Admin') {
    openCrmLink.hidden = false;
    const alreadyVerified = sessionStorage.getItem('esports_crm_verified') === me.email;
    openCrmLink.href = (!alreadyVerified && me.crmRedirectUrl) ? me.crmRedirectUrl : (me.defaultCrmPath || '/');
    openCrmLink.onclick = () => {
      sessionStorage.setItem('esports_crm_verified', me.email);
      if (me.defaultCrmPath) sessionStorage.setItem('esports_target_landing', me.defaultCrmPath);
    };
  } else {
    openCrmLink.hidden = true;
    openCrmLink.href = '#';
  }

  const menu = getRoleMenu(me.roleLabel);
  if (['Admin', 'Partnership Staff', 'Partnership Manager'].includes(me.roleLabel)) {
    menu.push({ id: 'reports', label: 'Báo cáo tài trợ', render: renderReports });
  }
  menu.push({ id: 'alerts', label: 'Thông báo', render: renderAlerts });
  sidebarNav.replaceChildren();

  async function renderAlerts({ container }) {
    const destinations = {
      ROLE_REQUESTS: 'adm-users',
      TEAM_APPLICATIONS: me.roleLabel === 'Admin' ? 'adm-apps' : 'ops-apps',
      EXPIRING_CONTRACTS: me.roleLabel === 'Admin' ? 'adm-players' : 'ops-players',
      EXPIRING_SPONSORSHIPS: 'reports',
      UNASSIGNED_OPPS: me.roleLabel === 'Admin' ? 'adm-pipeline' : 'mgr-pipe',
      PENDING_EVAL: 'mgr-pipe', NEEDS_REVISION: 'ptr-opps',
      PENDING_APPS: 'pl-apply', CONTRACT_EXPIRING: 'pl-profile',
    };
    const refresh = makeButton('Làm mới', 'btn-sm', load);
    const { card, body } = createPanel({ title: 'Việc cần chú ý', actions: [refresh] });
    body.setAttribute('aria-live', 'polite');
    container.replaceChildren(card);
    async function load() {
      refresh.disabled = true;
      body.textContent = 'Đang tải thông báo…';
      try {
        const { ok, data } = await getJson('/portal-api/alerts');
        if (!ok || !Array.isArray(data.alerts)) {
          body.textContent = data.error || 'Không tải được thông báo.';
          return;
        }
        body.textContent = data.alerts.length ? '' : 'Bạn không có thông báo mới.';
        for (const alert of data.alerts) {
          const row = document.createElement('div');
          row.className = 'alert-row';
          const message = document.createElement('span');
          message.textContent = alert.message;
          row.append(message);
          const index = menu.findIndex(item => item.id === destinations[alert.type]);
          if (index !== -1) {
            row.append(makeButton(menu[index].label, 'btn-sm', () => sidebarNav.children[index].click()));
          }
          body.append(row);
        }
      } catch {
        body.textContent = 'Mất kết nối. Hãy làm mới để thử lại.';
      } finally {
        refresh.disabled = false;
      }
    }
    await load();
  }

  async function selectSection(item, btnEl) {
    Array.from(sidebarNav.children).forEach((b) => b.classList.toggle('active', b === btnEl));
    pageTitle.textContent = item.label;
    pageActions.replaceChildren();
    clearStatus(dashStatus);
    contentEl.replaceChildren();
    await item.render({ container: contentEl, actionsEl: pageActions, statusEl: dashStatus, session: me });
  }

  menu.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `nav-item${idx === 0 ? ' active' : ''}`;
    btn.textContent = item.label;
    btn.addEventListener('click', () => selectSection(item, btn));
    sidebarNav.appendChild(btn);
  });

  if (menu.length > 0) {
    await selectSection(menu[0], sidebarNav.children[0]);
  }
}

setupTabs(
  Array.from(document.querySelectorAll('[role="tab"]')),
  Array.from(document.querySelectorAll('[role="tabpanel"]')),
  authStatus
);
setupPasswordToggles();
wireFormValidation(document.getElementById('login-form'));
wireFormValidation(document.getElementById('register-form'));
bindAuthForms({
  authStatus,
  dashStatus,
  enterWorkspace,
  onLoggedOut: () => {
    workspaceView.hidden = true;
    authView.hidden = false;
    clearStatus(dashStatus);
    setStatus(authStatus, 'success', 'Đã đăng xuất khỏi phiên hiện tại.');
  },
});

getJson('/portal-api/auth/me')
  .then(({ ok, data }) => {
    if (ok && data && data.authenticated) {
      return enterWorkspace(data);
    }
    return null;
  })
  .catch(() => {});
