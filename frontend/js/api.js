export function setStatus(el, kind, msg) {
  el.hidden = false;
  el.className = `status-banner ${kind}`;
  el.textContent = msg || (kind === 'error' ? 'Không thể thực hiện thao tác.' : 'Đã cập nhật.');
  if (el.isConnected && el.id !== 'modal-error') {
    el.scrollIntoView({ block: 'nearest' });
  }
}

export function clearStatus(el) {
  el.hidden = true;
  el.className = 'status-banner';
  el.textContent = '';
}

async function requestJson(url, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  try {
    const res = await fetch(url, opts);
    const data = await res.json();
    if ((res.status === 401 && !url.startsWith('/portal-api/auth/')) ||
        (res.status === 403 && data.error?.includes('Vui lòng đăng nhập lại'))) {
      document.dispatchEvent(new Event('portal:session-expired'));
    }
    if (res.ok && method !== 'GET' && !url.startsWith('/portal-api/auth/')) {
      document.dispatchEvent(new Event('portal:changed'));
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    const error = method === 'GET' ? 'Không tải được dữ liệu. Kiểm tra kết nối rồi thử lại.'
      : 'Không xác nhận được kết quả. Hãy tải lại trước khi thử lại.';
    return { ok: false, status: 0, data: { error } };
  }
}

export const getJson = (url) => requestJson(url, 'GET');
export const postJson = (url, body) => requestJson(url, 'POST', body);
export const patchJson = (url, body) => requestJson(url, 'PATCH', body);
export const putJson = (url, body) => requestJson(url, 'PUT', body);
export const delJson = (url) => requestJson(url, 'DELETE');

export function formatEnum(options, val) {
  if (!val) return '—';
  const hit = (options || []).find((o) => o.value === val);
  return hit ? hit.label : val;
}

export function formatUsd(amount) {
  return `$${Number(amount || 0).toLocaleString('en-US')}`;
}

export function formatDate(d) {
  return d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—';
}
