import { getJson, patchJson, formatDate, setStatus } from '../api.js';
import { createPanel, createTable, makeButton } from '../uiTable.js';
import { openModal } from '../modal.js';

const labels = {
  SIGN: 'Ký hợp đồng', RENEW: 'Gia hạn', TERMINATE: 'Chấm dứt hợp đồng',
  TRANSFER: 'Chuyển đội', EXIT: 'Rời đội', JOIN: 'Gia nhập đội', CREATE: 'Tạo hồ sơ',
  DELETE: 'Xóa hồ sơ', UPDATE: 'Cập nhật hồ sơ',
};

export function contractActions(p, teams, statusEl, reload) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Đội & Hợp đồng';
  details.append(summary);
  const active = p.contractStatus === 'ACTIVE';
  const receiving = teams.filter(team => ['ACTIVE', 'RECRUITING'].includes(team.teamStatus));
  const canSign = receiving.some(team => team.id === p.teamId);
  const options = receiving.filter(t => t.id !== p.teamId)
    .map(t => ({ value: t.id, label: t.name }));
  const end = { name: 'contractEndDate', label: 'Ngày kết thúc mới', type: 'date', required: true };
  function addAction(action, fields = []) {
    const label = action === 'TRANSFER' && !p.teamId ? 'Gia nhập đội' : labels[action];
    const danger = action === 'EXIT' || action === 'TERMINATE';
    details.append(makeButton(label, danger ? 'btn-sm danger' : 'btn-sm', () => openModal({
      title: label + ' · ' + (p.nickname || p.name),
      submitLabel: label, danger,
      fields: [...fields, { name: 'reason', type: 'textarea', label: 'Ghi chú cho tuyển thủ (tối đa 500 ký tự)', maxLength: 500 }],
      async onSubmit(values, showError) {
        if (action === 'RENEW' && values.contractEndDate <= p.contractEndDate) {
          showError('Ngày kết thúc mới phải sau ' + formatDate(p.contractEndDate) + '.');
          return false;
        }
        if (action === 'SIGN' && values.contractEndDate < values.contractStartDate) {
          showError('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
          return false;
        }
        const res = await patchJson('/portal-api/players/' + p.id, { action, ...values });
        if (!res.ok) { showError(res.data.error); return false; }
        setStatus(statusEl, 'success', res.data.message);
        await reload();
      },
    })));
  }
  if (active) {
    if (canSign && p.contractEndDate) addAction('RENEW', [end]);
    addAction('TERMINATE');
  } else {
    if (p.contractStatus === 'EXPIRED' && p.contractEndDate && canSign) addAction('RENEW', [end]);
    if (p.teamId) {
      if (canSign) addAction('SIGN', [{ name: 'contractStartDate', label: 'Ngày bắt đầu', type: 'date', required: true }, end]);
      addAction('EXIT');
    }
    if (options.length) addAction('TRANSFER', [{ name: 'teamId', label: 'Đội mới', type: 'select',
      options: [{ value: '', label: 'Chọn đội tuyển' }, ...options], required: true }]);
  }
  const history = makeButton('Lịch sử', 'btn-sm', async () => {
    history.disabled = true;
    try { await showHistory(p, teams, statusEl); }
    finally { history.disabled = false; }
  });
  details.append(history);
  return details;
}

export async function showHistory(p, teams, statusEl) {
  const { ok, data } = await getJson('/portal-api/players/' + p.id + '/history');
  if (!statusEl.isConnected) return;
  if (!ok) return setStatus(statusEl, 'error', data.error);
  const dialog = document.createElement('dialog');
  dialog.className = 'twenty-dialog';
  dialog.setAttribute('aria-label', 'Lịch sử đội và hợp đồng');
  const close = makeButton('Đóng', 'btn-sm', () => dialog.close());
  const panel = createPanel({ title: 'Lịch sử · ' + (p.nickname || p.name), actions: [close] });
  const teamName = id => teams.find(t => t.id === id)?.name || (id ? 'Đội cũ' : 'Tự do');
  const states = { ACTIVE: 'Còn hiệu lực', TERMINATED: 'Đã chấm dứt', EXPIRED: 'Hết hạn', UNSIGNED: 'Chưa ký' };
  const rows = data.history.map(h => {
    const c = h.after_contract || {};
    return [formatDate(h.created_at), labels[h.action] || h.action,
      (h.from_team_name || teamName(h.from_team_id)) + ' → ' + (h.to_team_name || teamName(h.to_team_id)),
      states[c.contractStatus] || '—', formatDate(c.contractEndDate), h.reason || '—'];
  });
  panel.body.append(createTable(['Ngày', 'Thao tác', 'Đội', 'Hợp đồng', 'Hết hạn', 'Ghi chú'], rows, 'Chưa có thay đổi.'));
  dialog.append(panel.card);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
