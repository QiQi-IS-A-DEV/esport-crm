import { getJson, postJson, setStatus, clearStatus, formatDate } from '../api.js';
import { makeTag, makeButton, createPanel, createTable } from '../uiTable.js';
import { openModal } from '../modal.js';
import { showHistory } from './contracts.js';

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

export async function renderPlayerProfileSection({ container, statusEl }) {
  const { ok, data } = await getJson('/portal-api/player/dashboard');
  if (!ok) return setStatus(statusEl, 'error', data.error || 'Không tải được hồ sơ.');
  const p = data.player || {};

  const contractPanel = createPanel({
    title: 'Đội tuyển & Hợp đồng của tôi',
    actions: [makeButton('Lịch sử', 'btn-sm', () => showHistory(p, data.teams, statusEl))],
  });
  const kv = document.createElement('div');
  kv.className = 'kv-list';
  [
    ['Đội tuyển hiện tại', p.team_name ? `${p.team_name} (${p.team_game || ''})` : 'Chưa gia nhập đội'],
    ['Quản lý đội', p.team_manager || '—'],
    ['Trạng thái hợp đồng', p.contractStatus || 'Chưa có hợp đồng'],
    ['Ngày bắt đầu', formatDate(p.contractStartDate)],
    ['Ngày kết thúc', formatDate(p.contractEndDate)],
  ].forEach(([k, v]) => {
    const row = document.createElement('div'); row.className = 'kv-row';
    const sk = document.createElement('span'); sk.textContent = k;
    const sv = document.createElement('strong'); sv.textContent = v;
    row.append(sk, sv);
    kv.appendChild(row);
  });
  contractPanel.body.appendChild(kv);

  const formPanel = createPanel({
    title: 'Cập nhật hồ sơ Tuyển thủ',
    actions: [makeButton('Đổi mật khẩu', 'btn-sm', () => changePassword(statusEl))],
  });
  const form = document.createElement('form');
  form.noValidate = true;

  const makeField = (label, name, type, value, required = false) => {
    const f = document.createElement('div'); f.className = 'field';
    const l = document.createElement('label'); l.textContent = required ? `${label} *` : label;
    const i = document.createElement('input'); i.type = type; i.name = name; i.value = value ?? '';
    if (required) i.required = true;
    f.append(l, i);
    return f;
  };

  const grid = document.createElement('div'); grid.className = 'two-col';
  grid.append(
    makeField('Nickname (IGN)', 'nickname', 'text', p.nickname || '', true),
    makeField('Vị trí thi đấu', 'inGameRole', 'text', p.inGameRole || ''),
    makeField('Số điện thoại', 'phone', 'tel', p.phone || ''),
    makeField('Ngày sinh (≥ 14 tuổi)', 'dateOfBirth', 'date', p.dateOfBirth ? String(p.dateOfBirth).slice(0, 10) : '')
  );

  const btn = document.createElement('button');
  btn.type = 'submit'; btn.className = 'primary-btn compact'; btn.textContent = 'Lưu hồ sơ';
  form.append(grid, btn);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearStatus(statusEl);
    const fd = new FormData(form);
    const res = await postJson('/portal-api/player/profile', {
      nickname: fd.get('nickname'),
      inGameRole: fd.get('inGameRole'),
      phone: fd.get('phone'),
      dateOfBirth: fd.get('dateOfBirth') || null,
    });
    if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
    setStatus(statusEl, 'success', res.data.message);
    await renderPlayerProfileSection({ container, statusEl });
  });

  formPanel.body.appendChild(form);
  container.replaceChildren(contractPanel.card, formPanel.card);
}

export async function renderPlayerApplySection({ container, statusEl }) {
  const { ok, data } = await getJson('/portal-api/player/dashboard');
  if (!ok) return setStatus(statusEl, 'error', data.error);

  const reload = () => renderPlayerApplySection({ container, statusEl });
  const applyPanel = createPanel({ title: 'Ứng tuyển vào Đội tuyển đang mở' });
  const form = document.createElement('form');

  const selField = document.createElement('div'); selField.className = 'field';
  const selLbl = document.createElement('label'); selLbl.textContent = 'Chọn Đội tuyển *';
  const sel = document.createElement('select'); sel.name = 'teamId'; sel.required = true;
  const pendingTeams = new Set(data.applications.filter(a => a.status === 'PENDING').map(a => a.team_id));
  data.teams.filter(t => !pendingTeams.has(t.id)).forEach((t) => {
    const o = document.createElement('option');
    o.value = t.id;
    o.textContent = `${t.name} (${t.gameTitle} — ${t.teamStatus})`;
    sel.appendChild(o);
  });
  selField.append(selLbl, sel);

  const msgField = document.createElement('div'); msgField.className = 'field';
  const msgLbl = document.createElement('label'); msgLbl.textContent = 'Lời nhắn gửi Team Manager';
  const msgInp = document.createElement('input'); msgInp.type = 'text'; msgInp.name = 'message'; msgInp.maxLength = 300;
  msgInp.placeholder = 'VD: Rank Cao Thủ, sẵn sàng tryout tối thứ 2–7...';
  msgField.append(msgLbl, msgInp);

  const sub = document.createElement('button'); sub.type = 'submit'; sub.className = 'primary-btn compact'; sub.textContent = 'Gửi đơn gia nhập';
  form.append(selField, msgField, sub);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearStatus(statusEl);
    const fd = new FormData(form);
    if (sub.disabled) return;
    sub.disabled = true;
    try {
      const res = await postJson('/portal-api/player/apply', { teamId: fd.get('teamId'), message: fd.get('message') });
      if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    } catch {
      setStatus(statusEl, 'error', 'Mất kết nối. Hãy kiểm tra lịch sử đơn trước khi gửi lại.');
    } finally {
      sub.disabled = false;
    }
  });
  if (data.player?.teamId || data.player?.contractStatus === 'ACTIVE') {
    applyPanel.body.textContent = 'Bạn cần rời đội và hoàn tất hợp đồng hiện tại trước khi ứng tuyển.';
  } else if (!sel.options.length) {
    applyPanel.body.textContent = 'Hiện không có đội nào khác đang nhận đơn.';
  } else {
    applyPanel.body.appendChild(form);
  }

  const histPanel = createPanel({ title: 'Lịch sử đơn ứng tuyển' });
  const rows = data.applications.map((a) => {
    const color = a.status === 'APPROVED' ? 'green' : a.status === 'REJECTED' ? 'red' : 'yellow';
    const act = a.status === 'PENDING'
      ? makeButton('Hủy đơn', 'btn-sm danger', async () => {
          const res = await postJson(`/portal-api/player/applications/${a.id}/withdraw`, {});
          if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
          setStatus(statusEl, 'success', res.data.message);
          await reload();
        })
      : a.rejection_reason || '—';
    return [a.team_name || '—', a.team_game || '—', a.message || '—', makeTag(a.status, color), act];
  });
  histPanel.body.appendChild(createTable(['Đội tuyển', 'Bộ môn', 'Lời nhắn', 'Trạng thái', 'Thao tác / Lý do'], rows, 'Bạn chưa gửi đơn ứng tuyển nào.'));
  container.replaceChildren(applyPanel.card, histPanel.card);
}
