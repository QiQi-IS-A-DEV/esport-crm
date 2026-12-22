import { getJson, postJson, setStatus, clearStatus, formatDate, formatEnum } from '../api.js';
import { makeTag, makeButton, createPanel, createTable } from '../uiTable.js';
import { openModal } from '../modal.js';
import { icon } from '../icons.js';
import { showHistory } from './contracts.js';

const contractStates = {
  ACTIVE: ['Đang hiệu lực', 'green'],
  EXPIRED: ['Đã hết hạn', 'yellow'],
  TERMINATED: ['Đã chấm dứt', 'red'],
};

const applicationStates = {
  PENDING: ['Chờ duyệt', 'yellow'],
  APPROVED: ['Đã duyệt', 'green'],
  REJECTED: ['Từ chối', 'red'],
  WITHDRAWN: ['Đã rút', 'gray'],
  CANCELLED: ['Đã hủy', 'gray'],
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(label, symbol, handler, classes = 'btn-sm') {
  const btn = makeButton(label, classes, handler);
  btn.prepend(icon(symbol));
  return btn;
}

function initials(name) {
  const parts = String(name || 'HQ').trim().split(/\s+/);
  const letters = parts.length > 1 ? [parts[0][0], parts.at(-1)[0]] : Array.from(parts[0]).slice(0, 2);
  const avatar = element('span', 'pl-avatar', letters.join('').toUpperCase());
  avatar.setAttribute('aria-hidden', 'true');
  return avatar;
}

function freeAgent(player) {
  return !player.teamId && player.contractStatus !== 'ACTIVE';
}

function gameLabel(session, game) {
  return formatEnum(session.enumOptions?.gameTitle, game);
}

async function getDashboard(ctx, retry) {
  try {
    const { ok, data } = await getJson('/portal-api/player/dashboard');
    if (ok && data.player && Array.isArray(data.teams) && Array.isArray(data.applications)) return data;
    setStatus(ctx.statusEl, 'error', data.error || 'Không tải được dữ liệu tuyển thủ.');
  } catch {
    setStatus(ctx.statusEl, 'error', 'Mất kết nối khi tải dữ liệu tuyển thủ. Hãy thử lại.');
  }
  const again = button('Tải lại dữ liệu', 'refresh', () => {
    again.disabled = true;
    clearStatus(ctx.statusEl);
    return retry();
  });
  const notice = element('div', 'pl-notice');
  notice.append(element('p', '', 'Dữ liệu tuyển thủ chưa được cập nhật.'), again);
  ctx.container.replaceChildren(notice);
  return null;
}

function changePassword(statusEl) {
  openModal({
    title: 'Đổi mật khẩu',
    submitLabel: 'Đổi mật khẩu',
    fields: [
      { name: 'currentPassword', label: 'Mật khẩu hiện tại', autocomplete: 'current-password' },
      { name: 'newPassword', label: 'Mật khẩu mới (ít nhất 8 ký tự)', autocomplete: 'new-password' },
      { name: 'confirm', label: 'Nhập lại mật khẩu mới', autocomplete: 'new-password' },
    ].map(field => ({ ...field, type: 'password', required: true })),
    async onSubmit({ currentPassword, newPassword, confirm }, error) {
      const fail = message => { error(message); return false; };
      if (!currentPassword) return fail('Hãy nhập mật khẩu hiện tại.');
      if (newPassword.length < 8) return fail('Mật khẩu mới phải có ít nhất 8 ký tự.');
      if (newPassword !== confirm) return fail('Hai lần nhập mật khẩu mới không khớp.');
      try {
        const { ok, data } = await postJson('/portal-api/auth/change-password', { currentPassword, newPassword });
        if (!ok) return fail(data.error || 'Không đổi được mật khẩu.');
        setStatus(statusEl, 'success', data.message);
        return true;
      } catch {
        return fail('Mất kết nối. Chưa xác nhận được kết quả đổi mật khẩu.');
      }
    },
  });
}

function profileHero({ session, navigate }, { player, teams, applications }) {
  const hero = element('section', 'pl-hero');
  const name = player.name || session.fullName;
  const nickname = player.nickname || name || 'Tuyển thủ';
  const identity = element('div', 'pl-identity');
  const details = element('div', 'pl-identity-text');
  details.append(element('h2', '', nickname));
  if (name && name !== nickname) details.append(element('p', '', name));
  const email = element('p', '', player.email || session.email);
  email.prepend(icon('mail'));
  details.append(email);
  identity.append(initials(name || nickname), details);
  hero.append(identity);

  const gamepad = icon('gamepad');
  gamepad.classList.add('pl-watermark');
  gamepad.setAttribute('aria-hidden', 'true');
  hero.append(gamepad);

  const pending = applications.filter(a => a.status === 'PENDING');
  const stats = element('dl', 'pl-stats');
  function addStat(label, value, symbol) {
    const group = element('div');
    const term = element('dt', '', label);
    term.prepend(icon(symbol));
    group.append(term, element('dd', '', value));
    stats.append(group);
  }
  addStat('Vị trí thi đấu', player.inGameRole || 'Chưa cập nhật', 'player');
  if (freeAgent(player)) {
    addStat('Đang nhận hồ sơ', teams.length + ' đội', 'team');
    addStat('Chờ duyệt', pending.length + (pending.length === 20 ? '+' : '') + ' đơn', 'clock');
  } else {
    addStat('Đội tuyển', player.team_name || 'Chưa có đội', 'team');
    addStat('Bộ môn', gameLabel(session, player.team_game), 'gamepad');
  }
  hero.append(stats);
  if (navigate && freeAgent(player)) {
    const go = button('Tìm đội tuyển', 'search', () => navigate('pl-apply'), 'btn-sm pl-go');
    hero.append(go);
  }
  return hero;
}

function contractPanel({ statusEl, session }, { player, teams }) {
  const history = button('Lịch sử', 'history', async () => {
    history.disabled = true;
    try {
      await showHistory(player, teams, statusEl);
    } catch {
      setStatus(statusEl, 'error', 'Không tải được lịch sử hợp đồng. Hãy thử lại.');
    } finally {
      history.disabled = false;
    }
  });
  const panel = createPanel({ title: 'Đội tuyển & hợp đồng', actions: [history] });
  const team = element('div', 'pl-club');
  const emblem = element('span', 'pl-emblem');
  emblem.append(icon('shield'));
  const title = element('div');
  title.append(element('h3', '', player.team_name || (player.teamId ? 'Đội hiện tại' : 'Chưa gia nhập đội')));
  if (player.teamId) {
    title.append(element('p', '', gameLabel(session, player.team_game)));
  } else if (freeAgent(player)) {
    title.append(element('p', '', 'Bạn có thể gửi đơn tới các đội đang nhận hồ sơ.'));
  }
  team.append(emblem, title);
  const list = element('dl', 'pl-contract');
  const row = (label, value) => {
    const pair = element('div');
    const dd = element('dd');
    dd.append(value);
    pair.append(element('dt', '', label), dd);
    list.append(pair);
  };
  if (player.teamId) row('Quản lý', player.team_manager || 'Chưa phân công');
  row('Hợp đồng', makeTag(...(contractStates[player.contractStatus] || ['Chưa ký', 'gray'])));
  if (player.contractStartDate || player.contractEndDate) {
    row('Bắt đầu', formatDate(player.contractStartDate));
    row('Kết thúc', formatDate(player.contractEndDate));
  }
  panel.body.append(team, list);
  return panel.card;
}

function profileEditor(ctx, player) {
  const { statusEl, container } = ctx;
  const panel = createPanel({
    title: 'Thông tin cá nhân',
    actions: [button('Đổi mật khẩu', 'lock', () => changePassword(statusEl))],
  });
  const form = element('form', 'pl-form');
  const fields = element('div', 'pl-fields');
  function field(label, name, type, options = {}) {
    const wrap = element('div', 'field');
    const input = element('input');
    const value = player[name] || '';
    Object.assign(input, { id: 'pl-' + name, type, name, ...options });
    input.defaultValue = type === 'date' ? String(value).slice(0, 10) : value;
    const caption = element('label', '', label);
    caption.htmlFor = input.id;
    wrap.append(caption, input);
    fields.append(wrap);
    return input;
  }

  const nickname = field('Tên thi đấu (IGN) *', 'nickname', 'text', { required: true, autocomplete: 'nickname' });
  field('Vị trí thi đấu', 'inGameRole', 'text', { placeholder: 'Ví dụ: Đường giữa' });
  field('Số điện thoại', 'phone', 'tel', { autocomplete: 'tel', placeholder: 'Nhập số liên hệ' });
  // Match the workspace trigger, including its February 29 cutoff.
  const today = new Date();
  const year = today.getFullYear() - 14;
  const month = today.getMonth();
  const day = Math.min(today.getDate(), new Date(year, month + 1, 0).getDate());
  const max = new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
  field('Ngày sinh (từ 14 tuổi)', 'dateOfBirth', 'date', { autocomplete: 'bday', min: '1970-01-01', max });

  const actions = element('div', 'pl-form-actions');
  const reset = element('button', 'btn-sm', 'Hoàn tác');
  reset.type = 'reset';
  const save = element('button', 'primary-btn compact', 'Lưu hồ sơ');
  save.prepend(icon('check'));
  save.type = 'submit';
  actions.append(reset, save);
  form.append(fields, actions);
  const inputs = Array.from(fields.querySelectorAll('input'));
  function sync() {
    const changed = inputs.some(input => input.value !== input.defaultValue);
    save.disabled = reset.disabled = !changed;
    nickname.setCustomValidity(nickname.value.trim() ? '' : 'Nhập tên thi đấu của bạn.');
  }
  form.addEventListener('input', sync);
  form.addEventListener('reset', () => queueMicrotask(sync));
  sync();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || !form.reportValidity()) return;
    clearStatus(statusEl);
    const values = Object.fromEntries(new FormData(form));
    values.dateOfBirth ||= null;
    save.disabled = reset.disabled = true;
    inputs.forEach(input => { input.disabled = true; });
    try {
      const { ok, data } = await postJson('/portal-api/player/profile', values);
      if (!container.contains(form)) return;
      if (!ok) return setStatus(statusEl, 'error', data.error || 'Chưa lưu được hồ sơ.');
      setStatus(statusEl, 'success', data.message || 'Đã lưu hồ sơ.');
      await renderPlayerProfileSection(ctx);
    } catch {
      setStatus(statusEl, 'error', 'Mất kết nối. Hãy kiểm tra hồ sơ trước khi lưu lại.');
    } finally {
      inputs.forEach(input => { input.disabled = false; });
      sync();
    }
  });
  panel.body.append(form);
  return panel.card;
}

export async function renderPlayerProfileSection(ctx) {
  const data = await getDashboard(ctx, () => renderPlayerProfileSection(ctx));
  if (!data) return;
  const layout = element('div', 'pl-profile');
  layout.append(profileEditor(ctx, data.player), contractPanel(ctx, data));
  ctx.container.replaceChildren(profileHero(ctx, data), layout);
}

function submitApplication(ctx, team, reload) {
  openModal({
    title: 'Ứng tuyển vào ' + team.name,
    submitLabel: 'Gửi đơn gia nhập',
    fields: [{
      name: 'message', type: 'textarea', label: 'Lời nhắn cho quản lý (tối đa 300 ký tự)',
      placeholder: 'Giới thiệu vị trí, thứ hạng và lịch bạn có thể thử sức cùng đội…', maxLength: 300,
    }],
    async onSubmit({ message }, showError) {
      if (message.trim().length > 300) {
        showError('Hãy rút gọn lời nhắn còn tối đa 300 ký tự.');
        return false;
      }
      const result = await postJson('/portal-api/player/apply', { teamId: team.id, message: message.trim() });
      if (!result.ok) {
        showError(result.data.error || 'Không gửi được đơn.');
        return false;
      }
      setStatus(ctx.statusEl, 'success', result.data.message || 'Đã gửi đơn ứng tuyển.');
      await reload('history');
    },
  });
}

function withdrawApplication(ctx, app, reload) {
  openModal({
    title: 'Rút đơn ứng tuyển' + (app.team_name ? ' vào ' + app.team_name : '') + '?',
    submitLabel: 'Xác nhận rút đơn',
    fields: [],
    async onSubmit(_, showError) {
      const result = await postJson('/portal-api/player/applications/' + app.id + '/withdraw', {});
      if (!result.ok) {
        showError(result.data.error || 'Không rút được đơn.');
        return false;
      }
      setStatus(ctx.statusEl, 'success', 'Đã rút đơn ứng tuyển.');
      await reload('history');
    },
  });
}

function applicationHistory(ctx, applications, reload) {
  const panel = createPanel({ title: 'Đơn đã gửi' });
  const rows = applications.map(app => {
    const pending = app.status === 'PENDING';
    const action = pending
      ? makeButton('Rút đơn', 'btn-sm danger', () => withdrawApplication(ctx, app, reload))
      : app.rejection_reason || (app.status === 'CANCELLED' ? 'Hệ thống đã hủy đơn' : '—');
    return [app.team_name || '—', gameLabel(ctx.session, app.team_game), formatDate(app.created_at),
      app.message || '—', makeTag(...(applicationStates[app.status] || [app.status, 'gray'])), action];
  });
  if (applications.length === 20) {
    panel.body.append(element('p', 'pl-note', 'Hiển thị tối đa 20 đơn, ưu tiên đơn chờ duyệt.'));
  }
  panel.body.append(createTable(['Đội tuyển', 'Bộ môn', 'Ngày gửi', 'Lời nhắn', 'Trạng thái', 'Thao tác / Phản hồi'],
    rows, 'Bạn chưa gửi đơn ứng tuyển nào.'));
  panel.card.classList.add('pl-history');
  return panel.card;
}

function normalize(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').trim();
}

function teamDirectory(ctx, teams, applications, state, reload, showHistoryTab) {
  const panel = createPanel({ title: 'Đội đang nhận hồ sơ' });
  const pending = new Set(applications.filter(a => a.status === 'PENDING').map(a => a.team_id));
  const toolbar = element('div', 'pl-toolbar');
  const searchLabel = element('label', 'pl-search');
  const search = element('input');
  search.type = 'search';
  search.placeholder = 'Tìm đội hoặc quản lý';
  search.setAttribute('aria-label', search.placeholder);
  search.value = state.search;
  searchLabel.append(icon('search'), search);
  const game = element('select');
  game.setAttribute('aria-label', 'Lọc theo bộ môn');
  game.append(new Option('Tất cả bộ môn', ''));
  const games = new Set(teams.map(t => t.gameTitle).filter(Boolean));
  games.forEach(value => game.append(new Option(gameLabel(ctx.session, value), value)));
  if (games.has(state.game)) game.value = state.game;
  const count = element('span', 'pl-result-count');
  count.setAttribute('aria-live', 'polite');
  toolbar.append(searchLabel, game, count);
  const grid = element('div', 'pl-team-grid');

  function card(team) {
    const item = element('article', 'pl-team');
    const header = element('div', 'pl-club');
    const names = element('div');
    names.append(element('h3', '', team.name), element('p', '', gameLabel(ctx.session, team.gameTitle)));
    header.append(initials(team.name), names);
    const manager = element('p', 'pl-manager', team.teamManager ? 'Quản lý · ' + team.teamManager : 'Chưa có quản lý');
    manager.prepend(icon('player'));
    const footer = element('div', 'pl-team-actions');
    const tag = team.teamStatus === 'RECRUITING' ? makeTag('Đang tuyển', 'green') : makeTag('Hoạt động', 'blue');
    const apply = pending.has(team.id)
      ? button('Đã gửi đơn', 'clock', showHistoryTab)
      : makeButton('Ứng tuyển', 'btn-sm primary', () => submitApplication(ctx, team, reload));
    apply.setAttribute('aria-label', apply.textContent + ' · ' + team.name);
    footer.append(tag, apply);
    item.append(header, manager, footer);
    return item;
  }

  function filterTeams() {
    state.search = search.value;
    state.game = game.value;
    const query = normalize(state.search);
    const found = teams.filter(t => (!game.value || t.gameTitle === game.value)
      && normalize([t.name, t.teamManager, gameLabel(ctx.session, t.gameTitle)].join(' ')).includes(query));
    count.textContent = found.length + ' đội';
    grid.replaceChildren(...found.map(card));
    if (!found.length) {
      const empty = element('div', 'pl-no-team', teams.length
        ? 'Không có đội nào khớp với bộ lọc.' : 'Chưa có đội nào nhận hồ sơ.');
      if (teams.length) empty.append(makeButton('Xóa bộ lọc', 'btn-sm', () => {
        game.value = search.value = '';
        filterTeams();
        search.focus();
      }));
      grid.append(empty);
    }
  }

  search.addEventListener('input', filterTeams);
  game.addEventListener('change', filterTeams);
  filterTeams();
  panel.body.append(toolbar, grid);
  return panel.card;
}

export async function renderPlayerApplySection(ctx) {
  const { container, navigate } = ctx;
  const state = { search: '', game: '' };

  async function load(view) {
    const data = await getDashboard(ctx, () => load(view));
    if (!data) return;
    const { player, teams, applications } = data;
    const pending = applications.filter(a => a.status === 'PENDING').length;
    const history = applicationHistory(ctx, applications, load);
    if (!freeAgent(player)) {
      const notice = element('div', 'pl-notice');
      const reason = player.contractStatus === 'ACTIVE'
        ? 'Bạn cần kết thúc hợp đồng hiện tại và rời đội trước khi ứng tuyển.'
        : 'Bạn cần rời đội hiện tại trước khi ứng tuyển vào đội khác.';
      notice.append(icon('lock'), element('p', '', reason));
      if (navigate) notice.append(makeButton('Xem hồ sơ', 'btn-sm', () => navigate('pl-profile')));
      container.replaceChildren(notice, history);
      return;
    }

    const nav = element('div', 'pl-switch');
    const find = button('Tìm đội', 'search', () => select('directory'));
    const mine = button('Đơn của tôi', 'file', () => select('history'));
    if (pending) mine.append(element('span', 'pl-pending', pending + (pending === 20 ? '+' : '') + ' chờ duyệt'));
    nav.append(find, mine);
    const directory = teamDirectory(ctx, teams, applications, state, load, () => {
      select('history');
      mine.focus();
    });
    function select(selected) {
      const showHistory = selected === 'history';
      directory.hidden = showHistory;
      history.hidden = !showHistory;
      find.setAttribute('aria-pressed', String(!showHistory));
      mine.setAttribute('aria-pressed', String(showHistory));
    }
    select(view);
    container.replaceChildren(nav, directory, history);
  }
  await load(ctx.preset?.alert === 'PENDING_APPS' ? 'history' : 'directory');
}
