import { setStatus, clearStatus } from './api.js';

const dialog = document.getElementById('app-modal');
const form = document.getElementById('modal-form');
const titleEl = document.getElementById('modal-title');
const fieldsEl = document.getElementById('modal-fields');
const errEl = document.getElementById('modal-error');
const closeBtn = document.getElementById('modal-close-btn');
const cancelBtn = document.getElementById('modal-cancel-btn');
const submitBtn = document.getElementById('modal-submit-btn');

let activeHandler = null;
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  activeHandler = null;
  fieldsEl.replaceChildren();
  titleEl.textContent = '';
  clearStatus(errEl);
});

dialog.addEventListener('cancel', event => {
  if (submitBtn.disabled) event.preventDefault();
});
closeBtn.addEventListener('click', () => dialog.close());
cancelBtn.addEventListener('click', () => dialog.close());

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearStatus(errEl);
  if (!activeHandler || submitBtn.disabled || !form.reportValidity()) return;

  const handle = activeHandler;
  submitBtn.disabled = closeBtn.disabled = cancelBtn.disabled = true;
  try {
    const fd = new FormData(form);
    const values = {};
    for (const [k, v] of fd.entries()) {
      if (Object.prototype.hasOwnProperty.call(values, k)) {
        values[k] = Array.isArray(values[k]) ? [...values[k], v] : [values[k], v];
      } else {
        values[k] = v;
      }
    }
    form.querySelectorAll('input[type="checkbox"][data-multi="true"]').forEach((cb) => {
      const name = cb.name;
      values[name] = Array.from(form.querySelectorAll(`input[name="${name}"]:checked`)).map((x) => x.value);
    });
    fieldsEl.inert = true;
    const ok = await handle(values, msg => {
      if (handle === activeHandler) setStatus(errEl, 'error', msg);
    });
    if (ok !== false && handle === activeHandler) dialog.close();
  } catch {
    if (handle === activeHandler) setStatus(errEl, 'error', 'Không thể xác nhận kết quả. Hãy tải lại dữ liệu trước khi thử lại.');
  } finally {
    if (handle === activeHandler) {
      fieldsEl.inert = false;
      submitBtn.disabled = closeBtn.disabled = cancelBtn.disabled = false;
    }
  }
});

export function openModal({ title, fields, submitLabel = 'Lưu thay đổi', onSubmit, danger = false }) {
  titleEl.textContent = title;
  submitBtn.textContent = submitLabel;
  submitBtn.classList.toggle('danger', danger || /^(?:Xác nhận )?(Xóa|Khóa|Từ chối|Chấm dứt|Rút đơn|Rời đội)/i.test(submitLabel));
  clearStatus(errEl);
  fieldsEl.replaceChildren();

  fields.forEach((f) => {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const lbl = document.createElement('label');
    lbl.textContent = f.required ? `${f.label} *` : f.label;
    lbl.htmlFor = `mf-${f.name}`;
    wrap.appendChild(lbl);

    if (f.type === 'select') {
      const sel = document.createElement('select');
      sel.id = `mf-${f.name}`;
      sel.name = f.name;
      if (f.required) sel.required = true;
      (f.options || []).forEach((opt) => {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (String(opt.value) === String(f.value ?? '')) o.selected = true;
        sel.appendChild(o);
      });
      wrap.appendChild(sel);
    } else if (f.type === 'checkboxes') {
      const box = document.createElement('div');
      box.className = 'checkbox-list';
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', f.label);
      const selectedSet = new Set((f.value || []).map(String));
      (f.options || []).forEach((opt) => {
        const item = document.createElement('label');
        item.className = 'checkbox-item';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.name = f.name;
        cb.value = opt.value;
        cb.dataset.multi = 'true';
        cb.checked = selectedSet.has(String(opt.value));
        const sp = document.createElement('span');
        sp.textContent = opt.label;
        item.append(cb, sp);
        box.appendChild(item);
      });
      wrap.appendChild(box);
    } else if (f.type === 'textarea') {
      const ta = document.createElement('textarea');
      ta.id = `mf-${f.name}`;
      ta.name = f.name;
      ta.rows = 3;
      ta.required = !!f.required;
      if (f.maxLength) ta.maxLength = f.maxLength;
      ta.value = f.value ?? '';
      if (f.placeholder) ta.placeholder = f.placeholder;
      wrap.appendChild(ta);
    } else {
      const inp = document.createElement('input');
      inp.id = `mf-${f.name}`;
      inp.type = f.type || 'text';
      if (f.maxLength) inp.maxLength = f.maxLength;
      if (f.autocomplete) inp.autocomplete = f.autocomplete;
      inp.name = f.name;
      inp.value = f.value ?? '';
      if (f.required) inp.required = true;
      if (f.placeholder) inp.placeholder = f.placeholder;
      if (f.min !== undefined) inp.min = String(f.min);
      if (f.max !== undefined) inp.max = String(f.max);
      if (f.step !== undefined) inp.step = String(f.step);
      wrap.appendChild(inp);
    }
    fieldsEl.appendChild(wrap);
  });

  activeHandler = onSubmit;
  fieldsEl.inert = false;
  submitBtn.disabled = closeBtn.disabled = cancelBtn.disabled = false;
  fieldsEl.scrollTop = 0;
  dialog.showModal();
}
