import { getJson, formatDate, formatUsd } from '../api.js';
import { createPanel, createTable, makeButton } from '../uiTable.js';

export async function renderReports({ container, actionsEl }) {
  const root = document.createElement('section');
  root.className = 'reports';
  container.replaceChildren(root);
  const year = document.createElement('input');
  year.type = 'number';
  year.min = '1000';
  year.max = '9999';
  year.setAttribute('aria-label', 'Năm báo cáo');
  year.value = String(new Date().getFullYear());
  const loadBtn = makeButton('Xem báo cáo', 'btn-sm', load);
  actionsEl.replaceChildren('Năm bắt đầu hợp đồng ', year, loadBtn);
  async function load() {
    if (!year.value || !year.reportValidity()) return;
    year.disabled = loadBtn.disabled = true;
    root.textContent = 'Đang tổng hợp số liệu…';
    try {
      const { ok, data } = await getJson('/portal-api/reports?year=' + year.value);
      if (!ok) { root.textContent = data.error || 'Không tải được báo cáo.'; return; }
      const { summary, signedRevenue, staffPerformance, expiringSponsorships } = data;
      const intro = document.createElement('p');
      intro.textContent = (data.scope === 'mine' ? 'Cơ hội của bạn' : 'Toàn bộ cơ hội') +
        ' • ' + formatDate(data.asOf) + '. Bộ lọc năm áp dụng cho bảng tháng và quý theo ngày bắt đầu hợp đồng.';
      const stats = document.createElement('section');
      stats.className = 'stats-grid';
      for (const [name, value] of [
        ['Giá trị đã ký', formatUsd(summary.signedRevenueUsd)],
        ['Đã ký / Tổng cơ hội', summary.signedCount + ' / ' + summary.totalCount],
        ['Tỷ lệ ký trên tổng cơ hội', percent(summary.conversionRatePct)],
        ['Tỷ lệ ký trên số đã chốt', percent(summary.winRatePct)],
        ['Hết hạn trong 30 ngày', summary.expiringCount],
      ]) {
        const card = document.createElement('div');
        card.className = 'stat-card';
        const label = document.createElement('span');
        label.className = 'stat-label';
        label.textContent = name;
        const figure = document.createElement('strong');
        figure.className = 'stat-value';
        figure.textContent = value;
        card.append(label, figure);
        stats.append(card);
      }
      root.replaceChildren(intro, stats);
      if (summary.missingStartDateCount || summary.missingUsdCount) {
        const missing = document.createElement('p');
        missing.textContent = 'Hợp đồng thiếu ngày bắt đầu: ' + summary.missingStartDateCount +
          ' (không xếp kỳ). Hợp đồng thiếu giá trị USD: ' + summary.missingUsdCount + ' (không cộng tiền).';
        root.append(missing);
      }
      function table(title, headers, rows) {
        const panel = createPanel({ title });
        panel.body.append(createTable(headers, rows, 'Không có dữ liệu.'));
        root.append(panel.card);
      }
      for (const [label, series] of [['quý', signedRevenue.quarterly], ['tháng', signedRevenue.monthly], ['năm', signedRevenue.yearly]]) {
        table('Giá trị hợp đồng theo ' + label, ['Kỳ', 'Số hợp đồng', 'Giá trị'],
          series.map(r => [r.period, r.count, formatUsd(r.amountUsd)]));
      }
      table('Hiệu suất theo người phụ trách', ['Nhân viên', 'Cơ hội', 'Đã ký', 'Từ chối', 'Tỷ lệ ký', 'Giá trị', 'Điểm TB'],
        staffPerformance.map(r => [r.ownerName || 'Chưa phân công', r.totalCount, r.signedCount,
          r.rejectedCount, percent(r.conversionRatePct), formatUsd(r.signedRevenueUsd), r.averageScore ?? '—']));
      table('Hợp đồng tài trợ sắp hết hạn', ['Hợp đồng', 'Hết hạn', 'Số ngày còn lại'],
        expiringSponsorships.map(r => [r.name, formatDate(r.contractEndDate), r.daysRemaining]));
    } catch {
      root.textContent = 'Không tải được báo cáo. Vui lòng thử lại.';
    } finally {
      year.disabled = loadBtn.disabled = false;
    }
  }
  await load();
}

function percent(n) {
  return n == null ? '—' : n.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '%';
}
