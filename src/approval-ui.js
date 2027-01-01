/**
 * Amivera approval web UI (v1.1.0): a tiny local page where the human
 * approves or denies strict-approval requests, instead of only the CLI.
 *
 *   npx amivera --approval-ui [port]
 *
 * Security shape: binds 127.0.0.1 only (never external), every request
 * must carry a random token (printed in the URL for the human; the AI
 * never sees it through any MCP tool), no CORS, strict CSP, all
 * page-supplied text HTML-escaped. Approve/deny act on the same
 * pending-approval files as `amivera --approve <id>`.
 */
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { approvePending, denyPending, listPendingApprovals, listPreapprovals } from './approval.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function tokenOk(given, token) {
  if (!given || given.length !== token.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(token));
}

function renderPage(pending, preapprovals, token, message = '') {
  const rows = pending.map((r) => `
    <li class="card">
      <div><strong>${escapeHtml(r.action)}</strong> “${escapeHtml(r.target || '')}”</div>
      <div class="meta">${escapeHtml(r.url || '')}</div>
      <div class="meta">Requested ${escapeHtml(r.createdAt)} · expires ${escapeHtml(r.expiresAt)}</div>
      <form method="post" action="/approve">
        <input type="hidden" name="token" value="${escapeHtml(token)}">
        <input type="hidden" name="id" value="${escapeHtml(r.id)}">
        <button class="approve" type="submit">Approve once</button>
      </form>
      <form method="post" action="/deny">
        <input type="hidden" name="token" value="${escapeHtml(token)}">
        <input type="hidden" name="id" value="${escapeHtml(r.id)}">
        <button class="deny" type="submit">Deny</button>
      </form>
    </li>`).join('');
  const pre = preapprovals.map((r) => `
    <li>“${escapeHtml(r.pattern)}” on ${escapeHtml(r.domain)} until ${escapeHtml(r.expiresAt)}</li>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Amivera approvals</title>
<style>
  body{font-family:system-ui,sans-serif;margin:40px auto;max-width:640px;padding:0 16px;color:#17352b}
  .card{border:1px solid #b7d8cd;border-radius:14px;padding:16px;margin:12px 0;list-style:none}
  ul{padding:0}.meta{color:#4b6b60;font-size:14px;margin:4px 0;word-break:break-all}
  form{display:inline-block;margin:8px 8px 0 0}
  button{border:0;border-radius:999px;padding:10px 18px;font:inherit;font-weight:700;cursor:pointer}
  .approve{background:#0f766e;color:#fff}.deny{background:#f59e0b;color:#3a2403}
  .msg{background:#ecfdf5;border-radius:10px;padding:10px 14px}
</style></head><body>
<h1>Amivera approvals</h1>
<p>Only you, on this computer, can approve these. Each approval works
exactly once, for the exact action shown, and expires in 10 minutes.</p>
${message ? `<p class="msg">${escapeHtml(message)}</p>` : ''}
${pending.length ? `<ul>${rows}</ul>` : '<p>No approval requests are waiting. Refresh after the AI asks.</p>'}
${preapprovals.length ? `<h2>Pre-approved patterns</h2><ul>${pre}</ul><p class="meta">Revoke with: npx amivera --revoke-preapproval &lt;id&gt;</p>` : ''}
</body></html>`;
}

/**
 * Start the approval UI. Returns { server, url, token, port, close }.
 * Port 0 picks a free port (used by tests); the CLI passes a fixed one.
 */
export function startApprovalUi({ port = 0, env = process.env, token = randomBytes(24).toString('hex') } = {}) {
  const server = createServer((req, res) => {
    const send = (status, body, type = 'text/html; charset=utf-8') => {
      res.writeHead(status, {
        'content-type': type,
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
      });
      res.end(body);
    };
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/') {
      if (!tokenOk(url.searchParams.get('token') || '', token)) {
        send(403, 'Forbidden: open the exact URL Amivera printed (it carries your token).', 'text/plain; charset=utf-8');
        return;
      }
      send(200, renderPage(listPendingApprovals(env), listPreapprovals(env), token, url.searchParams.get('msg') || ''));
      return;
    }
    if (req.method === 'POST' && (url.pathname === '/approve' || url.pathname === '/deny')) {
      let body = '';
      req.on('data', (chunk) => { body += chunk; if (body.length > 8192) req.destroy(); });
      req.on('end', () => {
        const form = new URLSearchParams(body);
        if (!tokenOk(form.get('token') || '', token)) {
          send(403, 'Forbidden.', 'text/plain; charset=utf-8');
          return;
        }
        const id = form.get('id') || '';
        try {
          const record = url.pathname === '/approve' ? approvePending(id, env) : denyPending(id, env);
          const msg = url.pathname === '/approve'
            ? `Approved: ${record.action} "${record.target}". The AI can retry once with its approval_id.`
            : `Denied: ${record.action} "${record.target}".`;
          res.writeHead(303, { location: `/?token=${encodeURIComponent(token)}&msg=${encodeURIComponent(msg)}`, 'cache-control': 'no-store' });
          res.end();
        } catch (err) {
          send(400, escapeHtml(String(err?.message || err)), 'text/plain; charset=utf-8');
        }
      });
      return;
    }
    send(404, 'Not found.', 'text/plain; charset=utf-8');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const actualPort = server.address().port;
      resolve({
        server,
        token,
        port: actualPort,
        url: `http://127.0.0.1:${actualPort}/?token=${token}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}
