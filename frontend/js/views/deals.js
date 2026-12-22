import { patchJson, postJson, delJson, setStatus } from '../api.js';
import { openModal } from '../modal.js';
import { makeButton } from '../uiTable.js';

const api = '/portal-api/partnership/';
const choice = (value, label) => ({ value, label });
const select = (name, label, value, options) => ({ name, label, type: 'select', value: value || '', options });
const money = (name, label, value) => ({ name, label, type: 'number', value: value ?? 0, min: 0, step: '0.000001' });
const nameField = (label, value) => ({ name: 'name', label, value, required: true });
export const fullName = p => [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Chưa rõ tên';

export function partnershipForms({ session, statusEl, reload, directory, pipeline, teams, managerMode }) {
  const { companies, people, canEdit, canAssignOwner } = directory;
  const { staffMembers, canAssignAndEvaluate, canCreate } = pipeline;
  const { partnerType, evaluationStatus, opportunityStage } = session.enumOptions;
  const admin = session.roleLabel === 'Admin';
  const writable = companies.filter(c => canEdit && (admin || !c.owner_id || c.owner_id === session.memberId));
  const writableIds = new Set(writable.map(c => c.id));
  const businessChoices = writable.map(c => choice(c.id, c.name));
  const warnReview = 'Sau khi thay đổi, cơ hội sẽ về trạng thái chờ đánh giá và mất điểm cùng nhận xét cũ.';

  function ownerField(record) {
    const options = [choice('', 'Chưa phân công'), ...staffMembers.map(s => choice(s.id, [s.full_name, s.email].filter(Boolean).join(' · ')))];
    if (admin && session.memberId) options.push(choice(session.memberId, session.fullName || session.email));
    // The roster endpoint can omit the current owner, e.g. an administrator.
    if (record?.owner_id && !options.some(s => s.value === record.owner_id)) {
      options.push(choice(record.owner_id, record.owner_name || record.owner_email || 'Người phụ trách hiện tại'));
    }
    return select('ownerId', 'Người phụ trách phía CLB', record?.owner_id, options);
  }

  function teamField(record) {
    const options = [choice('', 'Chung CLB'), ...teams.map(t => choice(t.id, t.name))];
    if (record?.team_id && !options.some(t => t.value === record.team_id)) {
      options.push(choice(record.team_id, record.team_name || 'Đội hiện tại'));
    }
    return select('teamId', 'Đội thụ hưởng', record?.team_id, options);
  }

  function edit({ title, path, fields, method = postJson, submitLabel, note, validate }) {
    openModal({
      title, fields, submitLabel,
      async onSubmit(values, showError) {
        const error = validate?.(values);
        if (error) { showError(error); return false; }
        const response = await method(api + path, values);
        if (!response.ok) { showError(response.data.error || 'Không thể lưu thay đổi.'); return false; }
        setStatus(statusEl, 'success', response.data.message);
        try {
          await reload();
        } catch {
          setStatus(statusEl, 'error', 'Đã lưu thay đổi nhưng chưa tải lại được dữ liệu. Vui lòng làm mới trang.');
        }
      },
    });
    const body = document.getElementById('modal-fields');
    if (note) {
      const message = document.createElement('p');
      message.className = 'deal-note';
      message.textContent = note;
      body.prepend(message);
    }
    return body;
  }

  function remove(path, name, kind) {
    return makeButton('Xóa', 'btn-sm danger', () => edit({
      title: 'Xóa ' + kind + '?', fields: [], path, method: delJson,
      note: 'Bạn sắp xóa “' + name + '”. Bạn sẽ không thể khôi phục từ giao diện này.',
      submitLabel: 'Xác nhận xóa',
    }));
  }

  function opportunity(record, stage = record?.stage || 'NEW', companyId = record?.company_id) {
    const companyOptions = [choice('', 'Chưa chọn đối tác'), ...businessChoices];
    if (record?.company_id && !writableIds.has(record.company_id)) {
      companyOptions.push(choice(record.company_id, record.company_name || 'Đối tác hiện tại'));
    }
    const body = edit({
      title: record ? 'Cập nhật cơ hội' : 'Tạo cơ hội hợp tác',
      submitLabel: record ? 'Lưu thay đổi' : 'Tạo cơ hội',
      path: record ? 'opportunities/' + record.id : 'opportunities',
      method: record ? patchJson : postJson,
      note: record && record.evaluation_status !== 'PENDING_REVIEW' ? warnReview : '',
      fields: [
        nameField('Tên cơ hội', record?.name),
        select('stage', 'Giai đoạn', stage, opportunityStage),
        money('amountUsd', 'Giá trị (USD)', record?.amount_usd),
        ...(!record ? [teamField(), ...(canAssignAndEvaluate ? [ownerField()] : [])] : []),
        select('companyId', 'Đối tác', companyId, companyOptions),
        select('pointOfContactId', 'Đại diện đối tác', '', []),
        ...[['closeDate', 'Ngày chốt'], ['contractStartDate', 'Bắt đầu hợp đồng'], ['contractEndDate', 'Kết thúc hợp đồng']]
          .map(([name, label]) => ({ name, label, type: 'date', value: record?.[name]?.slice(0, 10) })),
        { name: 'committedBenefits', label: 'Quyền lợi cam kết', type: 'textarea', value: record?.committedBenefits },
      ],
      validate(v) {
        if (v.name.trim().length < 2) return 'Tên cơ hội cần ít nhất 2 ký tự.';
        if (v.contractStartDate && v.contractEndDate && v.contractEndDate < v.contractStartDate) {
          return 'Ngày kết thúc phải từ ngày bắt đầu hợp đồng trở đi.';
        }
        if (v.stage === 'PROPOSAL' && (!v.companyId || !(Number(v.amountUsd) > 0) || !v.contractStartDate || !v.contractEndDate)) {
          return 'Để ký kết, hãy chọn đối tác, nhập giá trị lớn hơn 0 và đủ hai ngày hợp đồng.';
        }
      },
    });

    const company = body.querySelector('[name=companyId]');
    const contact = body.querySelector('[name=pointOfContactId]');
    function updateContacts() {
      // After handover, staff can retain an existing link but cannot add one
      // to another employee's company.
      const matches = people.filter(p => company.value && p.company_id === company.value &&
        (writableIds.has(company.value) || p.id === record?.point_of_contact_id));
      const hint = !company.value ? 'Chọn đối tác trước' : matches.length ? 'Chưa chọn đại diện' : 'Chưa có đại diện khả dụng';
      contact.replaceChildren(new Option(hint, ''));
      for (const p of matches) contact.add(new Option([fullName(p), p.email || p.job_title].filter(Boolean).join(' · '), p.id));
      if (record?.point_of_contact_id && company.value === record.company_id) {
        if (!matches.some(p => p.id === record.point_of_contact_id)) {
          contact.add(new Option(record.contact_name || 'Đại diện hiện tại', record.point_of_contact_id));
        }
        contact.value = record.point_of_contact_id;
      } else if (matches.length === 1 && (!record || company.value !== record.company_id)) {
        contact.value = matches[0].id;
      }
    }
    company.addEventListener('change', updateContacts);
    updateContacts();
    const phase = body.querySelector('[name=stage]');
    const signing = document.createElement('small');
    signing.className = 'deal-hint';
    signing.textContent = 'Ký kết cần có đối tác, giá trị dương và đủ hai ngày hợp đồng.';
    phase.after(signing);
    const updateStage = () => { signing.hidden = phase.value !== 'PROPOSAL'; };
    phase.addEventListener('change', updateStage);
    updateStage();
  }

  function evaluate(o) {
    const body = edit({
      title: 'Đánh giá · ' + o.name, path: 'opportunities/' + o.id + '/evaluate', submitLabel: 'Lưu đánh giá',
      fields: [
        select('evaluationStatus', 'Kết quả', o.evaluation_status, evaluationStatus),
        { name: 'evaluationScore', label: 'Điểm (1–5)', type: 'number', min: 1, max: 5, value: o.evaluation_score },
        { name: 'evaluationNote', label: 'Nhận xét (tối đa 500 ký tự)', type: 'textarea', value: o.evaluation_note },
      ],
      validate(v) {
        if (v.evaluationStatus !== 'PENDING_REVIEW' && !/^[1-5]$/.test(v.evaluationScore || '')) return 'Hãy chọn điểm từ 1 đến 5.';
        if (v.evaluationStatus === 'PENDING_REVIEW' && o.evaluation_status === 'PENDING_REVIEW') return 'Hãy chọn kết quả đánh giá.';
      },
    });
    const status = body.querySelector('[name=evaluationStatus]');
    const score = body.querySelector('[name=evaluationScore]');
    const note = body.querySelector('[name=evaluationNote]');
    note.maxLength = 500;
    const hint = document.createElement('small');
    hint.className = 'deal-hint';
    hint.textContent = o.evaluation_status === 'PENDING_REVIEW' ? 'Chọn kết quả để chấm điểm.' : 'Lưu trạng thái này sẽ xóa điểm và nhận xét.';
    status.after(hint);
    const update = () => {
      const pending = status.value === 'PENDING_REVIEW';
      hint.hidden = !pending;
      score.disabled = note.disabled = pending;
      score.required = !pending;
    };
    status.addEventListener('change', update);
    update();
  }

  function company(c) {
    edit({
      title: c ? 'Cập nhật đối tác' : 'Thêm đối tác', path: c ? 'companies/' + c.id : 'companies',
      method: c ? patchJson : postJson, submitLabel: c ? 'Lưu thay đổi' : 'Thêm đối tác',
      fields: [
        nameField('Tên doanh nghiệp', c?.name),
        select('partnerType', 'Phân loại', c?.partnerType || 'NHA_TAI_TRO_CHINH', partnerType),
        { name: 'domainUrl', label: 'Website', value: c?.domain_url, placeholder: 'https://example.com' },
        { name: 'city', label: 'Thành phố', value: c?.city },
        money('annualRevenueUsd', 'Doanh thu năm (USD)', c?.annual_revenue_usd),
        ...(!c && canAssignOwner ? [ownerField()] : []),
      ],
    });
  }

  function person(p, companyId = p?.company_id) {
    edit({
      title: p ? 'Cập nhật liên hệ' : 'Thêm liên hệ', path: p ? 'people/' + p.id : 'people', method: p ? patchJson : postJson,
      submitLabel: p ? 'Lưu thay đổi' : 'Thêm liên hệ',
      fields: [
        { name: 'firstName', label: 'Tên', value: p?.first_name, required: true },
        { name: 'lastName', label: 'Họ', value: p?.last_name },
        { ...select('companyId', 'Doanh nghiệp', companyId, [choice('', 'Chọn đối tác'), ...businessChoices]), required: true },
        { name: 'jobTitle', label: 'Chức vụ', value: p?.job_title },
        { name: 'email', label: 'Email', type: 'email', value: p?.email },
        { name: 'phone', label: 'Số điện thoại', type: 'tel', value: p?.phone },
      ],
    });
  }

  const editable = o => o.canEdit && !managerMode;
  function opportunityActions(o) {
    const buttons = [];
    if (editable(o)) buttons.push(makeButton('Cập nhật', 'btn-sm primary', () => opportunity(o)));
    if (canAssignAndEvaluate && o.canAssignAndEvaluate) {
      buttons.push(
        makeButton('Phân công', 'btn-sm', () => edit({
          title: 'Phân công · ' + o.name, path: 'opportunities/' + o.id + '/assign',
          fields: [ownerField(o), teamField(o)], note: o.evaluation_status !== 'PENDING_REVIEW' ? warnReview : '',
          submitLabel: 'Phân công',
        })),
        makeButton('Đánh giá', 'btn-sm success', () => evaluate(o))
      );
    }
    if (editable(o)) buttons.push(remove('opportunities/' + o.id, o.name, 'cơ hội'));
    return buttons;
  }

  function companyActions(c) {
    const buttons = [];
    const allowed = writableIds.has(c.id);
    if (allowed) {
      buttons.push(makeButton('Sửa', 'btn-sm', () => company(c)), makeButton('Thêm liên hệ', 'btn-sm', () => person(null, c.id)));
      if (canCreate) buttons.push(makeButton('Tạo cơ hội', 'btn-sm primary', () => opportunity(null, 'NEW', c.id)));
    }
    if (canAssignOwner) buttons.push(makeButton('Phân công', 'btn-sm', () => edit({
      title: 'Phân công · ' + c.name, path: 'companies/' + c.id + '/assign-owner', fields: [ownerField(c)], submitLabel: 'Phân công',
    })));
    if (allowed && !Number(c.contact_count) && !Number(c.opp_count)) buttons.push(remove('companies/' + c.id, c.name, 'đối tác'));
    return buttons;
  }

  function personActions(p) {
    if (!(p.company_id ? writableIds.has(p.company_id) : canEdit)) return [];
    const buttons = [];
    if (writable.length) buttons.push(makeButton('Sửa', 'btn-sm', () => person(p)));
    buttons.push(remove('people/' + p.id, fullName(p), 'liên hệ'));
    return buttons;
  }

  return { company, person, opportunity, editable, opportunityActions, companyActions, personActions, writableIds };
}
