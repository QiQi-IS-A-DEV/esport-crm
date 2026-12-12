import { getJson, postJson, patchJson, delJson, setStatus, clearStatus, formatEnum, formatDate } from '../api.js';
import { openModal } from '../modal.js';
import { makeTag, makeButton, createPanel, createTable } from '../uiTable.js';

const STATUS_COLOR = { ACTIVE: 'green', RECRUITING: 'yellow', INACTIVE: 'gray', EXPIRED: 'red', TERMINATED: 'red' };

export async function renderTeamsSection({ container, actionsEl, statusEl, session }) {
  const { ok, data } = await getJson('/portal-api/teams');
  if (!ok) return setStatus(statusEl, 'error', data.error || 'Không tải được danh sách đội tuyển.');

  const enums = session.enumOptions || {};
  const reload = () => renderTeamsSection({ container, actionsEl, statusEl, session });

  if (data.canEdit) {
    actionsEl.appendChild(makeButton('+ Tạo đội tuyển', 'primary-btn compact', () => openTeamModal(null, enums, statusEl, reload)));
  }

  const panel = createPanel({ title: `Danh sách Đội tuyển (${data.teams.length})` });
  const rows = data.teams.map((t) => {
    const row = [
      t.name,
      makeTag(formatEnum(enums.gameTitle, t.gameTitle), 'blue'),
      t.teamManager || '—',
      makeTag(formatEnum(enums.teamStatus, t.teamStatus), STATUS_COLOR[t.teamStatus] || 'gray'),
      `${t.player_count} (${t.active_player_count} Active)`,
      t.contactEmail || t.contactPhone || '—',
    ];
    if (data.canEdit) {
      const act = document.createElement('div');
      act.className = 'inline-actions';
      act.append(
        makeButton('Sửa', 'btn-sm', () => openTeamModal(t, enums, statusEl, reload)),
        makeButton('Xóa', 'btn-sm danger', async () => {
          clearStatus(statusEl);
          const res = await delJson(`/portal-api/teams/${t.id}`);
          if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
          setStatus(statusEl, 'success', res.data.message);
          await reload();
        })
      );
      row.push(act);
    }
    return row;
  });

  const headers = ['Tên đội', 'Bộ môn', 'Quản lý', 'Trạng thái', 'Tuyển thủ', 'Liên hệ'];
  if (data.canEdit) headers.push('Thao tác');
  panel.body.appendChild(createTable(headers, rows, 'Chưa có đội tuyển nào trong phạm vi phụ trách của bạn.'));
  container.replaceChildren(panel.card);
}

function openTeamModal(team, enums, statusEl, reload) {
  openModal({
    title: team ? `Cập nhật đội: ${team.name}` : 'Tạo đội tuyển mới',
    fields: [
      { name: 'name', label: 'Tên đội tuyển', value: team?.name || '', required: true },
      { name: 'gameTitle', label: 'Bộ môn', type: 'select', value: team?.gameTitle || 'LIEN_MINH', options: enums.gameTitle || [] },
      { name: 'teamManager', label: 'Quản lý đội (Team Manager)', value: team?.teamManager || '' },
      { name: 'teamStatus', label: 'Trạng thái', type: 'select', value: team?.teamStatus || 'RECRUITING', options: enums.teamStatus || [] },
      { name: 'contactEmail', label: 'Email liên hệ', type: 'email', value: team?.contactEmail || '' },
      { name: 'contactPhone', label: 'Số điện thoại', type: 'tel', value: team?.contactPhone || '' },
    ],
    onSubmit: async (vals, showErr) => {
      const res = team ? await patchJson(`/portal-api/teams/${team.id}`, vals) : await postJson('/portal-api/teams', vals);
      if (!res.ok) { showErr(res.data.error); return false; }
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    },
  });
}

export async function renderPlayersSection({ container, actionsEl, statusEl, session }) {
  const [playersRes, teamsRes] = await Promise.all([getJson('/portal-api/players'), getJson('/portal-api/teams')]);
  if (!playersRes.ok) return setStatus(statusEl, 'error', playersRes.data.error || 'Không tải được tuyển thủ.');

  const enums = session.enumOptions || {};
  const teams = teamsRes.ok ? teamsRes.data.teams : [];
  const canEdit = playersRes.data.canEdit;
  const reload = () => renderPlayersSection({ container, actionsEl, statusEl, session });

  if (canEdit && teams.length > 0) {
    actionsEl.appendChild(makeButton('+ Thêm tuyển thủ', 'primary-btn compact', () => openPlayerModal(null, teams, enums, statusEl, reload)));
  }

  const panel = createPanel({ title: `Danh sách Tuyển thủ & Hợp đồng (${playersRes.data.players.length})` });
  const rows = playersRes.data.players.map((p) => {
    const row = [
      p.name,
      p.nickname || '—',
      p.inGameRole || '—',
      p.team_name || 'Tự do',
      p.contractStatus ? makeTag(formatEnum(enums.contractStatus, p.contractStatus), STATUS_COLOR[p.contractStatus] || 'gray') : '—',
      p.contractStartDate || p.contractEndDate ? `${formatDate(p.contractStartDate)} → ${formatDate(p.contractEndDate)}` : '—',
      p.email || '—',
    ];
    if (canEdit) {
      const act = document.createElement('div');
      act.className = 'inline-actions';
      act.append(
        makeButton('Sửa / HĐ', 'btn-sm', () => openPlayerModal(p, teams, enums, statusEl, reload)),
        makeButton('Xóa', 'btn-sm danger', async () => {
          clearStatus(statusEl);
          const res = await delJson(`/portal-api/players/${p.id}`);
          if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
          setStatus(statusEl, 'success', res.data.message);
          await reload();
        })
      );
      row.push(act);
    }
    return row;
  });

  const headers = ['Họ tên', 'IGN', 'Vị trí', 'Đội tuyển', 'Hợp đồng', 'Thời hạn HĐ', 'Email'];
  if (canEdit) headers.push('Thao tác');
  panel.body.appendChild(createTable(headers, rows, 'Chưa có tuyển thủ nào thuộc phạm vi đội bạn quản lý.'));
  container.replaceChildren(panel.card);
}

function openPlayerModal(player, teams, enums, statusEl, reload) {
  openModal({
    title: player ? `Hồ sơ & Hợp đồng: ${player.nickname || player.name}` : 'Thêm tuyển thủ mới',
    fields: [
      { name: 'name', label: 'Họ và tên', value: player?.name || '', required: true },
      { name: 'nickname', label: 'Nickname (IGN)', value: player?.nickname || '', required: true },
      { name: 'inGameRole', label: 'Vị trí thi đấu', value: player?.inGameRole || '' },
      { name: 'teamId', label: 'Đội tuyển trực thuộc', type: 'select', value: player?.teamId || teams[0]?.id || '', required: true, options: teams.map((t) => ({ value: t.id, label: t.name })) },
      { name: 'email', label: 'Email', type: 'email', value: player?.email || '' },
      { name: 'phone', label: 'Số điện thoại', type: 'tel', value: player?.phone || '' },
      { name: 'dateOfBirth', label: 'Ngày sinh (≥ 14 tuổi)', type: 'date', value: player?.dateOfBirth ? String(player.dateOfBirth).slice(0, 10) : '' },
      { name: 'contractStatus', label: 'Trạng thái hợp đồng', type: 'select', value: player?.contractStatus || '', options: [{ value: '', label: 'Chưa ký' }, ...(enums.contractStatus || [])] },
      { name: 'contractStartDate', label: 'Ngày bắt đầu HĐ', type: 'date', value: player?.contractStartDate ? String(player.contractStartDate).slice(0, 10) : '' },
      { name: 'contractEndDate', label: 'Ngày kết thúc HĐ', type: 'date', value: player?.contractEndDate ? String(player.contractEndDate).slice(0, 10) : '' },
    ],
    onSubmit: async (vals, showErr) => {
      const res = player ? await patchJson(`/portal-api/players/${player.id}`, vals) : await postJson('/portal-api/players', vals);
      if (!res.ok) { showErr(res.data.error); return false; }
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    },
  });
}

export async function renderApplicationsSection({ container, statusEl }) {
  const { ok, data } = await getJson('/portal-api/teamops/data');
  if (!ok) return setStatus(statusEl, 'error', data.error || 'Không tải được đơn gia nhập.');

  const reload = () => renderApplicationsSection({ container, statusEl });
  const panel = createPanel({ title: 'Đơn Tuyển thủ xin gia nhập đội (theo phạm vi phụ trách)' });
  const rows = data.apps.map((a) => {
    const color = a.status === 'APPROVED' ? 'green' : a.status === 'REJECTED' ? 'red' : 'yellow';
    const act = a.status === 'PENDING'
      ? (() => {
          const w = document.createElement('div');
          w.className = 'inline-actions';
          w.append(
            makeButton('Nhận vào đội', 'btn-sm success', async () => {
              const res = await postJson('/portal-api/teamops/decide', { applicationId: a.id, action: 'APPROVE' });
              if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
              setStatus(statusEl, 'success', res.data.message);
              await reload();
            }),
            makeButton('Từ chối', 'btn-sm danger', async () => {
              const res = await postJson('/portal-api/teamops/decide', { applicationId: a.id, action: 'REJECT' });
              if (!res.ok) return setStatus(statusEl, 'error', res.data.error);
              setStatus(statusEl, 'success', res.data.message);
              await reload();
            })
          );
          return w;
        })()
      : 'Đã xử lý';

    return [`${a.player_name || ''} (${a.player_email})`, `${a.player_nickname || ''} • ${a.player_role || '—'}`, a.team_name || '—', a.message || '—', makeTag(a.status, color), act];
  });

  panel.body.appendChild(createTable(['Tuyển thủ', 'IGN / Vị trí', 'Đội xin vào', 'Lời nhắn', 'Trạng thái', 'Thao tác'], rows, 'Chưa có đơn ứng tuyển nào.'));
  container.replaceChildren(panel.card);
}
