'use strict';

const http = require('node:http');
const net = require('node:net');
const { CRM_TARGET, ROLES } = require('../config/env');
const { getSession } = require('../modules/auth/sessionStore');

const BAR_INJECTION = [
  '<link rel="stylesheet" href="/portal-assets/css/crm-bar.css">',
  '<script src="/portal-assets/js/crm-bar.js" defer></script>',
].join('');

function buildProxyHeaders(req) {
  const headers = { ...req.headers };
  delete headers['accept-encoding'];
  // Preserve client Host so Twenty's isRequestOriginAllowed matches request.get('host') against Origin.
  if (req.headers.host) {
    headers.host = req.headers.host;
    if (!headers['x-forwarded-host']) headers['x-forwarded-host'] = req.headers.host;
  }
  if (!headers['x-forwarded-proto']) {
    headers['x-forwarded-proto'] = req.socket?.encrypted ? 'https' : 'http';
  }
  if (req.socket?.remoteAddress) {
    headers['x-forwarded-for'] = headers['x-forwarded-for']
      ? `${headers['x-forwarded-for']}, ${req.socket.remoteAddress}`
      : req.socket.remoteAddress;
  }
  return headers;
}

function proxyToTwenty(req, res) {
  const proxyReq = http.request(
    {
      hostname: CRM_TARGET.hostname,
      port: CRM_TARGET.port || 80,
      path: req.url,
      method: req.method,
      headers: buildProxyHeaders(req),
    },
    (proxyRes) => {
      const contentType = String(proxyRes.headers['content-type'] || '');
      const isHtml = req.method === 'GET' && contentType.includes('text/html');

      if (!isHtml) {
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.pipe(res);
        return;
      }

      const chunks = [];
      proxyRes.on('data', (c) => chunks.push(c));
      proxyRes.on('end', () => {
        let html = Buffer.concat(chunks).toString('utf8');
        html = html.includes('</body>') ? html.replace('</body>', `${BAR_INJECTION}</body>`) : `${html}${BAR_INJECTION}`;
        const outHeaders = { ...proxyRes.headers };
        delete outHeaders['content-length'];
        delete outHeaders['content-encoding'];
        outHeaders['content-length'] = Buffer.byteLength(html, 'utf8');
        res.writeHead(proxyRes.statusCode || 200, outHeaders);
        res.end(html);
      });
    }
  );

  proxyReq.on('error', (err) => {
    console.error('[Proxy Error]', err.message);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Twenty CRM server is starting or unreachable.');
    }
  });

  req.pipe(proxyReq);
}

async function proxyWebSocketUpgrade(req, socket, head) {
  socket.on('error', () => socket.destroy());
  let sess;
  try {
    sess = await getSession(req);
  } catch {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    return;
  }
  if (socket.destroyed) return;
  if (!sess || sess.roleLabel !== ROLES.ADMIN) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  const upstream = net.connect(Number(CRM_TARGET.port || 80), CRM_TARGET.hostname, () => {
    const reqHeaders = Object.entries(buildProxyHeaders(req))
      .map(([k, v]) => `${k}: ${v}`)
      .join('\r\n');
    upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${reqHeaders}\r\n\r\n`);
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
}

module.exports = {
  proxyToTwenty,
  proxyWebSocketUpgrade,
};
