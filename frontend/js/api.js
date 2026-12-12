export function setStatus(el, kind, msg) {
  el.hidden = false;
  el.className = `status-banner ${kind}`;
  el.textContent = msg;
}

export function clearStatus(el) {
  el.hidden = true;
  el.textContent = '';
}

async function requestJson(url, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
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
  return d ? String(d).slice(0, 10) : '—';
}
