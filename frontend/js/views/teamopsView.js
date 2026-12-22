import { getJson, postJson, patchJson, delJson, setStatus, formatEnum, formatDate as dateText } from '../api.js';
import { openModal } from '../modal.js';
import { icon } from '../icons.js';
import { contractActions } from './contracts.js';
import { normalizeText as normalize, makeTag, makeButton, createTable } from '../uiTable.js';

const teamStatus = { ACTIVE: 'Hoạt động', RECRUITING: 'Đang tuyển', INACTIVE: 'Tạm ngừng' };
const contractStatus = { ACTIVE: 'Còn hiệu lực', UNSIGNED: 'Chưa ký', EXPIRED: 'Hết hạn', TERMINATED: 'Đã chấm dứt' };
const applicationStatus = { PENDING: 'Chờ duyệt', APPROVED: 'Đã nhận', REJECTED: 'Từ chối', WITHDRAWN: 'Đã rút', CANCELLED: 'Đã hủy' };
const colors = {
  ACTIVE: 'green', RECRUITING: 'blue', EXPIRED: 'red', TERMINATED: 'gray', UNSIGNED: 'gray',
  APPROVED: 'green', REJECTED: 'red', PENDING: 'yellow', EXPIRING: 'yellow',
};
const canReceive = team => ['ACTIVE', 'RECRUITING'].includes(team.teamStatus);
const teamOptions = teams => teams.map(t => ({ value: t.id, label: t.name }));
const teamTag = t => makeTag(teamStatus[t.teamStatus] || 'Chưa xác định', colors[t.teamStatus]);

function node(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text != null) element.textContent = text;
  return element;
}

function action(text, glyph, handler, cls = 'btn-sm') {
  const button = makeButton(text, cls, handler);
  button.prepend(icon(glyph));
  return button;
}

function stack(first, second) {
  const box = node('div', 'ops-stack');
  box.append(first || '—');
  if (second) box.append(node('small', '', second));
  return box;
}

function identity(name, secondary, shield = false) {
  const group = node('div', 'ops-identity');
  const words = (name || '').trim().split(/\s+/);
  const initials = words.length > 1 ? words[0][0] + words.at(-1)[0] : words[0].slice(0, 2);
  const tone = Array.from(name || '').reduce((sum, ch) => sum + ch.codePointAt(0), 0) % 5;
  const badge = node('span', `ops-mark ops-tone-${tone}${shield ? ' ops-crest' : ''}`, initials.toUpperCase() || '?');
  badge.setAttribute('aria-hidden', 'true');
  group.append(badge, stack(node('strong', '', name || 'Chưa có tên'), secondary));
  return group;
}

function visitTeam(ctx, team, view) {
  const prefix = { Admin: 'adm', 'Team Operations Staff': 'ops', 'Partnership Manager': 'mgr' }[ctx.session.roleLabel];
  ctx.navigate(`${prefix}-${view}`, { teamId: team.id });
}

function initialFilter(ctx, view) {
  const { teamId, alert } = ctx.preset || {};
  const pending = view === 'apps' && (teamId || alert === 'TEAM_APPLICATIONS');
  return { scope: teamId || '', status: pending ? 'PENDING' : alert === 'EXPIRING_CONTRACTS' ? 'EXPIRING' : '' };
}

function directory({ records, state, statuses, matches, scope, choices, placeholder, searchable, empty, render, extra, note }) {
  const root = node('section', 'ops-directory');
  const tabs = node('div', 'ops-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Lọc theo trạng thái');
  const tools = node('div', 'ops-tools');
  const query = node('label', 'ops-search');
  const search = node('input');
  search.type = 'search';
  search.value = state.query || '';
  search.placeholder = placeholder;
  search.setAttribute('aria-label', placeholder);
  query.append(icon('search'), search);
  const select = node('select');
  select.setAttribute('aria-label', choices.label);
  select.add(new Option(choices.label, ''));
  for (const option of choices.options) select.add(new Option(option.label, option.value));
  select.value = state.scope || '';
  if (select.selectedIndex === -1) select.value = '';
  const reset = action('Xóa bộ lọc', 'close', () => {
    select.value = search.value = state.status = '';
    refresh();
    search.focus();
  }, 'ops-reset');
  const live = node('span', 'ops-count');
  live.setAttribute('role', 'status');
  tools.append(query, select, reset, live);
  if (extra) tools.append(extra(refresh));
  const result = node('div', 'ops-results');
  root.append(tabs, tools);
  if (note) root.append(node('p', 'ops-note', note));
  root.append(result);
  const buttons = Object.entries({ '': 'Tất cả', ...statuses }).map(([code, label]) => {
    const button = makeButton(label, 'ops-tab', () => {
      state.status = code;
      refresh();
    });
    const count = node('span');
    button.append(count);
    tabs.append(button);
    return { button, count, code };
  });
  const indexed = records.map(item => ({ item, text: normalize(searchable(item).join(' ')) }));
  function refresh() {
    state.scope = select.value;
    state.query = search.value;
    const term = normalize(search.value);
    const scoped = indexed.filter(({ item, text }) => (!state.scope || scope(item) === state.scope) && text.includes(term));
    let shown = scoped;
    for (const { code, button, count } of buttons) {
      const subset = code ? scoped.filter(({ item }) => matches(item, code)) : scoped;
      const selected = code === (state.status || '');
      button.setAttribute('aria-pressed', String(selected));
      count.textContent = subset.length;
      if (selected) shown = subset;
    }
    reset.hidden = !term && !state.scope && !state.status;
    live.textContent = `${shown.length} / ${records.length} kết quả`;
    if (!shown.length) {
      const message = node('div', 'ops-empty');
      message.append(icon(records.length ? 'search' : 'team'), node('strong', '', records.length ? 'Không có kết quả phù hợp' : empty));
      if (records.length) message.append(node('span', '', 'Hãy thử từ khóa khác hoặc xóa bộ lọc.'));
      result.replaceChildren(message);
    } else {
      result.replaceChildren(render(shown.map(({ item }) => item)));
    }
  }
  search.addEventListener('input', refresh);
  select.addEventListener('change', refresh);
  refresh();
  return root;
}

function table(headers, rows) {
  const wrap = node('div', 'ops-table');
  wrap.append(createTable(headers, rows, 'Chưa có dữ liệu.', { search: false }));
  return wrap;
}

async function save(request, ctx, reload, showError) {
  const { ok, data } = await request;
  if (!ok) {
    showError(data.error || 'Không thể lưu thay đổi. Vui lòng thử lại.');
    return false;
  }
  setStatus(ctx.statusEl, 'success', data.message || 'Đã lưu thay đổi.');
  try {
    await reload();
  } catch {
    setStatus(ctx.statusEl, 'error', 'Đã lưu thay đổi. Vui lòng tải lại trang để cập nhật danh sách.');
  }
}

function openConfirmation({ description, ...form }) {
  openModal(form);
  if (description) document.getElementById('modal-fields').prepend(node('p', 'ops-note', description));
}

function confirmRemoval(kind, name, id, ctx, reload) {
  const team = kind === 'teams';
  openConfirmation({
    title: `Xóa ${team ? 'đội' : 'hồ sơ'} ${name}?`,
    description: team
      ? 'Các đơn đang chờ sẽ bị từ chối và quyền phụ trách đội sẽ được gỡ.'
      : 'Tài khoản liên kết sẽ bị khóa, phiên đăng nhập bị thu hồi và các đơn đang chờ sẽ bị hủy.',
    submitLabel: team ? 'Xóa đội' : 'Xóa hồ sơ', danger: true, fields: [],
    onSubmit: (_, showError) => save(delJson(`/portal-api/${kind}/${id}`), ctx, reload, showError),
  });
}

export async function renderTeamsSection(ctx, state = {}) {
  const { container, actionsEl, statusEl, session } = ctx;
  const { ok, data } = await getJson('/portal-api/teams');
  if (!ok) return setStatus(statusEl, 'error', data.error || 'Không tải được đội tuyển.');
  const { teams, canEdit } = data;
  const enums = session.enumOptions || {};
  const game = team => formatEnum(enums.gameTitle, team.gameTitle);
  const reload = () => renderTeamsSection(ctx, state);
  actionsEl.replaceChildren();
  if (canEdit) actionsEl.append(action('Tạo đội tuyển', 'plus', () => editTeam(null), 'primary-btn compact'));

  function editTeam(team) {
    openModal({
      title: team ? `Chỉnh sửa ${team.name}` : 'Tạo đội tuyển',
      submitLabel: team ? 'Lưu thay đổi' : 'Tạo đội tuyển',
      fields: [
        { name: 'name', label: 'Tên đội tuyển', value: team?.name, required: true },
        { name: 'gameTitle', label: 'Bộ môn', type: 'select', value: team?.gameTitle || 'LIEN_MINH', options: enums.gameTitle || [], required: true },
        { name: 'teamManager', label: 'Quản lý đội', value: team?.teamManager },
        { name: 'teamStatus', label: 'Trạng thái', type: 'select', value: team?.teamStatus || 'RECRUITING',
          options: Object.entries(teamStatus).map(([value, label]) => ({ value, label })), required: true },
        { name: 'contactEmail', label: 'Email liên hệ', type: 'email', value: team?.contactEmail },
        { name: 'contactPhone', label: 'Số điện thoại', type: 'tel', value: team?.contactPhone },
      ],
      onSubmit(values, showError) {
        if (values.name.trim().length < 2) { showError('Tên đội cần ít nhất 2 ký tự.'); return false; }
        const request = team ? patchJson(`/portal-api/teams/${team.id}`, values) : postJson('/portal-api/teams', values);
        return save(request, ctx, reload, showError);
      },
    });
  }

  function teamActions(team) {
    const row = node('div', 'ops-actions');
    const roster = action('Đội hình', 'users', () => visitTeam(ctx, team, 'players'), 'btn-sm primary');
    roster.setAttribute('aria-label', `Xem đội hình ${team.name}`);
    row.append(roster);
    if (canEdit) {
      const edit = action('Sửa', 'edit', () => editTeam(team));
      edit.setAttribute('aria-label', `Sửa đội ${team.name}`);
      const remove = makeButton('Xóa', 'btn-sm danger', () => confirmRemoval('teams', team.name, team.id, ctx, reload));
      remove.setAttribute('aria-label', `Xóa đội ${team.name}`);
      remove.disabled = team.player_count > 0;
      if (remove.disabled) remove.title = 'Chuyển hoặc gỡ hết tuyển thủ trước khi xóa đội.';
      row.append(edit, remove);
    }
    return row;
  }

  function applications(team) {
    const label = `${team.pending_app_count || 0} đơn chờ`;
    if (!canEdit) return node('span', '', label);
    const button = makeButton(label, 'ops-link', () => visitTeam(ctx, team, 'apps'));
    button.setAttribute('aria-label', `Xem đơn chờ của ${team.name}`);
    return button;
  }

  function card(team) {
    const article = node('article', 'ops-team');
    const head = node('header');
    head.append(identity(team.name, game(team), true), teamTag(team));
    const contact = node('div', 'ops-team-contact');
    contact.append(
      stack(team.teamManager || 'Chưa có quản lý', [team.contactEmail, team.contactPhone].filter(Boolean).join(' · ') || 'Chưa có thông tin liên hệ')
    );
    const metrics = node('div', 'ops-metrics');
    metrics.append(
      stack(node('strong', '', team.player_count), 'Tuyển thủ'),
      stack(node('strong', '', team.active_player_count), 'HĐ hiệu lực'),
      stack(applications(team), 'Gia nhập')
    );
    article.append(head, contact, metrics, teamActions(team));
    return article;
  }

  function viewSwitch(refresh) {
    const group = node('div', 'ops-views');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Kiểu hiển thị');
    for (const [key, label] of [['cards', 'Thẻ'], ['list', 'Danh sách']]) {
      const button = action(label, key === 'cards' ? 'grid' : 'list', () => {
        state.view = key;
        for (const item of group.children) item.setAttribute('aria-pressed', String(item === button));
        refresh();
      }, '');
      button.setAttribute('aria-pressed', String(key === (state.view || 'cards')));
      group.append(button);
    }
    return group;
  }

  container.replaceChildren(directory({
    records: teams, state, statuses: teamStatus, matches: (t, code) => t.teamStatus === code,
    choices: { label: 'Tất cả bộ môn', options: enums.gameTitle || [] }, scope: t => t.gameTitle,
    placeholder: 'Tìm đội, quản lý, liên hệ…', searchable: t => [t.name, t.teamManager, t.contactEmail, t.contactPhone, game(t)],
    empty: 'Chưa có đội tuyển trong phạm vi phụ trách.', extra: viewSwitch,
    render(items) {
      if (state.view === 'list') {
        return table(['Đội tuyển', 'Trạng thái', 'Quản lý / Liên hệ', 'Tuyển thủ', 'Gia nhập', 'Thao tác'], items.map(t => [
          identity(t.name, game(t), true), teamTag(t), stack(t.teamManager, [t.contactEmail, t.contactPhone].filter(Boolean).join(' · ')),
          stack(String(t.player_count), `${t.active_player_count} HĐ hiệu lực`), applications(t), teamActions(t),
        ]));
      }
      const grid = node('div', 'ops-grid');
      grid.append(...items.map(card));
      return grid;
    },
  }));
}

function daysUntilExpiry(player) {
  if (player.contractStatus !== 'ACTIVE' || !player.contractEndDate) return null;
  const remaining = (Date.parse(player.contractEndDate) - Date.parse(new Date().toISOString().slice(0, 10))) / 86400000;
  return remaining >= 0 && remaining <= 30 ? remaining : null;
}

function contractInfo(player) {
  const status = player.contractStatus || 'UNSIGNED';
  const days = daysUntilExpiry(player);
  const label = days === null ? contractStatus[status] || status : days ? `Còn ${days} ngày` : 'Hết hạn hôm nay';
  const dates = player.contractStartDate || player.contractEndDate
    ? `${dateText(player.contractStartDate)} – ${dateText(player.contractEndDate)}` : '';
  return stack(makeTag(label, colors[days === null ? status : 'EXPIRING']), dates);
}

function editPlayer(player, teams, selectedTeam, ctx, reload) {
  const admin = ctx.session.roleLabel === 'Admin';
  const options = teamOptions(teams);
  options.unshift({ value: '', label: admin ? 'Tự do (chưa có đội)' : 'Chọn đội tuyển' });
  const latestBirthDate = new Date();
  latestBirthDate.setUTCFullYear(latestBirthDate.getUTCFullYear() - 14);
  openModal({
    title: player ? `Hồ sơ ${player.nickname || player.name}` : 'Thêm tuyển thủ',
    submitLabel: player ? 'Lưu thay đổi' : 'Thêm tuyển thủ',
    fields: [
      { name: 'name', label: 'Họ và tên', value: player?.name, required: true },
      { name: 'nickname', label: 'Tên thi đấu (IGN)', value: player?.nickname, required: true },
      { name: 'inGameRole', label: 'Vị trí thi đấu', value: player?.inGameRole },
      ...(!player ? [{ name: 'teamId', label: 'Đội tuyển', type: 'select', options, required: !admin,
        value: teams.some(t => t.id === selectedTeam) ? selectedTeam : '' }] : []),
      { name: 'email', label: 'Email', type: 'email', value: player?.email },
      { name: 'phone', label: 'Số điện thoại', type: 'tel', value: player?.phone },
      { name: 'dateOfBirth', label: 'Ngày sinh (từ 14 tuổi)', type: 'date', value: player?.dateOfBirth, max: latestBirthDate.toISOString().slice(0, 10) },
    ],
    onSubmit(values, showError) {
      if (values.name.trim().length < 2 || !values.nickname.trim()) {
        showError('Nhập họ tên ít nhất 2 ký tự và tên thi đấu.');
        return false;
      }
      const request = player ? patchJson(`/portal-api/players/${player.id}`, values) : postJson('/portal-api/players', values);
      return save(request, ctx, reload, showError);
    },
  });
}

function playerDetails(player, teams, canEdit, ctx, reload) {
  const dialog = node('dialog', 'twenty-dialog ops-profile');
  dialog.setAttribute('aria-label', `Hồ sơ ${player.name}`);
  const header = node('div', 'dialog-head');
  const close = action('', 'close', () => dialog.close(), 'icon-btn');
  close.setAttribute('aria-label', 'Đóng hồ sơ');
  header.append(identity(player.nickname || player.name, player.name), close);
  const body = node('div', 'dialog-body ops-profile-body');
  const details = node('dl', 'ops-facts');
  for (const [label, value] of [
    ['Đội tuyển', player.team_name || 'Tự do'], ['Vị trí', player.inGameRole],
    ['Email', player.email], ['Số điện thoại', player.phone],
    ['Ngày sinh', dateText(player.dateOfBirth)], ['Hợp đồng', contractInfo(player)],
  ]) {
    const fact = node('div');
    const dd = node('dd');
    dd.append(value || '—');
    fact.append(node('dt', '', label), dd);
    details.append(fact);
  }
  body.append(details);
  dialog.append(header, body);
  if (canEdit) {
    const refresh = async () => { dialog.close(); await reload(); };
    const feedback = node('div');
    feedback.setAttribute('role', 'alert');
    feedback.hidden = true;
    const controls = contractActions(player, teams, feedback, async () => {
      setStatus(ctx.statusEl, 'success', feedback.textContent || 'Đã cập nhật tuyển thủ.');
      await refresh();
    });
    controls.open = true;
    body.append(controls, feedback);
    if (player.teamId && !teams.some(t => t.id === player.teamId && canReceive(t))) {
      body.append(node('p', 'ops-note', 'Đội đang tạm ngừng hoạt động nên chưa thể ký hoặc gia hạn hợp đồng.'));
    }
    if (player.contractStatus === 'ACTIVE') {
      body.append(node('p', 'ops-note', 'Cần chấm dứt hợp đồng trước khi chuyển hoặc rời đội.'));
    }
    const footer = node('div', 'dialog-foot');
    footer.append(
      makeButton('Xóa hồ sơ', 'btn-sm danger', () => confirmRemoval('players', player.nickname || player.name, player.id, ctx, refresh)),
      action('Sửa hồ sơ', 'edit', () => editPlayer(player, teams, '', ctx, refresh), 'btn-sm primary')
    );
    dialog.append(footer);
  }
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

export async function renderPlayersSection(ctx, state = initialFilter(ctx, 'players')) {
  const { container, actionsEl, statusEl, session } = ctx;
  const [playersRes, teamsRes] = await Promise.all([getJson('/portal-api/players'), getJson('/portal-api/teams')]);
  if (!playersRes.ok || !teamsRes.ok) return setStatus(statusEl, 'error', playersRes.data.error || teamsRes.data.error || 'Không tải được đội hình.');
  const { players, canEdit } = playersRes.data;
  const { teams } = teamsRes.data;
  const accepting = teams.filter(canReceive);
  const admin = session.roleLabel === 'Admin';
  const choices = teamOptions(teams);
  if (admin) choices.unshift({ value: 'free', label: 'Tuyển thủ tự do' });
  const reload = () => renderPlayersSection(ctx, state);
  actionsEl.replaceChildren();
  if (canEdit && (admin || accepting.length)) {
    actionsEl.append(action('Thêm tuyển thủ', 'plus', () => editPlayer(null, accepting, state.scope, ctx, reload), 'primary-btn compact'));
  }
  const game = player => player.team_game ? formatEnum(session.enumOptions?.gameTitle, player.team_game) : '';
  container.replaceChildren(directory({
    records: players, state, statuses: { ACTIVE: contractStatus.ACTIVE, EXPIRING: 'Sắp hết hạn', UNSIGNED: 'Chưa ký', EXPIRED: 'Hết hạn', TERMINATED: 'Đã chấm dứt' },
    matches: (p, code) => code === 'EXPIRING' ? daysUntilExpiry(p) !== null : (p.contractStatus || 'UNSIGNED') === code,
    choices: { label: 'Tất cả đội tuyển', options: choices }, scope: p => p.teamId || 'free',
    placeholder: 'Tìm tên, IGN, vị trí, email…', searchable: p => [p.name, p.nickname, p.inGameRole, p.team_name, game(p), p.email, p.phone],
    empty: 'Chưa có tuyển thủ trong phạm vi phụ trách.',
    note: canEdit && !admin && !accepting.length
      ? 'Cần một đội đang hoạt động hoặc đang tuyển để thêm tuyển thủ.'
      : 'Sắp hết hạn gồm các hợp đồng còn hiệu lực và kết thúc trong 30 ngày tới.',
    render: items => table(['Tuyển thủ', 'Đội tuyển', 'Vị trí', 'Hợp đồng', 'Liên hệ', 'Thao tác'], items.map(p => {
      const view = makeButton(canEdit ? 'Quản lý' : 'Xem hồ sơ', 'btn-sm primary', () => playerDetails(p, teams, canEdit, ctx, reload));
      view.setAttribute('aria-label', `${view.textContent} ${p.nickname || p.name}`);
      return [
        identity(p.nickname || p.name, p.nickname ? p.name : ''), stack(p.team_name || 'Tự do', game(p)),
        p.inGameRole || '—', contractInfo(p), stack(p.email, p.phone), view,
      ];
    })),
  }));
}

function decide(application, approve, ctx, reload) {
  const name = application.player_nickname || application.player_name || application.player_email;
  openConfirmation({
    title: approve ? `Nhận ${name} vào ${application.team_name}?` : `Từ chối đơn của ${name}`,
    description: approve ? 'Các đơn khác đang chờ của tuyển thủ sẽ bị hủy. Hợp đồng cần được ký riêng sau khi gia nhập.' : '',
    submitLabel: approve ? 'Nhận vào đội' : 'Từ chối đơn', danger: !approve,
    fields: approve ? [] : [{ name: 'reason', type: 'textarea', label: 'Lý do gửi cho tuyển thủ (tối đa 500 ký tự)', required: true, maxLength: 500 }],
    onSubmit(values, showError) {
      const reason = values.reason?.trim();
      if (!approve && (!reason || reason.length > 500)) {
        showError('Nhập lý do từ 1 đến 500 ký tự.');
        return false;
      }
      return save(postJson('/portal-api/teamops/decide', {
        applicationId: application.id, action: approve ? 'APPROVE' : 'REJECT', reason,
      }), ctx, reload, showError);
    },
  });
}

export async function renderApplicationsSection(ctx, state = initialFilter(ctx, 'apps')) {
  const { container, actionsEl, statusEl, session } = ctx;
  const { ok, data } = await getJson('/portal-api/teamops/data');
  if (!ok) return setStatus(statusEl, 'error', data.error || 'Không tải được đơn gia nhập.');
  const { apps, teams } = data;
  const reload = () => renderApplicationsSection(ctx, state);
  actionsEl.replaceChildren(action('Làm mới', 'refresh', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await reload(); }
    catch { setStatus(statusEl, 'error', 'Không thể làm mới danh sách. Vui lòng thử lại.'); }
    finally { button.disabled = false; }
  }));
  const destinations = new Map(teams.map(t => [t.id, t]));
  const game = app => formatEnum(session.enumOptions?.gameTitle, app.team_game);
  function controls(app) {
    if (app.status !== 'PENDING') return node('span', 'ops-message', app.rejection_reason || '—');
    const group = node('div', 'ops-actions');
    const team = destinations.get(app.team_id);
    if (team && canReceive(team)) {
      group.append(makeButton('Nhận vào đội', 'btn-sm success', () => decide(app, true, ctx, reload)));
    } else {
      group.append(node('small', '', 'Đội tạm ngừng nhận tuyển thủ.'));
    }
    group.append(makeButton('Từ chối', 'btn-sm danger', () => decide(app, false, ctx, reload)));
    return group;
  }
  container.replaceChildren(directory({
    records: apps, state, statuses: applicationStatus, matches: (a, code) => a.status === code,
    choices: { label: 'Tất cả đội tuyển', options: teamOptions(teams) }, scope: a => a.team_id,
    placeholder: 'Tìm ứng viên, đội, lời nhắn…', searchable: a => [a.player_name, a.player_nickname, a.player_email, a.player_role, a.team_name, game(a), a.message, a.rejection_reason],
    empty: 'Chưa có đơn xin gia nhập đội.',
    note: apps.length === 50 ? 'Hiển thị tối đa 50 đơn, ưu tiên đơn chờ duyệt. Bộ lọc áp dụng trên các đơn đang hiển thị.' : '',
    render: items => table(['Ứng viên', 'Đội xin vào', 'Lời nhắn', 'Trạng thái', 'Thao tác / Lý do'], items.map(a => [
      identity(a.player_nickname || a.player_name || a.player_email,
        [a.player_nickname && a.player_name, a.player_role, a.player_email].filter(Boolean).join(' · ')),
      stack(a.team_name, game(a)), node('span', 'ops-message', a.message || '—'),
      stack(makeTag(applicationStatus[a.status] || a.status, colors[a.status]), dateText(a.created_at)),
      controls(a),
    ])),
  }));
}
