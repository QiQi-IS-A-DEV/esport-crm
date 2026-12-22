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
  const options = teams.filter(t => t.id !== p.teamId && t.teamStatus !== 'INACTIVE')
    .map(t => ({ value: t.id, label: t.name }));
  const end = { name: 'contractEndDate', label: 'Ngày kết thúc mới', type: 'date', required: true };
  function addAction(action, fields = []) {
    details.append(makeButton(labels[action], 'btn-sm', () => openModal({
      title: labels[action] + ': ' + p.nickname,
      submitLabel: labels[action],
      fields: [...fields, { name: 'reason', label: 'Ghi chú cho tuyển thủ' }],
      async onSubmit(values, showError) {
        const res = await patchJson('/portal-api/players/' + p.id, { action, ...values });
        if (!res.ok) { showError(res.data.error); return false; }
        setStatus(statusEl, 'success', res.data.message);
        await reload();
      },
    })));
  }
  if (active) {
    addAction('RENEW', [end]);
    addAction('TERMINATE');
  } else {
    if (p.contractStatus === 'EXPIRED' && p.contractEndDate && p.teamId) addAction('RENEW', [end]);
    if (p.teamId) {
      addAction('SIGN', [{ name: 'contractStartDate', label: 'Ngày bắt đầu', type: 'date', required: true }, end]);
      addAction('EXIT');
    }
    if (options.length) addAction('TRANSFER', [{ name: 'teamId', label: 'Đội mới', type: 'select', options, required: true }]);
  }
  details.append(makeButton('Lịch sử', 'btn-sm', () => showHistory(p, teams, statusEl)));
  return details;
}

export async function showHistory(p, teams, statusEl) {
  const { ok, data } = await getJson('/portal-api/players/' + p.id + '/history');
  if (!ok) return setStatus(statusEl, 'error', data.error);
  const dialog = document.createElement('dialog');
  dialog.className = 'twenty-dialog';
  const close = makeButton('Đóng', 'btn-sm', () => dialog.close());
  const panel = createPanel({ title: 'Lịch sử: ' + p.nickname, actions: [close] });
  const teamName = id => teams.find(t => t.id === id)?.name || (id ? 'Đội cũ' : 'Tự do');
  const rows = data.history.map(h => {
    const c = h.after_contract || {};
    return [formatDate(h.created_at), labels[h.action] || h.action,
      (h.from_team_name || teamName(h.from_team_id)) + ' → ' + (h.to_team_name || teamName(h.to_team_id)),
      c.contractStatus || '—', formatDate(c.contractEndDate), h.reason || '—'];
  });
  panel.body.append(createTable(['Ngày', 'Thao tác', 'Đội', 'Hợp đồng', 'Hết hạn', 'Ghi chú'], rows, 'Chưa có thay đổi.'));
  dialog.append(panel.card);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
