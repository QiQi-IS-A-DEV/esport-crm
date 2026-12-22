import { clearStatus } from './api.js';
import { icon } from './icons.js';

export function showAuthPanel(panelId) {
  const panel = document.getElementById(panelId);
  for (const item of document.querySelectorAll('.tab-panel')) {
    item.hidden = item !== panel;
  }
  clearStatus(document.getElementById('auth-status'));
  panel.querySelector('h1').focus();
  window.scrollTo(0, 0);
}

export function setupPasswordToggles() {
  document.querySelectorAll('.toggle-pw-btn').forEach((btn) => {
    btn.replaceChildren(icon('eye'));
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
      btn.replaceChildren(icon(show ? 'hide' : 'eye'));
    });
  });
}

export function wireFormValidation(form) {
  form.addEventListener('reset', () => {
    form.querySelectorAll('[aria-invalid]').forEach(el => el.setAttribute('aria-invalid', 'false'));
    form.querySelectorAll('.toggle-pw-btn[aria-pressed=true]').forEach(btn => btn.click());
  });
  form.querySelectorAll('input').forEach((el) => {
    const message = el.closest('.field')?.querySelector('.error-msg');
    if (message) {
      message.id = el.id + '-error';
      el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'), message.id].filter(Boolean).join(' '));
    }
    el.setAttribute('aria-invalid', 'false');
    el.addEventListener('blur', () => {
      el.setAttribute('aria-invalid', el.validity.valid ? 'false' : 'true');
    });
    el.addEventListener('input', () => {
      if (el.getAttribute('aria-invalid') === 'true' && el.validity.valid) {
        el.setAttribute('aria-invalid', 'false');
      }
    });
  });
}

export function validateBeforeSubmit(form) {
  const reqInputs = Array.from(form.querySelectorAll('input[required]'));
  reqInputs.forEach((el) => el.setAttribute('aria-invalid', el.validity.valid ? 'false' : 'true'));
  if (!form.checkValidity()) {
    form.querySelector(':invalid')?.focus();
    return false;
  }
  return true;
}
