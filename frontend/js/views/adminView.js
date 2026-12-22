import { getJson, postJson, putJson, setStatus, clearStatus, formatUsd, formatEnum } from '../api.js';
import { openModal } from '../modal.js';
import { makeTag, makeButton, createPanel, createTable } from '../uiTable.js';
import { icon } from '../icons.js';

const roleNames = {
  Admin: 'Quản trị viên',
  'Partnership Manager': 'Quản lý đối tác',
  'Partnership Staff': 'Nhân viên đối tác',
  'Team Operations Staff': 'Vận hành đội',
  'Pending Member': 'Chờ cấp quyền',
  Player: 'Tuyển thủ',
};
const staffRoles = ['Partnership Staff', 'Partnership Manager', 'Team Operations Staff'];
const roleName = label => roleNames[label] || label || '—';
const actionNames = {
  LOGIN: 'Đăng nhập', CHANGE_PASSWORD: 'Đổi mật khẩu',
  REGISTER_PLAYER: 'Đăng ký tuyển thủ', REQUEST_ROLE: 'Yêu cầu cấp quyền',
  REJECT_ROLE_REQUEST: 'Từ chối cấp quyền', ASSIGN_ROLE: 'Cấp vai trò',
  LOCK_USER: 'Khóa tài khoản', UNLOCK_USER: 'Mở khóa tài khoản',
  LOCK_PLAYER_ACCOUNT: 'Khóa tài khoản tuyển thủ', UNLOCK_PLAYER_ACCOUNT: 'Mở khóa tài khoản tuyển thủ',
  UPDATE_USER_TEAM_SCOPES: 'Gán đội phụ trách', UPDATE_OWN_PROFILE: 'Cập nhật hồ sơ cá nhân',
  APPLY_TEAM: 'Ứng tuyển vào đội', WITHDRAW_TEAM_APP: 'Rút đơn gia nhập',
  APPROVE_TEAM_APP: 'Duyệt đơn gia nhập', REJECT_TEAM_APP: 'Từ chối đơn gia nhập',
  ASSIGN_COMPANY_OWNER: 'Giao phụ trách nhà tài trợ', ASSIGN_OPPORTUNITY_OWNER: 'Giao phụ trách cơ hội',
  EVALUATE_OPPORTUNITY: 'Đánh giá cơ hội',
};
const targets = {
  WORKSPACE_MEMBER: 'Thành viên', ROLE_REQUEST: 'Yêu cầu cấp quyền',
  PLAYER_ACCOUNT: 'Tài khoản tuyển thủ', SESSION: 'Phiên đăng nhập',
  TEAM_APPLICATION: 'Đơn gia nhập', TEAM: 'Đội tuyển', PLAYER: 'Tuyển thủ',
  COMPANY: 'Nhà tài trợ', PERSON: 'Liên hệ', OPPORTUNITY: 'Cơ hội',
};
const requestStates = { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã từ chối' };

function actionName(log) {
  if (actionNames[log.action]) return actionNames[log.action];
  const verb = { CREATE: 'Thêm', UPDATE: 'Cập nhật', DELETE: 'Xóa' }[log.action.split('_')[0]];
  return verb && targets[log.target_type] ? `${verb} ${targets[log.target_type].toLowerCase()}` : log.action;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function symbol(name, tone = 'blue') {
  const badge = el('span', `adm-icon adm-${tone}`);
  badge.setAttribute('aria-hidden', 'true');
  badge.append(icon(name));
  return badge;
}

function link(label, navigate, id) {
  const button = makeButton(label, 'adm-link', () => navigate(id));
  button.append(icon('arrow'));
  return button;
}

function timeLabel(timestamp, compact = false) {
  const date = new Date(timestamp);
  if (!timestamp || Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('vi-VN', {
    day: '2-digit', month: '2-digit', year: compact ? undefined : 'numeric',
    hour: '2-digit', minute: '2-digit', second: compact ? undefined : '2-digit',
  });
}

function identity(name, email) {
  const group = el('div', 'adm-identity');
  const text = el('div', 'adm-text');
  const display = name || email || '—';
  const words = display.trim().split(/\s+/);
  const letters = words.length > 1 ? words[0][0] + words.at(-1)[0] : display.slice(0, 2);
  const avatar = el('span', 'adm-avatar');
  // Keep decorative initials out of the table's search and sort values.
  avatar.dataset.initials = letters.toLocaleUpperCase('vi-VN');
  avatar.setAttribute('aria-hidden', 'true');
  text.append(el('strong', '', display));
  if (email && email !== display) text.append(el('small', '', email));
  group.append(avatar, text);
  return group;
}

async function renderAdmin(ctx, build) {
  const { container, statusEl, actionsEl } = ctx;
  const root = el('div', 'adm-root');
  const refresh = makeButton('Làm mới', 'btn-sm', () => load());
  actionsEl.replaceChildren(refresh);
  container.replaceChildren(root);
  async function load(message) {
    if (!container.contains(root)) return;
    clearStatus(statusEl);
    refresh.disabled = true;
    root.setAttribute('aria-busy', 'true');
    root.replaceChildren(el('div', 'adm-note', 'Đang tải dữ liệu…'));
    try {
      const { ok, data } = await getJson('/portal-api/admin/data');
      if (!container.contains(root)) return;
      if (!ok || !data.summary) {
        setStatus(statusEl, 'error', data.error || 'Không thể tải dữ liệu quản trị.');
        root.replaceChildren();
        return;
      }
      if (message) setStatus(statusEl, 'success', message);
      root.replaceChildren();
      await build(root, data, load);
    } catch {
      if (container.contains(root)) {
        setStatus(statusEl, 'error', 'Không tải được dữ liệu quản trị. Hãy thử làm mới.');
        root.replaceChildren();
      }
    } finally {
      refresh.disabled = false;
      root.removeAttribute('aria-busy');
    }
  }
  await load();
}

function metrics(summary, navigate) {
  const stats = el('section', 'adm-metrics');
  stats.setAttribute('aria-label', 'Quy mô tổ chức');
  for (const [title, value, name, tone, id] of [
    ['Đội tuyển', summary.teams, 'team', 'blue', 'adm-teams'],
    ['Tuyển thủ', summary.players, 'player', 'purple', 'adm-players'],
    ['Nhà tài trợ', summary.companies, 'building', 'teal', 'adm-companies'],
    ['Cơ hội hợp tác', summary.opportunities, 'briefcase', 'amber', 'adm-pipeline'],
  ]) {
    const card = makeButton('', 'adm-metric', () => navigate(id));
    const label = el('span', 'adm-metric-label', title);
    label.append(el('strong', '', value.toLocaleString('vi-VN')));
    card.append(symbol(name, tone), label, icon('arrow'));
    stats.append(card);
  }
  return stats;
}

function task(title, value, name, tone, navigate, id) {
  const alert = { 'adm-users': 'ROLE_REQUESTS', 'adm-apps': 'TEAM_APPLICATIONS', reports: 'EXPIRING_SPONSORSHIPS' }[id];
  const row = makeButton('', 'adm-task', () => navigate(id, { alert }));
  row.append(symbol(name, tone), el('span', '', title),
    el('strong', value ? 'adm-count' : 'adm-count adm-zero', value), icon('arrow'));
  return row;
}

const svgNS = 'http://www.w3.org/2000/svg';

function pipeline(panel, rows) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const chart = document.createElementNS(svgNS, 'svg');
  chart.setAttribute('viewBox', '0 0 100 8');
  chart.setAttribute('preserveAspectRatio', 'none');
  chart.setAttribute('aria-hidden', 'true');
  chart.classList.add('adm-strip');
  const legend = el('ul', 'adm-legend');
  let start = 0;
  for (const row of rows) {
    const width = total ? row.count * 100 / total : 0;
    const rect = document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', start);
    rect.setAttribute('width', width);
    rect.setAttribute('height', '8');
    rect.setAttribute('class', 'adm-stage-' + row.stage);
    chart.append(rect);
    start += width;
    const item = el('li', 'adm-stage-' + row.stage);
    item.append(el('span', '', row.label), el('strong', '', row.count));
    legend.append(item);
  }
  panel.replaceChildren(chart, legend);
}

function activity(logs, navigate) {
  const panel = createPanel({ title: 'Hoạt động gần đây', actions: [link('Xem nhật ký', navigate, 'adm-audit')] });
  const list = el('ol', 'adm-activity');
  for (const log of logs.slice(0, 5)) {
    const row = el('li');
    const title = el('div', 'adm-text');
    const subject = log.details?.name || log.details?.nickname || log.details?.teamName || log.details?.targetEmail;
    title.append(el('strong', '', actionName(log) + (subject ? ` · ${subject}` : '')),
      el('small', '', log.actor_email));
    const time = el('time', '', timeLabel(log.created_at, true));
    time.dateTime = log.created_at;
    time.title = timeLabel(log.created_at);
    row.append(title, time);
    list.append(row);
  }
  panel.body.append(list.childElementCount ? list : el('p', 'adm-note', 'Chưa có hoạt động nào.'));
  return panel.card;
}

function teamSummary(teams, session, navigate) {
  const panel = createPanel({ title: 'Đội tuyển theo bộ môn', actions: [link('Xem đội', navigate, 'adm-teams')] });
  const counts = new Map();
  for (const team of teams) {
    const game = formatEnum(session.enumOptions?.gameTitle, team.gameTitle || 'Chưa phân loại');
    counts.set(game, (counts.get(game) || 0) + 1);
  }
  const list = el('ul', 'adm-games');
  for (const [name, count] of [...counts].sort((a, b) => b[1] - a[1])) {
    const row = el('li');
    const bar = el('progress');
    bar.max = teams.length;
    bar.value = count;
    bar.setAttribute('aria-label', name);
    row.append(el('span', '', name), el('strong', '', `${count} đội`), bar);
    list.append(row);
  }
  panel.body.append(list.childElementCount ? list : el('p', 'adm-note', 'Chưa có đội tuyển nào.'));
  return panel.card;
}

export function renderAdminOverview(ctx) {
  const { navigate, session } = ctx;
  return renderAdmin(ctx, async (root, data) => {
    const { summary, teams, auditLogs } = data;
    const sponsor = createPanel({ title: 'Tài trợ đã ký', actions: [link('Báo cáo', navigate, 'reports')] });
    const amount = el('div', 'adm-revenue');
    amount.append(el('strong', '', formatUsd(summary.signedRevenueUsd)), el('span', '', 'USD'));
    const chart = el('div', 'adm-chart', 'Đang tải phân bổ cơ hội…');
    sponsor.body.append(amount, el('p', 'adm-subtitle', 'Số cơ hội theo giai đoạn'), chart);
    const queue = createPanel({ title: 'Việc cần xử lý', actions: [link('Thông báo', navigate, 'alerts')] });
    queue.body.classList.add('adm-queue');
    queue.body.append(
      task('Yêu cầu cấp quyền', summary.pendingRoles, 'shield', 'blue', navigate, 'adm-users'),
      task('Đơn gia nhập đội', summary.pendingApps, 'users', 'purple', navigate, 'adm-apps'),
    );
    const dashboard = el('div', 'adm-dashboard');
    dashboard.append(sponsor.card, queue.card, activity(auditLogs, navigate), teamSummary(teams, session, navigate));
    root.append(metrics(summary, navigate), dashboard);

    // A reports outage should not prevent administrative tasks.
    try {
      const report = await getJson('/portal-api/reports');
      if (!report.ok || !Array.isArray(report.data.pipelineSummary)) throw new Error();
      pipeline(chart, report.data.pipelineSummary);
      queue.body.append(task('Tài trợ hết hạn trong 30 ngày', report.data.summary.expiringCount,
        'calendar', 'amber', navigate, 'reports'));
    } catch {
      chart.replaceChildren(el('span', 'adm-note', 'Chưa tải được số liệu chi tiết. Hãy làm mới để thử lại.'));
    }
  });
}

// Keep writes in a single modal. The shared form disables submission while saving.
function change({ title, fields = [], submitLabel, send, reload }) {
  openModal({
    title, fields, submitLabel,
    onSubmit: async (values, showErr) => {
      const result = await send(values);
      if (!result.ok) {
        showErr(result.data.error || 'Không thể lưu thay đổi. Hãy kiểm tra lại dữ liệu.');
        return false;
      }
      await reload(result.data.message || 'Đã lưu thay đổi.');
    },
  });
}

function editRole(record, roles, reload, isRequest = false) {
  const selected = isRequest ? record.requested_role_label : record.current_role;
  const available = roles.filter(r => !isRequest || staffRoles.includes(r.label));
  const options = available.map(r => ({ value: r.label, label: roleName(r.label) }));
  if (!options.some(o => o.value === selected)) options.unshift({ value: '', label: 'Chọn vai trò' });
  change({
    title: `${isRequest ? 'Duyệt yêu cầu của' : 'Đổi vai trò cho'} ${record.email}`,
    fields: [{
      name: 'roleLabel', type: 'select', required: true, options, value: selected,
      label: isRequest ? 'Vai trò được cấp' : 'Vai trò mới (thành viên sẽ cần đăng nhập lại)',
    }],
    submitLabel: isRequest ? 'Duyệt và cấp quyền' : 'Lưu vai trò',
    send: values => postJson('/portal-api/admin/decide', {
      ...(isRequest ? { requestId: record.id } : { memberId: record.member_id }),
      action: 'APPROVE', roleLabel: values.roleLabel,
    }),
    reload,
  });
}

function statusButton(account, player, reload) {
  const lock = account.is_active;
  const id = player ? account.id : account.member_id;
  const verb = lock ? 'Khóa' : 'Mở khóa';
  const button = makeButton(verb, lock ? 'btn-sm danger' : 'btn-sm success', () => change({
    title: `${verb} tài khoản ${account.email}?`,
    fields: player ? [] : [{
      type: 'textarea', name: 'notes', maxLength: 300, label: 'Ghi chú nội bộ (tối đa 300 ký tự)',
    }],
    submitLabel: lock ? 'Khóa và đăng xuất' : 'Mở khóa',
    send: values => postJson(`/portal-api/admin/${player ? 'player-accounts' : 'users'}/${id}/status`, {
      isActive: !lock, ...(player ? {} : { notes: (values.notes || '').trim().slice(0, 300) }),
    }),
    reload,
  }));
  button.setAttribute('aria-label', `${verb} tài khoản ${account.email}`);
  return button;
}

function editTeams(member, teams, session, reload) {
  change({
    title: `Gán đội phụ trách cho ${member.email}`,
    fields: [{
      name: 'teamIds', label: 'Bỏ chọn tất cả để gỡ toàn bộ đội đã gán', type: 'checkboxes',
      value: member.assigned_team_ids,
      options: teams.map(t => ({
        value: t.id, label: t.name + (t.gameTitle ? ` (${formatEnum(session.enumOptions?.gameTitle, t.gameTitle)})` : ''),
      })),
    }],
    submitLabel: 'Lưu phạm vi',
    send: values => putJson(`/portal-api/admin/users/${member.member_id}/scopes`, { teamIds: values.teamIds || [] }),
    reload,
  });
}

function requestsTable(data, session, reload, filter) {
  const rows = data.requests.filter(r => !filter || r.status === filter).map(r => {
    const tag = makeTag(requestStates[r.status] || r.status,
      r.status === 'PENDING' ? 'yellow' : r.status === 'APPROVED' ? 'green' : 'red');
    const buttons = el('div', 'inline-actions');
    if (r.status !== 'PENDING') {
      buttons.append(el('span', 'adm-note', r.reviewed_by || 'Đã xử lý'));
    } else if (!r.workspace_member_id || r.workspace_member_id === session.memberId) {
      buttons.append(el('span', 'adm-note', !r.workspace_member_id ? 'Chưa liên kết tài khoản' : 'Tài khoản của bạn'));
    } else {
      buttons.append(
        makeButton('Duyệt', 'btn-sm primary', () => editRole(r, data.roles, reload, true)),
        makeButton('Từ chối', 'btn-sm danger', () => change({
          title: `Từ chối yêu cầu cấp quyền của ${r.email}?`,
          submitLabel: 'Từ chối yêu cầu',
          send: () => postJson('/portal-api/admin/decide', { requestId: r.id, action: 'REJECT' }),
          reload,
        })),
      );
    }
    return [identity(r.full_name, r.email), roleName(r.requested_role_label), timeLabel(r.created_at), tag, buttons];
  });
  return createTable(['Người đăng ký', 'Vai trò đề nghị', 'Ngày gửi', 'Trạng thái', 'Xử lý'], rows,
    'Không có yêu cầu cấp quyền phù hợp.');
}

function accountStatus(active) {
  return active ? makeTag('Đang mở', 'green') : makeTag('Đã khóa', 'red');
}

function membersTable(data, session, reload, filter) {
  const teams = new Map(data.teams.map(t => [t.id, t.name]));
  const blocked = new Set(data.requests.filter(r => r.status !== 'APPROVED').map(r => r.workspace_member_id));
  const rows = data.members.filter(m => !filter || m.current_role === filter).map(m => {
    const name = [m.first_name, m.last_name].filter(Boolean).join(' ');
    const admin = m.current_role === 'Admin';
    const scope = admin ? 'Toàn hệ thống' :
      m.assigned_team_ids.map(id => teams.get(id) || 'Đội đã xóa').join(', ') || 'Chưa gán đội';
    const actions = el('div', 'inline-actions');
    if (m.member_id === session.memberId) {
      actions.append(makeTag('Bạn', 'blue'));
    } else {
      if (!blocked.has(m.member_id)) {
        actions.append(makeButton('Vai trò', 'btn-sm', () => editRole(m, data.roles, reload)));
      }
      if (!admin && data.teams.length) {
        actions.append(makeButton('Gán đội', 'btn-sm', () => editTeams(m, data.teams, session, reload)));
      }
      if (!admin || !m.is_active) actions.append(statusButton(m, false, reload));
    }
    return [identity(name, m.email), roleName(m.current_role), el('span', 'adm-scope', scope),
      accountStatus(m.is_active), actions];
  });
  return createTable(['Thành viên', 'Vai trò', 'Phạm vi', 'Tài khoản', 'Thao tác'], rows, 'Không có thành viên phù hợp.');
}

function playersTable(data, reload, filter) {
  const rows = data.playerAccounts.filter(p => !filter || String(p.is_active) === filter).map(p => [
    identity(p.nickname || p.full_name, p.email), p.full_name, p.team_name || 'Chưa có đội',
    accountStatus(p.is_active),
    p.nickname ? statusButton(p, true, reload) : el('span', 'adm-note', 'Hồ sơ không còn khả dụng'),
  ]);
  return createTable(['Tuyển thủ', 'Họ tên', 'Đội tuyển', 'Tài khoản', 'Thao tác'], rows, 'Không có tài khoản tuyển thủ phù hợp.');
}

function filterSelect(title, options, value, onChange) {
  const select = el('select', 'inline-select');
  select.setAttribute('aria-label', title);
  for (const [key, label] of [['', title], ...options]) {
    const option = el('option', '', label);
    option.value = key;
    option.selected = key === value;
    select.append(option);
  }
  select.addEventListener('change', () => onChange(select.value));
  return select;
}

export function renderAdminUsers(ctx) {
  const pending = ctx.preset?.alert === 'ROLE_REQUESTS';
  let active = pending ? 'requests' : null;
  const filters = pending ? { requests: 'PENDING' } : {};
  return renderAdmin(ctx, (root, data, reload) => {
    const { session } = ctx;
    const count = data.summary.pendingRoles;
    active ||= count ? 'requests' : 'members';
    const views = {
      members: {
        name: 'Thành viên', count: data.members.length, title: 'Vai trò và phạm vi đội tuyển',
        filter: 'Tất cả vai trò', options: [...new Set(data.members.map(m => m.current_role))].map(r => [r, roleName(r)]),
        render: value => membersTable(data, session, reload, value),
      },
      players: {
        name: 'Tuyển thủ', count: data.playerAccounts.length, title: 'Tài khoản tuyển thủ',
        filter: 'Mọi trạng thái', options: [['true', 'Đang mở'], ['false', 'Đã khóa']],
        render: value => playersTable(data, reload, value),
      },
      requests: {
        name: 'Yêu cầu', count, title: 'Yêu cầu cấp quyền', filter: 'Mọi trạng thái',
        options: Object.entries(requestStates), render: value => requestsTable(data, session, reload, value),
      },
    };
    const tabs = el('div', 'adm-switch');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Loại tài khoản');
    const content = el('div');
    function display() {
      for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.view === active));
      const view = views[active];
      const select = filterSelect(view.filter, view.options, filters[active], value => {
        filters[active] = value;
        table.replaceChildren(view.render(value));
      });
      const panel = createPanel({ title: view.title, actions: [select] });
      const table = el('div');
      if (active === 'requests') {
        panel.body.append(el('p', 'adm-caption', `${count} yêu cầu chờ duyệt. Hiển thị tối đa 50 yêu cầu, ưu tiên yêu cầu chờ duyệt.`));
      }
      table.append(view.render(filters[active]));
      panel.body.append(table);
      content.replaceChildren(panel.card);
    }
    for (const [id, view] of Object.entries(views)) {
      const button = makeButton(view.name, '', () => { active = id; display(); });
      button.dataset.view = id;
      button.append(el('span', '', id === 'requests' ? `${view.count} chờ duyệt` : view.count));
      tabs.append(button);
    }
    root.append(tabs, content);
    display();
  });
}

function logDetails(log) {
  const detail = el('details', 'adm-log');
  detail.append(el('summary', '', 'Xem chi tiết'));
  const values = el('dl');
  const entries = [
    ['Mã thao tác', log.action], ['Mã đối tượng', log.target_id],
    ...Object.entries(log.details || {}),
  ];
  const labels = {
    name: 'Tên', nickname: 'Biệt danh', teamName: 'Đội tuyển', targetEmail: 'Tài khoản',
    roleLabel: 'Vai trò', requestedRole: 'Vai trò đề nghị', teamCount: 'Số đội',
    teamId: 'Mã đội', teamIds: 'Các đội', playerId: 'Mã tuyển thủ', memberId: 'Mã thành viên',
    isActive: 'Đang mở', ownerId: 'Mã người phụ trách', amountUsd: 'Giá trị (USD)', reason: 'Lý do',
    stage: 'Giai đoạn', action: 'Thao tác', evaluationStatus: 'Đánh giá', evaluationScore: 'Điểm',
  };
  for (const [key, value] of entries) {
    if (value == null) continue;
    const text = typeof value === 'boolean' ? (value ? 'Có' : 'Không') :
      Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value);
    values.append(el('dt', '', labels[key] || key), el('dd', '', text || '—'));
  }
  detail.append(values);
  return detail;
}

export function renderAdminAudit(ctx) {
  return renderAdmin(ctx, (root, data) => {
    const logs = data.auditLogs;
    const options = [...new Set(logs.map(l => l.target_type))].map(type => [type, targets[type] || type]);
    const select = filterSelect('Tất cả đối tượng', options, '', display);
    const panel = createPanel({ title: 'Lịch sử thao tác', actions: [select] });
    const table = el('div');
    panel.body.append(el('p', 'adm-caption', 'Tìm kiếm và lọc trong 40 hoạt động gần nhất. Thời gian theo múi giờ trên thiết bị.'), table);
    function display(type) {
      const rows = logs.filter(log => !type || log.target_type === type).map(log => [
        timeLabel(log.created_at), identity(roleName(log.actor_role), log.actor_email),
        actionName(log), targets[log.target_type] || log.target_type, logDetails(log),
      ]);
      table.replaceChildren(createTable(['Thời gian', 'Người thực hiện', 'Thao tác', 'Đối tượng', 'Chi tiết'],
        rows, 'Không có hoạt động phù hợp.'));
    }
    display();
    root.append(panel.card);
  });
}
