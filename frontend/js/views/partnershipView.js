import { getJson, postJson, patchJson, setStatus, clearStatus, formatEnum, formatUsd, formatDate } from '../api.js';
import { openModal } from '../modal.js';
import { makeTag, makeButton, createPanel, createTable } from '../uiTable.js';

const STAGE_COLOR = { NEW: 'blue', SCREENING: 'purple', MEETING: 'yellow', PROPOSAL: 'green', CUSTOMER: 'red' };
const EVAL_COLOR = { PENDING_REVIEW: 'gray', APPROVED: 'green', NEEDS_REVISION: 'yellow', REJECTED: 'red' };

export async function renderPipelineSection({ container, actionsEl, statusEl, session, managerMode = false }) {
  const [oppsRes, compRes, teamsRes] = await Promise.all([
    getJson('/portal-api/partnership/opportunities'),
    getJson('/portal-api/partnership/companies'),
    getJson('/portal-api/teams'),
  ]);
  if (!oppsRes.ok) return setStatus(statusEl, 'error', oppsRes.data.error || 'Không tải được Pipeline.');

  const enums = session.enumOptions || {};
  const { opportunities, pipelineSummary, staffMembers, canCreate, canAssignAndEvaluate } = oppsRes.data;
  const companies = compRes.ok ? compRes.data.companies : [];
  const people = compRes.ok ? compRes.data.people : [];
  const teams = teamsRes.ok ? teamsRes.data.teams : [];
  const reload = () => renderPipelineSection({ container, actionsEl, statusEl, session, managerMode });
  actionsEl.replaceChildren();

  if (canCreate && !managerMode) {
    actionsEl.appendChild(makeButton('+ Tạo cơ hội hợp tác', 'primary-btn compact', () => openOppModal(null, companies, people, teams, enums, statusEl, reload)));
  }

  const stats = document.createElement('section');
  stats.className = 'stats-grid';
  pipelineSummary.forEach((st) => {
    const card = document.createElement('div');
    card.className = 'stat-card';
    const lbl = document.createElement('span'); lbl.className = 'stat-label'; lbl.textContent = `${st.label} (${st.count})`;
    const val = document.createElement('strong'); val.className = 'stat-value'; val.textContent = formatUsd(st.totalUsd);
    card.append(lbl, val);
    stats.appendChild(card);
  });

  const panel = createPanel({ title: managerMode ? 'Giám sát Pipeline, Phân công & Đánh giá Cơ hội' : 'Danh sách Cơ hội Hợp tác & Hợp đồng' });
  const rows = opportunities.map((o) => {
    const evalLabel = formatEnum(enums.evaluationStatus, o.evaluation_status);
    const evalText = o.evaluation_score ? `${evalLabel} (${o.evaluation_score}/5)` : evalLabel;

    const act = document.createElement('div');
    act.className = 'inline-actions';
    if (o.canEdit && !managerMode) {
      act.appendChild(makeButton('Cập nhật', 'btn-sm', () => openOppModal(o, companies, people, teams, enums, statusEl, reload)));
    }
    if (canAssignAndEvaluate && o.canAssignAndEvaluate) {
      act.append(
        makeButton('Phân công', 'btn-sm primary', () => {
          openModal({
            title: `Phân công phụ trách: ${o.name}`,
            fields: [
              { name: 'ownerId', label: 'Nhân viên phụ trách (Partnership Staff)', type: 'select', value: o.owner_id || '', options: [{ value: '', label: '— Chưa phân công —' }, ...staffMembers.map((s) => ({ value: s.id, label: `${s.full_name} (${s.email})` }))] },
              { name: 'teamId', label: 'Đội tuyển thụ hưởng (tùy chọn)', type: 'select', value: o.team_id || '', options: [{ value: '', label: '— Chung CLB —' }, ...teams.map((t) => ({ value: t.id, label: t.name }))] },
            ],
            onSubmit: async (vals, showErr) => {
              const res = await postJson(`/portal-api/partnership/opportunities/${o.id}/assign`, vals);
              if (!res.ok) { showErr(res.data.error); return false; }
              setStatus(statusEl, 'success', res.data.message);
              await reload();
            },
          });
        }),
        makeButton('Đánh giá', 'btn-sm success', () => {
          openModal({
            title: `Đánh giá kết quả: ${o.name}`,
            fields: [
              { name: 'evaluationStatus', label: 'Kết quả đánh giá', type: 'select', value: o.evaluation_status || 'PENDING_REVIEW', options: enums.evaluationStatus || [] },
              { name: 'evaluationScore', label: 'Điểm đánh giá (1–5)', type: 'number', min: 1, max: 5, value: o.evaluation_score ?? 4 },
              { name: 'evaluationNote', label: 'Nhận xét của Manager', type: 'textarea', value: o.evaluation_note || '' },
            ],
            onSubmit: async (vals, showErr) => {
              const res = await postJson(`/portal-api/partnership/opportunities/${o.id}/evaluate`, vals);
              if (!res.ok) { showErr(res.data.error); return false; }
              setStatus(statusEl, 'success', res.data.message);
              await reload();
            },
          });
        })
      );
    }

    return [
      o.name,
      `${o.company_name || '—'}${o.contact_name ? ` • ${o.contact_name}` : ''}`,
      makeTag(formatEnum(enums.opportunityStage, o.stage), STAGE_COLOR[o.stage] || 'gray'),
      formatUsd(o.amount_usd),
      o.contractDuration || (o.contractStartDate ? `${formatDate(o.contractStartDate)} → ${formatDate(o.contractEndDate)}` : '—'),
      o.owner_name || 'Chưa gán',
      makeTag(evalText, EVAL_COLOR[o.evaluation_status] || 'gray'),
      act.children.length > 0 ? act : 'Chỉ xem',
    ];
  });

  panel.body.appendChild(createTable(['Cơ hội', 'Đối tác / Liên hệ', 'Giai đoạn', 'Giá trị', 'Thời hạn HĐ', 'Phụ trách', 'Đánh giá', 'Thao tác'], rows));
  container.replaceChildren(stats, panel.card);
}

function openOppModal(opp, companies, people, teams, enums, statusEl, reload) {
  openModal({
    title: opp ? `Cập nhật cơ hội: ${opp.name}` : 'Tạo cơ hội hợp tác mới',
    fields: [
      { name: 'name', label: 'Tên cơ hội hợp tác', value: opp?.name || '', required: true },
      { name: 'stage', label: 'Giai đoạn Pipeline', type: 'select', value: opp?.stage || 'NEW', options: enums.opportunityStage || [] },
      { name: 'amountUsd', label: 'Giá trị hợp đồng (USD)', type: 'number', step: '0.000001', min: 0, value: opp?.amount_usd ?? 0 },
      ...(!opp ? [{ name: 'teamId', label: 'Đội tuyển thụ hưởng', type: 'select', options: [{ value: '', label: 'Chung CLB' }, ...teams.map(t => ({ value: t.id, label: t.name }))] }] : []),
      { name: 'companyId', label: 'Nhà tài trợ / Công ty', type: 'select', value: opp?.company_id || '', options: [{ value: '', label: '— Chọn công ty —' }, ...companies.map((c) => ({ value: c.id, label: c.name }))] },
      { name: 'pointOfContactId', label: 'Người đại diện liên hệ', type: 'select', value: opp?.point_of_contact_id || '', options: [{ value: '', label: '— Chọn người liên hệ —' }, ...people.map((p) => ({ value: p.id, label: `${p.first_name || ''} ${p.last_name || ''} (${p.company_name || ''})` }))] },
      { name: 'closeDate', label: 'Ngày chốt cơ hội', type: 'date', value: opp?.closeDate?.slice(0, 10) || '' },
      { name: 'contractStartDate', label: 'Ngày bắt đầu hợp đồng', type: 'date', value: opp?.contractStartDate ? String(opp.contractStartDate).slice(0, 10) : '' },
      { name: 'contractEndDate', label: 'Ngày kết thúc hợp đồng', type: 'date', value: opp?.contractEndDate ? String(opp.contractEndDate).slice(0, 10) : '' },
      { name: 'committedBenefits', label: 'Quyền lợi cam kết (Committed Benefits)', type: 'textarea', value: opp?.committedBenefits || '' },
    ],
    onSubmit: async (vals, showErr) => {
      const res = opp ? await patchJson(`/portal-api/partnership/opportunities/${opp.id}`, vals) : await postJson('/portal-api/partnership/opportunities', vals);
      if (!res.ok) { showErr(res.data.error); return false; }
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    },
  });
}

export async function renderCompaniesSection({ container, actionsEl, statusEl, session }) {
  const [compRes, oppsRes] = await Promise.all([
    getJson('/portal-api/partnership/companies'),
    getJson('/portal-api/partnership/opportunities'),
  ]);
  if (!compRes.ok) return setStatus(statusEl, 'error', compRes.data.error);

  const enums = session.enumOptions || {};
  const { companies, people, canEdit, canAssignOwner } = compRes.data;
  const editable = companies.filter(c => canEdit && (!c.owner_id || c.owner_id === session.memberId || session.roleLabel === 'Admin'));
  const editableIds = new Set(editable.map(c => c.id));
  const staffMembers = oppsRes.ok ? oppsRes.data.staffMembers : [];
  const reload = () => renderCompaniesSection({ container, actionsEl, statusEl, session });

  if (canEdit) {
    actionsEl.append(
      makeButton('+ Thêm nhà tài trợ', 'primary-btn compact', () => openCompanyModal(null, enums, statusEl, reload)),
      makeButton('+ Thêm người đại diện', 'btn-secondary', () => openPersonModal(null, editable, statusEl, reload))
    );
  }

  const cPanel = createPanel({ title: `Nhà tài trợ & Đối tác (${companies.length})` });
  const cRows = companies.map((c) => {
    const act = document.createElement('div');
    act.className = 'inline-actions';
    if (editableIds.has(c.id)) act.appendChild(makeButton('Sửa', 'btn-sm', () => openCompanyModal(c, enums, statusEl, reload)));
    if (canAssignOwner) {
      act.appendChild(makeButton('Phân công', 'btn-sm primary', () => {
        openModal({
          title: `Phân công phụ trách đối tác: ${c.name}`,
          fields: [{ name: 'ownerId', label: 'Nhân viên phụ trách', type: 'select', value: c.owner_id || '', options: [{ value: '', label: '— Chưa phân công —' }, ...staffMembers.map((s) => ({ value: s.id, label: s.full_name }))] }],
          onSubmit: async (vals, showErr) => {
            const res = await postJson(`/portal-api/partnership/companies/${c.id}/assign-owner`, vals);
            if (!res.ok) { showErr(res.data.error); return false; }
            setStatus(statusEl, 'success', res.data.message);
            await reload();
          },
        });
      }));
    }
    return [c.name, makeTag(formatEnum(enums.partnerType, c.partnerType), 'purple'), `${c.contact_count} người`, `${c.opp_count} cơ hội`, c.owner_name || 'Chưa gán', act.children.length ? act : 'Chỉ xem'];
  });
  cPanel.body.appendChild(createTable(['Tên đối tác', 'Phân loại', 'Đại diện', 'Cơ hội', 'Phụ trách', 'Thao tác'], cRows));

  const pPanel = createPanel({ title: `Người đại diện liên hệ (${people.length})` });
  const pRows = people.map((p) => [
    `${p.first_name || ''} ${p.last_name || ''}`.trim(),
    p.job_title || '—',
    p.company_name || '—',
    p.email || p.phone || '—',
    editableIds.has(p.company_id) ? makeButton('Sửa', 'btn-sm', () => openPersonModal(p, editable, statusEl, reload)) : 'Chỉ xem',
  ]);
  pPanel.body.appendChild(createTable(['Họ tên', 'Chức vụ', 'Doanh nghiệp', 'Email / SĐT', 'Thao tác'], pRows));
  container.replaceChildren(cPanel.card, pPanel.card);
}

function openCompanyModal(c, enums, statusEl, reload) {
  openModal({
    title: c ? `Cập nhật đối tác: ${c.name}` : 'Thêm nhà tài trợ / đối tác',
    fields: [
      { name: 'name', label: 'Tên doanh nghiệp', value: c?.name || '', required: true },
      { name: 'partnerType', label: 'Loại đối tác', type: 'select', value: c?.partnerType || 'NHA_TAI_TRO_CHINH', options: enums.partnerType || [] },
      { name: 'domainUrl', label: 'Website', value: c?.domain_url || '' },
      { name: 'city', label: 'Thành phố', value: c?.city || '' },
      { name: 'annualRevenueUsd', label: 'Doanh thu năm (USD)', type: 'number', min: 0, value: c?.annual_revenue_usd ?? 0 },
    ],
    onSubmit: async (vals, showErr) => {
      const res = c ? await patchJson(`/portal-api/partnership/companies/${c.id}`, vals) : await postJson('/portal-api/partnership/companies', vals);
      if (!res.ok) { showErr(res.data.error); return false; }
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    },
  });
}

function openPersonModal(p, companies, statusEl, reload) {
  openModal({
    title: p ? 'Cập nhật người đại diện' : 'Thêm người đại diện mới',
    fields: [
      { name: 'firstName', label: 'Tên', value: p?.first_name || '', required: true },
      { name: 'lastName', label: 'Họ', value: p?.last_name || '' },
      { name: 'companyId', label: 'Thuộc doanh nghiệp', type: 'select', value: p?.company_id || companies[0]?.id || '', required: true, options: companies.map((c) => ({ value: c.id, label: c.name })) },
      { name: 'jobTitle', label: 'Chức vụ', value: p?.job_title || '' },
      { name: 'email', label: 'Email', type: 'email', value: p?.email || '' },
      { name: 'phone', label: 'Số điện thoại', type: 'tel', value: p?.phone || '' },
    ],
    onSubmit: async (vals, showErr) => {
      const res = p ? await patchJson(`/portal-api/partnership/people/${p.id}`, vals) : await postJson('/portal-api/partnership/people', vals);
      if (!res.ok) { showErr(res.data.error); return false; }
      setStatus(statusEl, 'success', res.data.message);
      await reload();
    },
  });
}
