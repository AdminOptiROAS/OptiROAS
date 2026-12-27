// OAuth endpoints for the Kiteo MCP connector.
//   /.well-known/oauth-authorization-server  → /api/oauth/metadata
//   /.well-known/oauth-protected-resource    → /api/oauth/resource
//   /api/oauth/register   dynamic client registration (RFC 7591)
//   /api/oauth/authorize  sign in to Kiteo, then approve the connection
//   /api/oauth/token      authorization_code (PKCE S256) and refresh_token grants
import { ensureSchema, sql, json, body, cookies, checkPassword, startSession, sha, currentUser } from '../_lib/core.js';
import { ensureMcp, SITE, SCOPE, registerClient, getClient, issueCode, exchangeCode, refreshTokens } from '../_lib/mcp-auth.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cors = res => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); };
const csrfFor = req => { const t = cookies(req).or_session; return t ? sha('mcp-consent:' + t).slice(0, 32) : ''; };

function page(res, status, title, inner) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src https://www.kiteoai.com; form-action 'self' https:; frame-ancestors 'none'");
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Kiteo</title>
<style>body{margin:0;font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;background:#f4f6fb;color:#0a1f5c}main{max-width:420px;margin:48px auto;padding:0 16px}
.card{background:#fff;border-radius:18px;padding:28px;box-shadow:0 10px 30px rgba(10,31,92,.08)}h1{font-size:22px;margin:0 0 8px}p{margin:0 0 14px;color:#3a4466}
label{display:block;font-weight:600;font-size:14px;margin:12px 0 6px}input{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #cfd6e6;border-radius:10px;font:inherit}
button{width:100%;margin-top:18px;padding:12px;border:0;border-radius:10px;background:#0a1f5c;color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer}button.alt{background:#eef1f8;color:#0a1f5c;margin-top:10px}
ul{padding-left:20px;margin:0 0 14px;color:#3a4466}.err{background:#fdecea;color:#9b1c1c;border-radius:10px;padding:10px 12px;margin:0 0 12px}.brand{font-weight:900;font-size:24px;margin-bottom:18px}.small{font-size:13px;color:#6b7390}</style></head>
<body><main><div class="brand">Kiteo</div><div class="card">${inner}</div><p class="small" style="margin-top:14px">www.kiteoai.com · admin@kiteoai.com</p></main></body></html>`);
}

// The authorization request, checked. Returns { error } or the cleaned request.
async function authRequest(q) {
  const client = await getClient(q.client_id);
  if (!client) return { error: 'This app isn’t registered with Kiteo.' };
  if (!client.redirect_uris.includes(String(q.redirect_uri || ''))) return { error: 'This app’s return address doesn’t match its registration.' };
  if (q.response_type !== 'code') return { error: 'Unsupported request.', redirect: true, client };
  if (!q.code_challenge || q.code_challenge_method !== 'S256') return { error: 'This app must use PKCE (S256).', redirect: true, client };
  return { client, redirect_uri: String(q.redirect_uri), state: q.state == null ? '' : String(q.state), challenge: String(q.code_challenge), scope: SCOPE, resource: q.resource ? String(q.resource) : null };
}
const hidden = q => ['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource']
  .filter(k => q[k] != null && q[k] !== '').map(k => `<input type="hidden" name="${k}" value="${esc(q[k])}">`).join('');
const back = (uri, params) => { const u = new URL(uri); for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v); return u.toString(); };

export default async function handler(req, res) {
  const step = String((req.query && req.query.step) || new URL(req.url, 'https://x').pathname.split('/').pop());
  const base = SITE(req);
  if (req.method === 'OPTIONS') { cors(res); res.statusCode = 204; return res.end(); }

  if (step === 'metadata') {
    cors(res);
    return json(res, 200, {
      issuer: base, authorization_endpoint: `${base}/api/oauth/authorize`, token_endpoint: `${base}/api/oauth/token`, registration_endpoint: `${base}/api/oauth/register`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], scopes_supported: [SCOPE], service_documentation: `${base}/claude`
    });
  }
  if (step === 'resource') {
    cors(res);
    return json(res, 200, { resource: `${base}/api/mcp`, authorization_servers: [base], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'Kiteo', resource_documentation: `${base}/claude` });
  }

  await ensureSchema(); await ensureMcp();

  if (step === 'register') {
    cors(res);
    if (req.method !== 'POST') return json(res, 405, { error: 'invalid_request' });
    const c = await registerClient(body(req));
    if (!c) return json(res, 400, { error: 'invalid_redirect_uri', error_description: 'Give at least one https (or loopback http) redirect URI.' });
    return json(res, 201, { ...c, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_id_issued_at: Math.floor(Date.now() / 1000) });
  }

  if (step === 'token') {
    cors(res);
    if (req.method !== 'POST') return json(res, 405, { error: 'invalid_request' });
    const b = body(req);
    const t = b.grant_type === 'authorization_code' ? await exchangeCode({ code: b.code, client_id: b.client_id, redirect_uri: b.redirect_uri, code_verifier: b.code_verifier })
      : b.grant_type === 'refresh_token' ? await refreshTokens({ refresh_token: b.refresh_token, client_id: b.client_id })
      : undefined;
    if (t === undefined) return json(res, 400, { error: 'unsupported_grant_type' });
    if (!t) return json(res, 400, { error: 'invalid_grant' });
    return json(res, 200, t);
  }

  if (step === 'authorize') {
    const q = req.method === 'POST' ? { ...(req.query || {}), ...body(req) } : (req.query || {});
    const a = await authRequest(q);
    if (a.error && !a.redirect) return page(res, 400, 'Can’t connect', `<h1>Can’t connect</h1><p>${esc(a.error)}</p>`);
    if (a.error) { res.statusCode = 302; res.setHeader('Location', back(q.redirect_uri, { error: 'invalid_request', error_description: a.error, state: q.state })); return res.end(); }
    let u = await currentUser(req), err = '';

    // sign in on this page (Kiteo email and password)
    if (req.method === 'POST' && q.do === 'login') {
      const email = String(q.email || '').trim().toLowerCase();
      const r = (await sql`select id, pass_hash from users where email=${email} and brand='kiteo'`)[0];
      if (r && typeof q.password === 'string' && checkPassword(q.password, r.pass_hash)) {
        await startSession(res, r.id);
        res.statusCode = 303; res.setHeader('Location', `${base}/api/oauth/authorize?${new URLSearchParams(Object.fromEntries(Object.entries(q).filter(([k]) => !['do', 'email', 'password', 'csrf'].includes(k))))}`); return res.end();
      }
      err = 'That email and password don’t match.';
    }
    if (!u) return page(res, err ? 401 : 200, 'Sign in', `<h1>Sign in to Kiteo</h1><p><b>${esc(a.client.name)}</b> wants to connect to your Kiteo account.</p>${err ? `<div class="err">${esc(err)}</div>` : ''}
      <form method="post" action="${base}/api/oauth/authorize">${hidden(q)}<input type="hidden" name="do" value="login">
      <label for="e">Email</label><input id="e" name="email" type="email" autocomplete="email" required>
      <label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
      <button type="submit">Sign in</button></form>
      <p class="small" style="margin-top:14px">No account yet? <a href="${base}/#kpricing" target="_blank" rel="noopener">Start with Kiteo</a>, then come back here.</p>`);

    // approve or deny
    if (req.method === 'POST' && (q.do === 'allow' || q.do === 'deny')) {
      if (!q.csrf || q.csrf !== csrfFor(req)) return page(res, 400, 'Try again', `<h1>Try again</h1><p>This page expired. Go back to your app and connect again.</p>`);
      res.statusCode = 302;
      if (q.do === 'deny') res.setHeader('Location', back(a.redirect_uri, { error: 'access_denied', state: a.state }));
      else res.setHeader('Location', back(a.redirect_uri, { code: await issueCode({ client_id: a.client.id, user_id: u.id, redirect_uri: a.redirect_uri, challenge: a.challenge, scope: a.scope, resource: a.resource }), state: a.state }));
      return res.end();
    }
    return page(res, 200, 'Connect', `<h1>Connect ${esc(a.client.name)} to Kiteo?</h1><p>Signed in as <b>${esc(u.email)}</b>.</p>
      <p>It will be able to:</p><ul><li>read your AI visibility results and what AI assistants say about your brand</li><li>check websites for AI readiness</li><li>start your weekly AI visibility check</li></ul>
      <p class="small">It can’t see your password or payment details, or change your subscription. You can disconnect it any time from the app.</p>
      <form method="post" action="${base}/api/oauth/authorize">${hidden(q)}<input type="hidden" name="csrf" value="${csrfFor(req)}">
      <button type="submit" name="do" value="allow">Allow</button><button class="alt" type="submit" name="do" value="deny">Cancel</button></form>`);
  }

  return json(res, 404, { error: 'Not found.' });
}
