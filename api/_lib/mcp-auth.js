// OAuth 2.1 for the Kiteo MCP connector: dynamic client registration, authorization code with PKCE (S256), refresh tokens.
// Tokens are stored as SHA-256 hashes only. Access tokens last 1 hour, refresh tokens 90 days (rotated on use).
import crypto from 'node:crypto';
import { sql, sha } from './core.js';

let ready = null;
export function ensureMcp() {
  if (!ready) ready = (async () => {
    await sql`create table if not exists mcp_clients(id text primary key, name text, redirect_uris jsonb not null, created_at timestamptz not null default now())`;
    await sql`create table if not exists mcp_codes(code_hash text primary key, client_id text not null, user_id uuid not null, redirect_uri text not null, challenge text not null, scope text, resource text, expires_at timestamptz not null)`;
    await sql`create table if not exists mcp_tokens(token_hash text primary key, kind text not null, client_id text not null, user_id uuid not null, scope text, expires_at timestamptz not null, created_at timestamptz not null default now())`;
    await sql`create index if not exists mcp_tokens_user on mcp_tokens(user_id)`;
  })().catch(e => { ready = null; throw e; });
  return ready;
}

export const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
export const SITE = req => {
  const h = String(req.headers['x-forwarded-host'] || req.headers.host || 'www.kiteoai.com').toLowerCase();
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h) ? `http://${h}` : 'https://www.kiteoai.com';
};
export const SCOPE = 'kiteo';
const ACCESS_S = 3600, REFRESH_S = 90 * 864e2;

// Only https redirect URIs, or loopback http for local clients.
export function okRedirect(u) {
  try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(x.hostname)); } catch { return false; }
}

export async function registerClient({ client_name, redirect_uris }) {
  const uris = (Array.isArray(redirect_uris) ? redirect_uris : []).map(String).filter(okRedirect).slice(0, 10);
  if (!uris.length) return null;
  const id = 'kc_' + rand(18);
  await sql`insert into mcp_clients(id, name, redirect_uris) values(${id}, ${String(client_name || 'MCP client').slice(0, 120)}, ${JSON.stringify(uris)})`;
  return { client_id: id, client_name: String(client_name || 'MCP client').slice(0, 120), redirect_uris: uris };
}
export const getClient = async id => (await sql`select * from mcp_clients where id=${String(id || '')}`)[0] || null;

export async function issueCode({ client_id, user_id, redirect_uri, challenge, scope, resource }) {
  const code = rand(32);
  await sql`insert into mcp_codes(code_hash, client_id, user_id, redirect_uri, challenge, scope, resource, expires_at)
    values(${sha(code)}, ${client_id}, ${user_id}, ${redirect_uri}, ${challenge}, ${scope || SCOPE}, ${resource || null}, now() + interval '5 minutes')`;
  return code;
}

async function issueTokens(client_id, user_id, scope) {
  const access = 'kat_' + rand(32), refresh = 'krt_' + rand(32);
  await sql`insert into mcp_tokens(token_hash, kind, client_id, user_id, scope, expires_at) values(${sha(access)}, 'access', ${client_id}, ${user_id}, ${scope}, now() + make_interval(secs => ${ACCESS_S}))`;
  await sql`insert into mcp_tokens(token_hash, kind, client_id, user_id, scope, expires_at) values(${sha(refresh)}, 'refresh', ${client_id}, ${user_id}, ${scope}, now() + make_interval(secs => ${REFRESH_S}))`;
  await sql`delete from mcp_tokens where expires_at < now()`;
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_S, refresh_token: refresh, scope };
}

// Code exchange: single use, 5 minutes, same client and redirect URI, PKCE verifier must hash to the stored challenge.
export async function exchangeCode({ code, client_id, redirect_uri, code_verifier }) {
  const r = (await sql`delete from mcp_codes where code_hash=${sha(String(code || ''))} returning *`)[0];
  if (!r || new Date(r.expires_at) < new Date() || r.client_id !== client_id || r.redirect_uri !== redirect_uri) return null;
  const v = crypto.createHash('sha256').update(String(code_verifier || '')).digest('base64url');
  if (!code_verifier || v !== r.challenge) return null;
  return issueTokens(r.client_id, r.user_id, r.scope || SCOPE);
}

export async function refreshTokens({ refresh_token, client_id }) {
  const r = (await sql`delete from mcp_tokens where token_hash=${sha(String(refresh_token || ''))} and kind='refresh' returning *`)[0];
  if (!r || new Date(r.expires_at) < new Date() || (client_id && r.client_id !== client_id)) return null;
  return issueTokens(r.client_id, r.user_id, r.scope || SCOPE);
}

// Bearer token on an MCP request → the Kiteo user it belongs to, or null.
export async function userFromBearer(req) {
  const m = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i);
  if (!m) return null;
  const t = (await sql`select user_id from mcp_tokens where token_hash=${sha(m[1])} and kind='access' and expires_at > now()`)[0];
  if (!t) return null;
  return (await sql`select id, email, name, plan, email_verified_at, vertical, brand, kbill, period_end from users where id=${t.user_id} and brand='kiteo'`)[0] || null;
}
