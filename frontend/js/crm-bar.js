'use strict';

(() => {
  const SKIP_PREFIXES = ['/verify', '/invite', '/reset-password', '/portal'];
  let checking = false;

  function shouldSkip(pathname) {
    return SKIP_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  }

  function renderUserBar(info) {
    if (document.getElementById('esports-user-bar')) return;

    const bar = document.createElement('div');
    bar.id = 'esports-user-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Thông tin tài khoản đang đăng nhập');

    const dot = document.createElement('span');
    dot.className = 'eb-dot';

    const nameEl = document.createElement('span');
    nameEl.className = 'eb-name';
    nameEl.textContent = info.fullName || info.email;

    const roleEl = document.createElement('span');
    roleEl.className = 'eb-role';
    roleEl.textContent = info.roleLabel;

    const backLink = document.createElement('a');
    backLink.className = 'eb-link';
    backLink.href = '/portal';
    backLink.textContent = '← Workspace';

    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'eb-logout';
    logoutBtn.textContent = 'Đăng xuất';
    logoutBtn.addEventListener('click', async () => {
      try {
        localStorage.clear();
        sessionStorage.clear();
        await fetch('/portal-api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      } finally {
        window.location.replace('/portal');
      }
    });

    bar.append(dot, nameEl, roleEl, backLink, logoutBtn);
    document.body.appendChild(bar);
  }

  async function syncBarState() {
    const path = window.location.pathname;
    if (shouldSkip(path) || checking) return;
    checking = true;

    try {
      let info = null;
      try {
        const res = await fetch('/portal-api/whoami', { credentials: 'same-origin' });
        if (res.ok) info = await res.json();
      } catch {
        info = null;
      }

      if (!info || !info.authenticated || info.roleLabel !== 'Admin') {
        window.location.replace('/portal');
        return;
      }

      const targetLanding = sessionStorage.getItem('esports_target_landing');
      if (targetLanding && (path === '/' || path === '/home' || path.startsWith('/objects/'))) {
        sessionStorage.removeItem('esports_target_landing');
        if (path !== targetLanding && targetLanding !== '/') {
          origReplaceState(null, '', targetLanding);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
      }

      renderUserBar(info);
    } finally {
      checking = false;
    }
  }

  function scheduleSync() {
    window.setTimeout(syncBarState, 80);
  }

  const origPushState = window.history.pushState.bind(window.history);
  const origReplaceState = window.history.replaceState.bind(window.history);
  window.history.pushState = (...args) => {
    origPushState(...args);
    scheduleSync();
  };
  window.history.replaceState = (...args) => {
    origReplaceState(...args);
    scheduleSync();
  };
  window.addEventListener('popstate', scheduleSync);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncBarState);
  } else {
    syncBarState();
  }
})();
