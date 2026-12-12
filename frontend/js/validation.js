import { clearStatus } from './api.js';

export function setupTabs(tabs, panels, statusEl) {
  function activateTab(tab) {
    tabs.forEach((t) => t.setAttribute('aria-selected', t === tab ? 'true' : 'false'));
    panels.forEach((p) => { p.hidden = p.getAttribute('aria-labelledby') !== tab.id; });
    clearStatus(statusEl);
  }

  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        const next = tabs[(idx + 1) % tabs.length];
        next.focus();
        activateTab(next);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const prev = tabs[(idx - 1 + tabs.length) % tabs.length];
        prev.focus();
        activateTab(prev);
      }
    });
  });
}

export function setupPasswordToggles() {
  document.querySelectorAll('.toggle-pw-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.textContent = show ? 'Ẩn' : 'Hiện';
    });
  });
}

export function wireFormValidation(form) {
  form.querySelectorAll('input').forEach((el) => {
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
