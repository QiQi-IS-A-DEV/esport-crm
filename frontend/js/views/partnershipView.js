import { getJson, setStatus, formatEnum, formatUsd, formatDate } from '../api.js';
import { normalizeText as fold, makeTag, makeButton, createTable } from '../uiTable.js';
import { icon } from '../icons.js';
import { fullName, partnershipForms } from './deals.js';

const STAGE_COLOR = { NEW: 'blue', SCREENING: 'purple', MEETING: 'yellow', PROPOSAL: 'green', CUSTOMER: 'red' };
const EVAL_COLOR = { PENDING_REVIEW: 'gray', APPROVED: 'green', NEEDS_REVISION: 'yellow', REJECTED: 'red' };
const owner = row => row.owner_name || row.owner_email || (row.owner_id ? 'Đã phân công' : 'Chưa phân công');
const team = row => row.team_name || (row.team_id ? 'Đội đã gán' : 'Chung CLB');
const total = rows => formatUsd(rows.reduce((sum, row) => sum + Number(row.amount_usd), 0));
const empty = 'Không có dữ liệu phù hợp.';
const companyType = (enums, c) => formatEnum(enums.partnerType, c.partnerType);

function node(tag, css, text) {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text != null) el.textContent = text;
  return el;
}

function button(text, css, glyph, callback) {
  const btn = makeButton(text, css, callback);
  btn.prepend(icon(glyph));
  return btn;
}

function pair(title, subtitle) {
  const cell = node('div', 'deal-pair');
  cell.append(title instanceof Node ? title : node('strong', '', title));
  if (subtitle) cell.append(node('small', '', subtitle));
  return cell;
}

function evaluation(o, enums) {
  const label = formatEnum(enums.evaluationStatus, o.evaluation_status);
  return makeTag(label + (o.evaluation_score ? ' · ' + o.evaluation_score + '/5' : ''), EVAL_COLOR[o.evaluation_status] || 'gray');
}

function contactLink(value, type) {
  if (!value) return '—';
  const link = node('a', 'deal-contact', value);
  link.href = type === 'mail' ? 'mailto:' + encodeURIComponent(value).replace('%40', '@') : 'tel:' + value.replace(/[^\d+]/g, '');
  link.prepend(icon(type));
  return link;
}

function website(value) {
  if (!value) return '—';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : 'https://' + value);
    if (!['https:', 'http:'].includes(url.protocol)) return value;
    const link = node('a', 'deal-contact', url.hostname);
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  } catch {
    return value;
  }
}

function showDetails(title, fields, actions, related = []) {
  const dialog = node('dialog', 'twenty-dialog deal-dialog');
  dialog.setAttribute('aria-label', title);
  const head = node('header', 'dialog-head');
  const close = button('', 'icon-btn', 'close', () => dialog.close());
  close.setAttribute('aria-label', 'Đóng');
  head.append(node('h2', '', title), close);
  const body = node('div', 'dialog-body');
  const facts = node('dl', 'deal-facts');
  for (const [label, value] of fields) {
    const field = node('div');
    const detail = node('dd');
    detail.append(value || '—');
    field.append(node('dt', '', label), detail);
    facts.append(field);
  }
  body.append(facts);
  for (const [label, items] of related) {
    if (items.length) body.append(node('h3', '', label + ' (' + items.length + ')'), ...items);
  }
  dialog.append(head, body);
  if (actions.length) {
    const foot = node('footer', 'dialog-foot');
    foot.append(...actions);
    dialog.append(foot);
  }
  // Close the read-only dialog before opening a related record or an editor.
  dialog.addEventListener('click', event => {
    if (event.target.closest('button') && !close.contains(event.target)) dialog.close();
  }, true);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}

function details({ directory, pipeline, forms, enums }) {
  const contacts = new Map(directory.people.map(p => [p.id, p]));
  const businesses = new Map(directory.companies.map(c => [c.id, c]));
  function companyLink(row) {
    const linked = businesses.get(row.company_id);
    return linked ? makeButton(linked.name, 'deal-link', () => company(linked)) : row.company_name || '—';
  }

  function opportunity(o) {
    const contact = contacts.get(o.point_of_contact_id);
    showDetails(o.name, [
      ['Giai đoạn', makeTag(formatEnum(enums.opportunityStage, o.stage), STAGE_COLOR[o.stage])],
      ['Giá trị', formatUsd(o.amount_usd)],
      ['Doanh nghiệp', companyLink(o)],
      ['Đại diện đối tác', contact ? makeButton(fullName(contact), 'deal-link', () => person(contact)) : o.contact_name],
      ['Email', contactLink(contact?.email, 'mail')], ['Điện thoại', contactLink(contact?.phone, 'phone')],
      ['Phụ trách cơ hội (CLB)', owner(o)], ['Đội thụ hưởng', team(o)],
      ['Ngày chốt', formatDate(o.closeDate)], ['Thời hạn', o.contractDuration],
      ['Bắt đầu', formatDate(o.contractStartDate)], ['Kết thúc', formatDate(o.contractEndDate)],
      ['Quyền lợi cam kết', o.committedBenefits], ['Đánh giá', evaluation(o, enums)],
      ...(o.evaluated_at ? [['Người đánh giá', o.evaluated_by], ['Ngày đánh giá', formatDate(o.evaluated_at)]] : []),
      ...(o.evaluation_note ? [['Nhận xét', o.evaluation_note]] : []),
    ], forms.opportunityActions(o));
  }

  function person(p) {
    showDetails(fullName(p), [
      ['Doanh nghiệp', companyLink(p)], ['Chức vụ', p.job_title],
      ['Phụ trách CLB', businesses.has(p.company_id) ? owner(businesses.get(p.company_id)) : '—'],
      ['Email', contactLink(p.email, 'mail')],
      ['Điện thoại', contactLink(p.phone, 'phone')],
    ], forms.personActions(p), [['Cơ hội liên quan', pipeline.opportunities.filter(o => o.point_of_contact_id === p.id).map(dealLink)]]);
  }

  function dealLink(o) {
    return makeButton([o.name, team(o), formatEnum(enums.opportunityStage, o.stage), formatUsd(o.amount_usd)].join(' · '),
      'deal-related', () => opportunity(o));
  }

  function company(c) {
    const contacts = directory.people.filter(p => p.company_id === c.id);
    const opportunities = pipeline.opportunities.filter(o => o.company_id === c.id);
    showDetails(c.name, [
      ['Phân loại', companyType(enums, c)], ['Phụ trách CLB', owner(c)],
      ['Website', website(c.domain_url)], ['Thành phố', c.city],
      ['Doanh thu năm', formatUsd(c.annual_revenue_usd)], ['Giá trị đã ký', total(opportunities.filter(o => o.stage === 'PROPOSAL'))],
    ], forms.companyActions(c), [
      ['Đại diện đối tác', contacts.map(p => makeButton([fullName(p), p.job_title, p.email || p.phone].filter(Boolean).join(' · '),
        'deal-related', () => person(p)))],
      ['Cơ hội', opportunities.map(dealLink)],
    ]);
  }
  return { opportunity, company, companyLink, person };
}

function options(rows, field, label) {
  const unique = new Map(rows.filter(row => row[field]).map(row => [row[field], label(row)]));
  return Array.from(unique, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'vi'));
}

function toolbar(state, modes, filters, placeholder, draw) {
  const bar = node('div', 'deal-bar');
  const tabs = node('div', 'deal-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Chế độ xem');
  const search = node('label', 'deal-search');
  const input = node('input');
  input.type = 'search';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder);
  input.value = state.query;
  input.addEventListener('input', () => { state.query = input.value; draw(); });
  search.append(icon('search'), input);
  bar.append(tabs, search);
  const selects = [];
  for (const [key, title, choices] of filters) {
    const select = node('select');
    select.setAttribute('aria-label', title);
    select.add(new Option(title, ''));
    for (const { label, value } of choices) select.add(new Option(label, value));
    select.value = state[key] || '';
    if (!select.value) state[key] = select.value = '';
    select.addEventListener('change', () => { state[key] = select.value; draw(); });
    bar.append(select);
    selects.push([key, select]);
  }
  bar.append(makeButton('Xóa lọc', 'btn-sm', () => {
    state.query = input.value = '';
    for (const [key, select] of selects) state[key] = select.value = '';
    draw();
  }));
  for (const [id, title, glyph] of modes) {
    const tab = button(title, 'deal-mode', glyph, () => {
      state.mode = id;
      for (const option of tabs.children) option.setAttribute('aria-pressed', String(option === tab));
      draw();
    });
    tab.setAttribute('aria-pressed', String(state.mode === id));
    tabs.append(tab);
  }
  return bar;
}

function board(rows, stages, { forms, view, enums, allowCreate }) {
  const grid = node('div', 'deal-board');
  grid.tabIndex = 0;
  grid.setAttribute('role', 'region');
  grid.setAttribute('aria-label', 'Cơ hội theo giai đoạn');
  let dragging;
  for (const { value, label } of stages) {
    const column = node('section', 'deal-stage');
    column.dataset.stage = value;
    const group = rows.filter(o => o.stage === value);
    const head = node('header');
    const title = node('h3', '', label);
    title.append(node('span', '', group.length));
    head.append(title, node('strong', '', total(group)));
    if (allowCreate) {
      const add = button('', 'deal-add', 'plus', () => forms.opportunity(null, value));
      add.title = 'Tạo cơ hội · ' + label;
      add.setAttribute('aria-label', add.title);
      head.append(add);
    }
    column.append(head);
    if (!group.length) column.append(node('p', 'deal-empty', 'Chưa có cơ hội'));
    for (const o of group) {
      const card = makeButton('', 'deal-card', () => view.opportunity(o));
      card.append(
        node('span', 'deal-company', o.company_name || 'Chưa chọn đối tác'),
        node('strong', '', o.name),
        node('span', 'deal-price', formatUsd(o.amount_usd)),
        evaluation(o, enums)
      );
      const foot = node('span', 'deal-footer');
      foot.append(icon('users'), node('span', '', owner(o) + ' · ' + team(o)));
      card.append(foot);
      if (o.closeDate) {
        const date = node('span', 'deal-date', formatDate(o.closeDate));
        date.prepend(icon('calendar'));
        card.append(date);
      }
      if (forms.editable(o)) {
        card.draggable = true;
        card.title = 'Xem chi tiết hoặc kéo sang giai đoạn khác để cập nhật';
        card.addEventListener('dragstart', e => {
          dragging = o;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', o.id);
          card.classList.add('moving');
        });
        card.addEventListener('dragend', () => {
          dragging = null;
          card.classList.remove('moving');
          grid.querySelectorAll('.target').forEach(el => el.classList.remove('target'));
        });
      }
      column.append(card);
    }
    column.addEventListener('dragover', e => {
      if (!dragging || dragging.stage === value) return;
      e.preventDefault();
      column.classList.add('target');
    });
    column.addEventListener('dragleave', e => {
      if (!column.contains(e.relatedTarget)) column.classList.remove('target');
    });
    column.addEventListener('drop', e => {
      e.preventDefault();
      column.classList.remove('target');
      // PATCH replaces the full record and resets its review. Confirm in the editor.
      if (dragging && dragging.stage !== value) forms.opportunity(dragging, value);
    });
    grid.append(column);
  }
  return grid;
}

function showPipeline(ctx, data, state) {
  const { actionsEl, container } = ctx;
  const { pipeline, enums, forms, view, allowCreate } = data;
  const rows = pipeline.opportunities;
  const stages = enums.opportunityStage;
  if (allowCreate) actionsEl.append(button('Tạo cơ hội', 'primary-btn compact', 'plus', () => forms.opportunity(null)));
  const stats = node('section', 'deal-stats');
  stats.setAttribute('aria-live', 'polite');
  const results = node('div', 'deal-results');
  const bar = toolbar(state, [['board', 'Kanban', 'kanban'], ['table', 'Danh sách', 'list']], [
    ...(ctx.managerMode ? [['access', 'Mọi phạm vi', [{ value: 'actionable', label: 'Có quyền xử lý' }]]] : []),
    ['stage', 'Mọi giai đoạn', stages],
    ['review', 'Mọi đánh giá', enums.evaluationStatus],
    ['owner', 'Phụ trách cơ hội', [{ value: '-', label: 'Chưa phân công' }, ...options(rows, 'owner_id', owner)]],
    ['team', 'Mọi đội', [{ value: '-', label: 'Chung CLB' }, ...options(rows, 'team_id', team)]],
  ], 'Tìm cơ hội, đối tác…', draw);

  function draw() {
    const query = fold(state.query);
    const selected = rows.filter(o =>
      (!state.access || o.canAssignAndEvaluate) &&
      (!state.stage || o.stage === state.stage) && (!state.review || o.evaluation_status === state.review) &&
      (!state.owner || (o.owner_id || '-') === state.owner) && (!state.team || (o.team_id || '-') === state.team) &&
      fold([o.name, o.company_name, o.contact_name, o.owner_name, o.team_name].join(' ')).includes(query)
    );
    const open = selected.filter(o => !['CUSTOMER', 'PROPOSAL'].includes(o.stage));
    const signed = selected.filter(o => o.stage === 'PROPOSAL');
    const summary = [
      ['briefcase', 'Cơ hội', selected.length + ' / ' + rows.length],
      ['coins', 'Tổng giá trị', total(selected)],
      ['clock', 'Đang theo đuổi', total(open)],
      ['check', 'Đã ký kết', total(signed)],
    ];
    stats.replaceChildren(...summary.map(([glyph, label, value]) => {
      const block = node('div');
      block.append(icon(glyph), node('span', '', label), node('strong', '', value));
      return block;
    }));
    if (state.mode === 'board') {
      results.replaceChildren(board(selected, stages.filter(st => !state.stage || st.value === state.stage), data));
      return;
    }
    const cells = selected.map(o => [
      pair(makeButton(o.name, 'deal-link', () => view.opportunity(o)), o.company_name),
      makeTag(formatEnum(stages, o.stage), STAGE_COLOR[o.stage]), formatUsd(o.amount_usd),
      owner(o), team(o), formatDate(o.closeDate),
      o.contractDuration || (o.contractStartDate || o.contractEndDate ? formatDate(o.contractStartDate) + ' → ' + formatDate(o.contractEndDate) : '—'),
      evaluation(o, enums), makeButton('Chi tiết', 'btn-sm', () => view.opportunity(o)),
    ]);
    const panel = node('section', 'panel-card');
    panel.append(createTable(['Cơ hội', 'Giai đoạn', 'Giá trị', 'Phụ trách cơ hội', 'Đội thụ hưởng', 'Ngày chốt', 'Thời hạn', 'Đánh giá', 'Thao tác'],
      cells, empty, { search: false }));
    results.replaceChildren(panel);
  }
  draw();
  container.replaceChildren(stats, bar, results);
}

function showDirectory(ctx, data, state) {
  const { actionsEl, container } = ctx;
  const { directory, forms, view, enums } = data;
  const { companies, people, canEdit } = directory;
  const byId = new Map(companies.map(c => [c.id, c]));
  const contacts = new Map();
  for (const p of people) {
    if (!contacts.has(p.company_id)) contacts.set(p.company_id, []);
    contacts.get(p.company_id).push(p);
  }
  function representatives(c) {
    const linked = contacts.get(c.id);
    if (!linked) return 'Chưa có đại diện';
    const cell = node('div', 'deal-pair');
    for (const p of linked) cell.append(makeButton(fullName(p), 'deal-link', () => view.person(p)));
    return cell;
  }
  if (canEdit) {
    const add = button('Thêm liên hệ', 'btn-secondary', 'users', () => forms.person(null));
    if (!forms.writableIds.size) {
      add.disabled = true;
      add.title = 'Bạn cần tạo hoặc được phân công đối tác trước.';
    }
    actionsEl.append(add, button('Thêm đối tác', 'primary-btn compact', 'plus', () => forms.company(null)));
  }
  const results = node('section', 'panel-card deal-directory');
  const bar = toolbar(state, [['companies', 'Doanh nghiệp', 'building'], ['people', 'Đại diện', 'users']], [
    ['type', 'Mọi phân loại', enums.partnerType],
    ['owner', 'Phụ trách CLB', [{ value: '-', label: 'Chưa phân công' }, ...options(companies, 'owner_id', owner)]],
  ], 'Tìm doanh nghiệp, đại diện, nhân viên CLB…', draw);

  function draw() {
    const query = fold(state.query);
    const filtered = companies.filter(c => (!state.type || c.partnerType === state.type) &&
      (!state.owner || (c.owner_id || '-') === state.owner));
    const allowed = new Set(filtered.map(c => c.id));
    const matched = people.filter(p => ((!state.owner && !state.type) || allowed.has(p.company_id)) &&
      fold([fullName(p), p.email, p.phone, p.company_name, p.job_title, byId.get(p.company_id)?.owner_name].join(' ')).includes(query));
    const linked = new Set(matched.map(p => p.company_id));
    const businesses = filtered.filter(c => linked.has(c.id) || fold([c.name, c.domain_url, c.city, c.owner_name].join(' ')).includes(query));
    const isCompany = state.mode === 'companies';
    const head = node('div', 'panel-head');
    const count = isCompany ? businesses.length : matched.length;
    head.append(node('h2', '', (isCompany ? 'Đối tác' : 'Người đại diện') + ' (' + count + ')'));
    const headers = isCompany ? ['Doanh nghiệp', 'Phân loại', 'Đại diện đối tác', 'Phụ trách CLB', 'Cơ hội', 'Thao tác']
      : ['Đại diện đối tác', 'Doanh nghiệp', 'Phụ trách CLB', 'Email', 'Điện thoại', 'Thao tác'];
    const rows = isCompany ? businesses.map(c => [
      pair(makeButton(c.name, 'deal-link', () => view.company(c)), c.city || c.domain_url),
      makeTag(companyType(enums, c), 'blue'), representatives(c), owner(c), c.opp_count,
      makeButton('Chi tiết', 'btn-sm', () => view.company(c)),
    ]) : matched.map(p => [
      pair(makeButton(fullName(p), 'deal-link', () => view.person(p)), p.job_title),
      view.companyLink(p), byId.has(p.company_id) ? owner(byId.get(p.company_id)) : '—',
      contactLink(p.email, 'mail'), contactLink(p.phone, 'phone'),
      makeButton('Chi tiết', 'btn-sm', () => view.person(p)),
    ]);
    results.replaceChildren(head, createTable(headers, rows, empty, { search: false }));
  }
  draw();
  container.replaceChildren(bar, results);
}

async function load(ctx, render, state) {
  const requests = [
    getJson('/portal-api/partnership/opportunities'),
    getJson('/portal-api/partnership/companies'),
    getJson('/portal-api/teams'),
  ];
  const [oppsRes, compRes, teamsRes] = await Promise.all(requests.map(request =>
    request.catch(() => ({ ok: false, data: { error: 'Mất kết nối khi tải dữ liệu tài trợ.' } }))
  ));
  const failed = [oppsRes, compRes, teamsRes].find(r => !r.ok);
  if (failed) {
    const retry = makeButton('Tải lại', 'btn-sm', async () => {
      retry.disabled = true;
      ctx.statusEl.hidden = true;
      await load(ctx, render, state);
    });
    ctx.actionsEl.replaceChildren();
    ctx.container.replaceChildren(node('p', 'deal-empty', 'Dữ liệu tài trợ chưa sẵn sàng.'), retry);
    const message = failed.data.error || 'Chưa thể tải đầy đủ dữ liệu tài trợ.';
    setStatus(ctx.statusEl, 'error', ctx.statusEl.classList.contains('success') && !ctx.statusEl.hidden
      ? 'Đã lưu thay đổi. ' + message : message);
    return;
  }
  const data = {
    directory: compRes.data, pipeline: oppsRes.data, teams: teamsRes.data.teams,
    enums: ctx.session.enumOptions, allowCreate: oppsRes.data.canCreate && !ctx.managerMode,
  };
  data.forms = partnershipForms({ ...ctx, ...data, reload: () => load(ctx, render, state) });
  data.view = details(data);
  ctx.actionsEl.replaceChildren();
  render(ctx, data, state);
}

export function renderPipelineSection(ctx) {
  const alert = ctx.preset?.alert;
  const state = { mode: 'board', query: '' };
  if (alert === 'UNASSIGNED_OPPS') state.owner = '-';
  if (alert === 'PENDING_EVAL') state.review = 'PENDING_REVIEW';
  if (alert === 'NEEDS_REVISION') state.review = 'NEEDS_REVISION';
  if (ctx.managerMode && alert) state.access = 'actionable';
  return load(ctx, showPipeline, state);
}

export function renderCompaniesSection(ctx) {
  return load(ctx, showDirectory, { mode: 'companies', query: '' });
}
