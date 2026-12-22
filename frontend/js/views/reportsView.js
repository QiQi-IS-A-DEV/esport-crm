import { getJson, formatDate, formatUsd } from '../api.js';
import { createPanel, createTable, makeButton, makeTag } from '../uiTable.js';
import { icon } from '../icons.js';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function percent(value) {
  return value == null ? '—' : value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '%';
}

function csvCell(value) {
  const text = String(value ?? '').replace(/[\r\n\t\0]+/g, ' ');
  // Treat names starting with formula markers as text in spreadsheet applications.
  const prefix = typeof value === 'string' && /^\s*[=+\-@＝＋－＠]/u.test(text) ? "'" : '';
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}

function csvButton(title, filename, headers, rows) {
  const button = makeButton('CSV', 'btn-sm report-export', () => {
    const csv = [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const link = element('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename + '.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
  button.prepend(icon('download'));
  button.disabled = !rows.length;
  button.title = 'Xuất toàn bộ ' + title + ' ra CSV (' + rows.length + ' dòng)';
  button.setAttribute('aria-label', button.title);
  return button;
}

function overview({ summary: s, scope, asOf }, expiryCard) {
  const intro = element('div', 'report-scope');
  intro.append(icon('users'), scope === 'mine' ? 'Cơ hội của tôi' : 'Toàn bộ cơ hội');
  const upcoming = makeButton(s.expiringCount + ' hợp đồng hết hạn trong 30 ngày', 'btn-sm report-upcoming', () => {
    expiryCard.focus({ preventScroll: true });
    expiryCard.scrollIntoView({ block: 'start' });
  });
  upcoming.prepend(icon('calendar'));
  intro.append(upcoming, element('span', '', 'Tính đến ' + formatDate(asOf)));
  const stats = element('div', 'report-metrics');
  const closed = s.signedCount + s.rejectedCount;
  const cards = [
    ['coins', 'Giá trị đã ký', formatUsd(s.signedRevenueUsd), s.signedCount + ' hợp đồng đã ký'],
    ['briefcase', 'Tổng cơ hội', s.totalCount, s.openCount + ' đang mở · ' + s.rejectedCount + ' từ chối'],
    ['activity', 'Tỷ lệ chuyển đổi', percent(s.conversionRatePct), s.signedCount + ' đã ký / ' + s.totalCount + ' cơ hội'],
    ['trophy', 'Tỷ lệ ký khi chốt', percent(s.winRatePct), s.signedCount + ' đã ký / ' + closed + ' đã chốt'],
  ];
  for (const [symbol, label, value, caption] of cards) {
    const card = element('div', 'report-metric');
    const heading = element('span', 'report-metric-label', label);
    heading.prepend(icon(symbol));
    card.append(heading, element('strong', '', value), element('span', '', caption));
    stats.append(card);
  }
  const nodes = [intro, stats];
  const notes = [];
  if (s.missingStartDateCount) notes.push(s.missingStartDateCount + ' hợp đồng thiếu ngày bắt đầu nên chưa được xếp kỳ.');
  if (s.missingUsdCount) notes.push(s.missingUsdCount + ' hợp đồng thiếu giá trị USD nên chỉ được tính vào số lượng.');
  if (notes.length) nodes.push(element('p', 'report-notice', notes.join(' ')));
  return nodes;
}

function pipeline({ summary, pipelineSummary }) {
  const { card, body } = createPanel({ title: 'Cơ hội theo giai đoạn' });
  body.classList.add('report-pipeline');
  for (const row of pipelineSummary) {
    const stage = element('div', 'report-stage');
    stage.dataset.stage = row.stage;
    const label = element('strong', '', row.label);
    label.append(element('span', '', row.count));
    const bar = element('progress');
    bar.max = summary.totalCount || 1;
    bar.value = row.count;
    bar.setAttribute('aria-label', row.label + ', ' + row.count + ' trên ' + summary.totalCount + ' cơ hội');
    stage.append(label, element('span', '', formatUsd(row.totalUsd)), bar);
    body.append(stage);
  }
  body.append(element('p', 'report-muted', 'Thanh màu thể hiện tỷ trọng theo số cơ hội.'));
  return card;
}

function periodChart(series, mode) {
  const wrapper = element('div', 'report-chart');
  const max = Math.max(...series.map(r => r.amountUsd));
  const order = 10 ** Math.floor(Math.log10(max));
  const top = Math.ceil(max / order) * order;
  const readout = element('div', 'report-readout');
  const axis = element('div', 'report-axis');
  axis.setAttribute('aria-hidden', 'true');
  const ticks = new Intl.NumberFormat('en-US', {
    notation: 'compact', maximumSignificantDigits: 3,
  });
  for (const part of [1, 0.75, 0.5, 0.25, 0]) {
    axis.append(element('span', '', '$' + ticks.format(part * top)));
  }
  const plot = element('div', 'report-plot');
  const columns = element('div', 'report-columns');
  columns.dataset.mode = mode;
  const grid = element('div', 'report-grid');
  grid.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 5; i++) grid.append(element('span'));
  const svgNS = 'http://www.w3.org/2000/svg';
  function select(column, detail) {
    columns.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    column.setAttribute('aria-pressed', 'true');
    readout.textContent = detail;
  }
  let highlighted = false;
  for (const r of series) {
    const short = mode === 'monthly' ? 'T' + Number(r.period.slice(-2))
      : mode === 'quarterly' ? r.period.slice(-2) : r.period;
    const period = mode === 'monthly' ? 'Tháng ' + short.slice(1) + '/' + r.period.slice(0, 4)
      : mode === 'quarterly' ? 'Quý ' + short.slice(1) + '/' + r.period.slice(0, 4) : 'Năm ' + r.period;
    const detail = period + ' · ' + r.count + ' hợp đồng · ' + formatUsd(r.amountUsd);
    const column = makeButton('', 'report-column', () => select(column, detail));
    column.setAttribute('aria-label', detail);
    column.setAttribute('aria-pressed', 'false');
    column.addEventListener('focus', () => select(column, detail));
    column.addEventListener('pointerenter', () => select(column, detail));
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 32 160');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const bar = document.createElementNS(svgNS, 'rect');
    const height = Math.max(0, r.amountUsd / top * 160);
    bar.setAttribute('width', '32');
    bar.setAttribute('height', height);
    bar.setAttribute('y', 160 - height);
    bar.setAttribute('rx', '3');
    svg.append(bar);
    column.append(svg, element('span', '', short));
    columns.append(column);
    if (!highlighted && r.amountUsd === max) {
      select(column, detail);
      highlighted = true;
    }
  }
  plot.append(grid, columns);
  wrapper.append(axis, plot);
  const chart = element('div', 'report-chart-container');
  chart.append(wrapper, readout);
  return chart;
}

const periods = { monthly: 'Tháng', quarterly: 'Quý', yearly: 'Năm' };

function revenuePanel(data, state, load) {
  const { signedRevenue, year, asOf } = data;
  const tabs = element('div', 'report-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Kỳ báo cáo');
  const { card, body } = createPanel({ title: 'Giá trị hợp đồng đã ký', actions: [tabs] });
  card.classList.add('report-revenue');
  const filter = element('form', 'report-filter');
  const input = element('input');
  Object.assign(input, { type: 'number', min: '1000', max: '9999', value: String(year), required: true });
  input.setAttribute('aria-label', 'Năm báo cáo');
  const label = element('label', '', 'Năm bắt đầu');
  label.append(input);
  const apply = element('button', 'btn-sm', 'Xem');
  apply.type = 'submit';
  apply.setAttribute('aria-label', 'Xem báo cáo');
  filter.append(label, apply);
  input.addEventListener('input', () => input.setCustomValidity(''));
  filter.addEventListener('submit', event => {
    event.preventDefault();
    if (!/^[1-9]\d{3}$/.test(input.value)) {
      input.setCustomValidity('Nhập năm gồm 4 chữ số từ 1000 đến 9999.');
      input.reportValidity();
      return;
    }
    load(input.value);
  });
  const display = element('div', 'report-period');
  const content = element('div', 'report-period-content');
  body.append(display, content);
  function show(mode) {
    state.mode = mode;
    for (const button of tabs.children) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    const series = signedRevenue[mode];
    const annual = mode === 'yearly';
    const amount = series.reduce((sum, row) => sum + row.amountUsd, 0);
    const contracts = series.reduce((sum, row) => sum + row.count, 0);
    const value = element('div', 'report-period-value');
    value.append(element('strong', '', formatUsd(amount)),
      element('span', '', contracts + ' hợp đồng · ' + (annual ? 'Tất cả các năm' : 'Năm ' + year)));
    display.replaceChildren(value);
    if (!annual) display.append(filter);
    content.replaceChildren();
    if (series.some(r => r.amountUsd > 0)) {
      content.append(periodChart(series, mode));
    } else {
      const empty = element('div', 'report-empty');
      empty.append(icon('chart'), element('span', '', contracts ? 'Chưa có giá trị USD để vẽ biểu đồ.'
        : annual ? 'Chưa có hợp đồng đã ký có ngày bắt đầu.' : 'Chưa có hợp đồng bắt đầu trong năm ' + year + '.'));
      const latest = signedRevenue.yearly.at(-1)?.period;
      if (!annual && !contracts && latest && latest !== String(year)) {
        empty.append(makeButton('Xem năm ' + latest, 'btn-sm primary', () => load(latest)));
      }
      content.append(empty);
    }
    const details = element('details', 'report-details');
    const rows = series.map(r => [r.period, r.count, r.amountUsd]);
    const headers = ['Kỳ', 'Số hợp đồng', 'Giá trị (USD)'];
    details.append(element('summary', '', 'Xem bảng theo ' + periods[mode].toLowerCase()),
      createTable(headers, rows.map(([date, count, usd]) => [date, count, formatUsd(usd)]),
        'Chưa có dữ liệu theo năm.', { search: false }));
    const exportButton = csvButton('bảng theo ' + periods[mode].toLowerCase(),
      'tai-tro-' + mode + '-' + (annual ? asOf : year), headers, rows);
    const footer = element('div', 'report-period-footer');
    footer.append(details, exportButton);
    content.append(footer);
  }
  for (const [key, label] of Object.entries(periods)) {
    const tab = makeButton(label, 'report-tab', () => show(key));
    tab.dataset.mode = key;
    tabs.append(tab);
  }
  show(state.mode);
  body.append(element('p', 'report-muted', 'Tính toàn bộ giá trị một lần theo ngày bắt đầu hợp đồng. Số tiền thực thu có thể khác.'));
  return card;
}

function detailPanels({ staffPerformance, expiringSponsorships, asOf, summary }) {
  const headers = ['Người phụ trách', 'Cơ hội', 'Đang mở', 'Đã ký', 'Từ chối', 'Tỷ lệ ký (%)', 'Đã ký (USD)', 'Điểm TB'];
  const owners = new Map(staffPerformance.map(r => [r.ownerId, r.ownerName]));
  const staffRows = staffPerformance.map(r => [r.ownerName || 'Chưa phân công', r.totalCount, r.openCount,
    r.signedCount, r.rejectedCount, r.conversionRatePct, r.signedRevenueUsd, r.averageScore]);
  const staff = createPanel({
    title: 'Hiệu suất theo người phụ trách',
    actions: [csvButton('hiệu suất', 'hieu-suat-' + asOf, headers, staffRows)],
  });
  staff.body.append(createTable(headers, staffRows.map(([name, total, open, signed, rejected, rate, usd, score]) =>
    [name, total, open, signed, rejected, percent(rate), formatUsd(usd), score ?? '—']),
  'Chưa có cơ hội để tính hiệu suất.'));
  const dates = ['Hợp đồng', 'Người phụ trách', 'Hết hạn', 'Số ngày còn lại'];
  const expiringRows = expiringSponsorships.map(r => [r.name, owners.get(r.ownerId) || 'Chưa phân công',
    r.contractEndDate, r.daysRemaining]);
  const expiring = createPanel({
    title: 'Hợp đồng hết hạn trong 30 ngày',
    actions: [makeTag(String(summary.expiringCount), summary.expiringCount ? 'yellow' : 'gray'),
      csvButton('hợp đồng sắp hết hạn', 'sap-het-han-' + asOf, dates, expiringRows)],
  });
  expiring.body.append(createTable(dates, expiringRows.map(([name, owner, end, days]) => [
    name, owner, formatDate(end), makeTag(days === 0 ? 'Hôm nay' : days + ' ngày', days <= 7 ? 'red' : days <= 14 ? 'yellow' : 'blue'),
  ]), 'Không có hợp đồng tài trợ nào sắp hết hạn trong 30 ngày tới.'));
  expiring.card.tabIndex = -1;
  expiring.card.setAttribute('aria-label', 'Hợp đồng hết hạn trong 30 ngày');
  expiring.card.classList.add('report-expiring');
  return { expiring: expiring.card, staff: staff.card };
}

export async function renderReports({ container, actionsEl, preset }) {
  let jumpToExpiry = preset?.alert === 'EXPIRING_SPONSORSHIPS';
  const root = element('section', 'reports');
  const message = element('p', 'report-message');
  message.setAttribute('role', 'status');
  const content = element('div', 'report-content');
  root.append(message, content);
  container.replaceChildren(root);
  const state = { mode: 'monthly', year: null };
  const refresh = makeButton('Làm mới', 'btn-secondary', () => load(state.year));
  refresh.prepend(icon('refresh'));
  actionsEl.replaceChildren(refresh);

  async function load(year) {
    if (refresh.disabled) return;
    refresh.disabled = true;
    root.setAttribute('aria-busy', 'true');
    content.inert = true;
    message.hidden = false;
    message.textContent = 'Đang tổng hợp số liệu…';
    try {
      const { ok, data } = await getJson('/portal-api/reports' + (year ? '?year=' + year : ''));
      if (!ok) {
        content.replaceChildren();
        message.textContent = data?.error || 'Không tải được báo cáo. Hãy chọn Làm mới để thử lại.';
        return;
      }
      const charts = element('div', 'report-charts');
      charts.append(revenuePanel(data, state, load), pipeline(data));
      const { expiring, staff } = detailPanels(data);
      const tables = data.summary.expiringCount ? [expiring, staff] : [staff, expiring];
      content.replaceChildren(...overview(data, expiring), charts, ...tables);
      state.year = data.year;
      message.hidden = true;
      if (jumpToExpiry && root.isConnected) {
        jumpToExpiry = false;
        content.inert = false;
        expiring.focus({ preventScroll: true });
        expiring.scrollIntoView({ block: 'start' });
      }
    } catch {
      content.replaceChildren();
      message.textContent = 'Không tải được báo cáo. Hãy chọn Làm mới để thử lại.';
    } finally {
      content.inert = false;
      refresh.disabled = false;
      root.setAttribute('aria-busy', 'false');
    }
  }
  await load();
}
