import { postJson, setStatus, clearStatus } from './api.js';
import { icon } from './icons.js';
import { validateBeforeSubmit, showAuthPanel } from './validation.js';

export function bindAuthForms({ authStatus, getDashStatus, enterWorkspace, onLoggedOut }) {
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const playerExtraFields = document.getElementById('player-extra-fields');
  const regIgnInput = document.getElementById('reg-ign');

  for (const id of ['login', 'register']) {
    const toggle = document.getElementById('tab-' + id);
    toggle.addEventListener('click', () => showAuthPanel('panel-' + id));
    document.getElementById(id === 'login' ? 'login-submit' : 'reg-submit').append(icon('arrow'));
  }

  function syncRole() {
    const isPlayer = registerForm.elements.requestedRole.value === 'Player';
    playerExtraFields.hidden = !isPlayer;
    regIgnInput.required = isPlayer;
    playerExtraFields.querySelectorAll('input').forEach(input => { input.disabled = !isPlayer; });
  }
  registerForm.addEventListener('change', syncRole);
  syncRole();

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearStatus(authStatus);
    if (!validateBeforeSubmit(loginForm)) return;

    const btn = document.getElementById('login-submit');
    btn.disabled = true;
    try {
      const email = document.getElementById('login-email').value.trim();
      const password = document.getElementById('login-password').value;
      const { ok, data } = await postJson('/portal-api/auth/login', { email, password });

      if (data.isRejected) {
        return setStatus(authStatus, 'error', data.error || 'Admin đã từ chối yêu cầu cấp quyền của bạn.');
      }
      if (!ok) {
        return setStatus(authStatus, 'error', data.error || 'Đăng nhập thất bại.');
      }
      if (data.isPending) {
        return setStatus(
          authStatus,
          'warning',
          `Quản trị viên đang xét duyệt yêu cầu cấp quyền của bạn.`
        );
      }
      loginForm.reset();
      registerForm.reset();
      syncRole();
      await enterWorkspace(data);
    } catch {
      setStatus(authStatus, 'error', 'Không kết nối được tới máy chủ.');
    } finally {
      btn.disabled = false;
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearStatus(authStatus);
    if (!validateBeforeSubmit(registerForm)) return;

    const fd = new FormData(registerForm);
    const payload = {
      fullName: String(fd.get('fullName') || '').trim(),
      email: String(fd.get('email') || '').trim(),
      password: String(fd.get('password') || ''),
      requestedRole: String(fd.get('requestedRole') || 'Player'),
      nickname: String(fd.get('nickname') || '').trim(),
      inGameRole: String(fd.get('inGameRole') || '').trim(),
    };

    const btn = document.getElementById('reg-submit');
    btn.disabled = true;
    try {
      const { ok, data } = await postJson('/portal-api/auth/register', payload);
      if (!ok) {
        return setStatus(authStatus, 'error', data.error || 'Đăng ký thất bại.');
      }
      registerForm.reset();
      syncRole();
      loginForm.reset();
      if (data.autoActivated) {
        await enterWorkspace(data);
        setStatus(getDashStatus(), 'success', 'Chào mừng! Tài khoản Tuyển thủ đã kích hoạt và đồng bộ sang CRM.');
      } else {
        showAuthPanel('panel-login');
        loginForm.elements.email.value = payload.email;
        setStatus(authStatus, 'success', data.message);
      }
    } catch {
      setStatus(authStatus, 'error', 'Không kết nối được tới máy chủ.');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('logout-btn').addEventListener('click', async ({ currentTarget: button }) => {
    button.disabled = true;
    try {
      const { ok, status } = await postJson('/portal-api/auth/logout');
      if (!ok && status !== 401) throw new Error();
      loginForm.reset();
      registerForm.reset();
      syncRole();
      onLoggedOut();
    } catch {
      setStatus(getDashStatus(), 'error', 'Đăng xuất chưa thành công. Kiểm tra kết nối rồi thử lại.');
    } finally {
      button.disabled = false;
    }
  });
}
