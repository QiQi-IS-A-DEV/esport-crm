import { postJson, setStatus, clearStatus } from './api.js';
import { validateBeforeSubmit } from './validation.js';

export function bindAuthForms({ authStatus, dashStatus, enterWorkspace, onLoggedOut }) {
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const playerExtraFields = document.getElementById('player-extra-fields');
  const regIgnInput = document.getElementById('reg-ign');

  registerForm.querySelectorAll('input[name="requestedRole"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      const isPlayer = radio.value === 'Player';
      playerExtraFields.hidden = !isPlayer;
      regIgnInput.required = isPlayer;
    });
  });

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
          `Tài khoản đang ở trạng thái Pending Member (chờ Admin duyệt quyền "${data.requestedRole || ''}").`
        );
      }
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
      if (data.autoActivated) {
        await enterWorkspace(data);
        setStatus(dashStatus, 'success', 'Chào mừng! Tài khoản Tuyển thủ đã kích hoạt và đồng bộ sang CRM.');
      } else {
        setStatus(authStatus, 'success', data.message);
      }
    } catch {
      setStatus(authStatus, 'error', 'Không kết nối được tới máy chủ.');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('logout-btn').addEventListener('click', async () => {
    localStorage.clear();
    sessionStorage.clear();
    await fetch('/portal-api/auth/logout', { method: 'POST' });
    loginForm.reset();
    onLoggedOut();
  });
}
