import { getJson, postJson, putJson, setStatus, clearStatus, formatUsd, formatDate } from '../api.js';
import { openModal } from '../modal.js';
import { makeTag, makeButton, createPanel, createTable } from '../uiTable.js';

function makeRoleSelect(roles, selectedLabel) {
  const sel = document.createElement('select');
  sel.className = 'inline-select';
  roles.forEach((r) => {
    const opt = document.createElement('option');
    opt.value = r.label;
    opt.textContent = r.label;
    if (r.label === selectedLabel) opt.selected = true;
    sel.appendChild(opt);
  });
  return sel;
}

export async function renderAdminOverview({ container, statusEl }) {
  const { ok, data } = await getJson('/portal-api/admin/data');
  if (!ok) return setStatus(statusEl, 'error', data.error || 'Không tải được dữ liệu Admin.');
  const s = data.summary;

  const stats = document.createElement('section');
  stats.className = 'stats-grid';
  [
    ['Đội tuyển', s.teams],
    ['Tuyển thủ', s.players],
    ['Nhà tài trợ', s.companies],
    ['Cơ hội hợp tác', s.opportunities],
    ['Đã ký kết (Ký Kết)', formatUsd(s.signedRevenueUsd)],
    ['Role chờ duyệt', s.pendingRoles],
    ['Đơn vào đội chờ duyệt', s.pendingApps],
  ].forEach(([label, val]) => {
    const card = document.createElement('div');
    card.className = 'stat-card';
    const sp = document.createElement('span'); sp.className = 'stat-label'; sp.textContent = label;
    const st = document.createElement('strong'); st.className = 'stat-value'; st.textContent = String(val);
    card.append(sp, st);
    stats.appendChild(card);
  });

  const reqPanel = buildRoleRequestsPanel(data, () => renderAdminOverview({ container, statusEl }), statusEl);
  container.replaceChildren(stats, reqPanel);
}

function buildRoleRequestsPanel(data, reload, statusEl) {
  const panel = createPanel({ title: 'Yêu cầu duyệt Role (Nhân viên / Quản lý)' });
  const rows = data.requests.map((r) => {
    const statusColor = r.status === 'APPROVED' ? 'green' : r.status === 'REJECTED' ? 'red' : 'yellow';
    const act = document.createElement('div');
    act.className = 'inline-actions';
    const sel = makeRoleSelect(data.roles.filter(role => ['Partnership Staff', 'Partnership Manager', 'Team Operations Staff'].includes(role.label)), r.requested_role_label);
    const okBtn = makeButton('Duyệt & Cấp', 'btn-sm success', async () => {
      clearStatus(statusEl);
      const res = await postJson('/portal-api/admin/decide', { requestId: r.id, action: 'APPROVE', roleLabel: sel.value });
      if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    });
    const noBtn = makeButton('Từ chối', 'btn-sm danger', async () => {
      clearStatus(statusEl);
      const res = await postJson('/portal-api/admin/decide', { requestId: r.id, action: 'REJECT' });
      if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    });
    if (r.status === 'PENDING') act.append(sel, okBtn, noBtn);
    else act.textContent = 'Đã xử lý';
    return [r.full_name, r.email, r.requested_role_label, makeTag(r.status, statusColor), act];
  });
  panel.body.appendChild(createTable(['Họ tên', 'Email', 'Role xin cấp', 'Trạng thái', 'Thao tác'], rows, 'Chưa có yêu cầu duyệt Role nào.'));
  return panel.card;
}

export async function renderAdminUsers({ container, statusEl, session }) {
  const { ok, data } = await getJson('/portal-api/admin/data');
  if (!ok) return setStatus(statusEl, 'error', data.error || 'Không tải được danh sách người dùng.');

  const reload = () => renderAdminUsers({ container, statusEl, session });
  const reqPanel = buildRoleRequestsPanel(data, reload, statusEl);
  const memPanel = createPanel({ title: 'Tài khoản Workspace, Phân quyền & Phạm vi Đội tuyển' });

  const teamNameById = Object.fromEntries(data.teams.map((t) => [t.id, t.name]));
  const rows = data.members.map((m) => {
    const fullName = `${m.first_name || ''} ${m.last_name || ''}`.trim() || '—';
    const scopeText = m.current_role === 'Admin'
      ? 'Toàn hệ thống'
      : (m.assigned_team_ids.length > 0 ? m.assigned_team_ids.map((id) => teamNameById[id] || id).join(', ') : 'Chưa gán đội');
    const statusTag = m.is_active ? makeTag('Hoạt động', 'green') : makeTag('Đã khóa', 'red');

    const actions = document.createElement('div');
    actions.className = 'inline-actions';
    const sel = makeRoleSelect(data.roles, m.current_role);
    const saveRoleBtn = makeButton('Lưu Role', 'btn-sm primary', async () => {
      clearStatus(statusEl);
      const res = await postJson('/portal-api/admin/decide', { memberId: m.member_id, action: 'APPROVE', roleLabel: sel.value });
      if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    });
    const blocked = data.requests.some(r => r.workspace_member_id === m.member_id && r.status !== 'APPROVED');
    if (m.member_id !== session.memberId && !blocked) actions.append(sel, saveRoleBtn);

    if (m.current_role !== 'Admin') {
      actions.appendChild(makeButton('Gán đội', 'btn-sm', () => {
        openModal({
          title: `Phạm vi đội tuyển: ${fullName}`,
          fields: [{
            name: 'teamIds',
            label: 'Chọn các đội tuyển được phép xem/quản lý',
            type: 'checkboxes',
            value: m.assigned_team_ids,
            options: data.teams.map((t) => ({ value: t.id, label: `${t.name} (${t.gameTitle})` })),
          }],
          onSubmit: async (vals, showErr) => {
            const res = await putJson(`/portal-api/admin/users/${m.member_id}/scopes`, { teamIds: vals.teamIds || [] });
            if (!res.ok) { showErr(res.data.error); return false; }
            setStatus(statusEl, 'success', res.data.message);
            await reload();
          },
        });
      }));

      if (m.member_id !== session.memberId) {
        actions.appendChild(makeButton(m.is_active ? 'Khóa' : 'Mở khóa', m.is_active ? 'btn-sm danger' : 'btn-sm success', async () => {
          clearStatus(statusEl);
          const res = await postJson(`/portal-api/admin/users/${m.member_id}/status`, { isActive: !m.is_active });
          if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
          setStatus(statusEl, 'success', res.data.message);
          await reload();
        }));
      }
    }

    return [fullName, m.email, makeTag(m.current_role, 'blue'), scopeText, statusTag, actions];
  });

  memPanel.body.appendChild(createTable(['Thành viên', 'Email', 'Role', 'Phạm vi Đội', 'Trạng thái', 'Thao tác'], rows));
  const players = createPanel({ title: 'Tài khoản tuyển thủ' });
  const accounts = data.playerAccounts.map(account => {
    const button = makeButton(account.is_active ? 'Khóa' : 'Mở khóa', 'btn-sm', async () => {
      button.disabled = true;
      try {
        const res = await postJson('/portal-api/admin/player-accounts/' + account.id + '/status', { isActive: !account.is_active });
        if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
        setStatus(statusEl, 'success', res.data.message);
        await reload();
      } catch {
        setStatus(statusEl, 'error', 'Không xác nhận được trạng thái tài khoản. Hãy tải lại danh sách.');
      } finally { button.disabled = false; }
    });
    return [account.nickname || account.full_name, account.email, account.team_name || '—',
      account.is_active ? 'Hoạt động' : 'Đã khóa', account.nickname ? button : 'Không còn hồ sơ'];
  });
  players.body.append(createTable(['Tuyển thủ', 'Email', 'Đội', 'Trạng thái', 'Thao tác'], accounts, 'Chưa có tài khoản tuyển thủ.'));
  container.replaceChildren(reqPanel, memPanel.card, players.card);
}

export async function renderAdminAudit({ container, statusEl }) {
  const { ok, data } = await getJson('/portal-api/admin/data');
  if (!ok) return setStatus(statusEl, 'error', data.error);
  const panel = createPanel({ title: 'Nhật ký hoạt động hệ thống (Audit Log)' });
  const rows = (data.auditLogs || []).map((l) => [
    `${formatDate(l.created_at)} ${String(l.created_at).slice(11, 19)}`,
    l.actor_email,
    makeTag(l.actor_role, 'gray'),
    makeTag(l.action, 'blue'),
    `${l.target_type}${l.target_id ? ` (${String(l.target_id).slice(0, 8)}…)` : ''}`,
    JSON.stringify(l.details || {}),
  ]);
  panel.body.appendChild(createTable(['Thời gian', 'Người thực hiện', 'Vai trò', 'Hành động', 'Đối tượng', 'Chi tiết'], rows));
  container.replaceChildren(panel.card);
}
