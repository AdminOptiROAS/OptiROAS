// Kiteo MCP server (Streamable HTTP, stateless JSON responses). People add https://www.kiteoai.com/api/mcp to Claude
// as a connector and sign in with their Kiteo account (OAuth, see api/oauth). Tools read their AI visibility results,
// check websites, and start their weekly check.
import { ensureSchema, sql } from './_lib/core.js';
import { ensureAi, aiAllowed, aiTeam, summary, enqueue, enginesOn, ENGINES, COUNTRIES } from './_lib/ai.js';
import { siteCheck } from './_lib/ai-site.js';
import { notifyFirstStart } from './_lib/ai-extra.js';
import { ensureMcp, SITE, userFromBearer } from './_lib/mcp-auth.js';

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const PRICING = 'https://www.kiteoai.com/#kpricing';
const pct = x => x == null ? 'n/a' : `${Math.round(x * 100)}%`;
const day = d => d ? new Date(d).toISOString().slice(0, 10) : null;

const TOOLS = [
  { name: 'get_ai_visibility', title: 'Get AI visibility results',
    description: 'Latest Kiteo AI visibility results for the signed-in brand: how often ChatGPT, Gemini, Perplexity and Claude recommend it for its customer questions (share of voice), its rank against tracked competitors, results per assistant, the brands AI recommends most, and whether a check is running. Needs a Kiteo subscription.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'Get AI visibility results', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: 'get_brand_perception', title: 'Get what AI says about the brand',
    description: 'What AI assistants say about the signed-in brand when asked about it directly: tone of the answers, facts they state (marked correct, wrong or unchecked), wrong facts with the correction, and other companies with a similar name that assistants confuse it with. Needs a Kiteo subscription.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'Get what AI says about the brand', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: 'check_website', title: 'Check a website for AI readiness',
    description: 'Checks whether AI assistants can find, read and recommend a website: crawler access, robots.txt, structured data (Organization, products or services), page text, prices, Arabic content for Gulf markets and more. Returns a score out of 100 and each issue with how to fix it. Works for any public website. Up to 10 checks an hour.',
    inputSchema: { type: 'object', properties: { website: { type: 'string', description: 'Domain or URL, for example example.com' }, country: { type: 'string', description: 'Market as a 2-letter code, for example SA or AE. Default SA.' } }, required: ['website'], additionalProperties: false },
    annotations: { title: 'Check a website for AI readiness', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } },
  { name: 'run_visibility_check', title: 'Start an AI visibility check',
    description: 'Starts a new Kiteo AI visibility check for the signed-in brand: every customer question is asked to each AI assistant. Results arrive in 10 to 20 minutes; read them with get_ai_visibility. One check a week per brand (checks also run automatically every week). Needs a Kiteo subscription and a brand set up at kiteoai.com.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'Start an AI visibility check', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } }
];

const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
const needSub = () => text(`This needs a Kiteo subscription. Subscribe at ${PRICING} (end-of-year price SAR 99 a month until 7 January 2027), then try again.`, true);
const needBrand = () => text('No brand is set up yet. Add your brand, competitors and customer questions at https://www.kiteoai.com/#ai, then try again.', true);

async function aiVisibility(u) {
  if (!aiAllowed(u)) return needSub();
  const s = await summary(u.id);
  if (!s) return needBrand();
  const B = s.brand, out = { brand: B.brand, website: B.website, market: (COUNTRIES[B.country] || {}).en || B.country, assistants: enginesOn().map(k => ENGINES[k].name) };
  if (s.progress) out.check_running = { answers_done: s.progress.done + s.progress.failed, answers_total: s.progress.n, started: s.progress.batch };
  if (!s.total) { out.results = null; out.note = s.progress ? 'The first check is running. Results usually arrive in 10 to 20 minutes.' : 'No results yet. Start a check with run_visibility_check.'; return text(JSON.stringify(out, null, 2)); }
  const brands = s.total.brands || [], own = brands.find(b => b.own) || brands[0];
  const rank = [...brands].sort((a, b) => b.rate - a.rate).findIndex(b => b.own) + 1;
  Object.assign(out, {
    results_from: s.batch, share_of_voice: pct(own.rate), named_first: pct(own.first), average_position_when_named: own.avgPos ? Number(own.avgPos.toFixed(1)) : null,
    rank_among_tracked: `${rank} of ${brands.length}`,
    tracked_brands: brands.map(b => ({ name: b.name, you: !!b.own, share_of_voice: pct(b.rate) })),
    by_assistant: Object.fromEntries(Object.entries(s.byEngine || {}).map(([k, v]) => [(ENGINES[k] || {}).name || k, { share_of_voice: pct(((v.brands || []).find(b => b.own) || {}).rate), answers: v.answers }])),
    most_recommended: (s.top || []).slice(0, 8).map(t => ({ name: t.name, share: pct(t.rate) })),
    trend: (s.trend || []).slice(-6).map(t => ({ date: day(t.batch), share_of_voice: pct(t.rate) })),
    websites_ai_cites_for_competitors: ((s.sources || {}).targets || []).slice(0, 5).map(t => t.domain),
    dashboard: 'https://www.kiteoai.com/#ai'
  });
  return text(JSON.stringify(out, null, 2));
}

async function perception(u) {
  if (!aiAllowed(u)) return needSub();
  const s = await summary(u.id);
  if (!s) return needBrand();
  const S = s.says;
  if (!S) return text(JSON.stringify({ brand: s.brand.brand, note: s.progress ? 'A check is running; this fills in when the assistants have answered the questions about the brand.' : 'No results yet. Start a check with run_visibility_check.' }, null, 2));
  const tot = Object.values(S.sentiment || {}).reduce((a, b) => a + b, 0) || 1;
  const wrong = f => f.verdict === 'wrong' || (!f.verdict && f.auto === 'wrong' && !f.unsure);
  return text(JSON.stringify({
    brand: s.brand.brand, answers_analysed: S.analysed,
    tone: Object.fromEntries(Object.entries(S.sentiment || {}).map(([k, v]) => [k, pct(v / tot)])),
    answers_saying_they_dont_know_the_brand: S.unknown,
    confused_with_other_companies: (S.mixups || []).map(m => ({ company: m.name, answers: m.n })),
    wrong_facts: (S.facts || []).filter(wrong).map(f => ({ claim: f.claim, correct: f.correct || f.autoFix || null, said_by: f.engines.map(e => (ENGINES[e] || {}).name || e), sources: f.sources })),
    facts_to_check: (S.facts || []).filter(f => !f.verdict && !wrong(f)).slice(0, 15).map(f => ({ claim: f.claim, auto_check: f.auto, uncertain_match: !!f.unsure })),
    confirmed_facts: (S.facts || []).filter(f => f.verdict === 'right').map(f => f.claim),
    dashboard: 'https://www.kiteoai.com/#ai'
  }, null, 2));
}

async function website(u, a) {
  const w = String(a.website || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[/?#].*$/, '').toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(w)) return text('Give a valid website, like example.com.', true);
  await sql`create table if not exists mcp_site_checks(id bigserial primary key, user_id uuid not null, website text not null, created_at timestamptz not null default now())`;
  const n = (await sql`select count(*)::int as n from mcp_site_checks where user_id=${u.id} and created_at > now() - interval '1 hour'`)[0].n;
  if (n >= 10 && !aiTeam(u)) return text('You’ve run 10 website checks in the last hour. Try again later.', true);
  await sql`insert into mcp_site_checks(user_id, website) values(${u.id}, ${w})`;
  await sql`delete from mcp_site_checks where created_at < now() - interval '90 days'`; // kept up to 90 days (privacy policy)
  const country = COUNTRIES[String(a.country || '').toUpperCase()] ? String(a.country).toUpperCase() : 'SA';
  const r = await siteCheck(w, { country });
  if (!r || r.error) return text(`Couldn’t check ${w}: the site didn’t respond or blocked the check.`, true);
  const bad = (r.checks || []).filter(c => c.status !== 'pass');
  return text(JSON.stringify({
    website: r.host || w, score: r.score, business_type: r.type || null, passed: (r.checks || []).length - bad.length, checks: (r.checks || []).length,
    how_the_score_works: 'Each check is weighted by impact: high 3, medium 2, low 1; a partial pass earns half.',
    issues: bad.map(c => ({ check: c.en, impact: c.impact, status: c.status === 'warn' ? 'improve' : 'fail', problem: c.probEn || c.detail || null, fix: c.fixEn })),
    passed_checks: (r.checks || []).filter(c => c.status === 'pass').map(c => c.en)
  }, null, 2));
}

async function runCheck(u) {
  if (!aiAllowed(u)) return needSub();
  const br = (await sql`select last_batch_at from ai_brands where user_id=${u.id}`)[0];
  if (!br) return needBrand();
  if (!enginesOn().length) return text('Kiteo can’t run checks right now. Please try again later.', true);
  const open = (await sql`select count(*)::int as n from ai_jobs where user_id=${u.id} and status in ('queued','running')`)[0].n;
  if (open) return text('A check is already running. Results arrive in 10 to 20 minutes; read them with get_ai_visibility.');
  const WEEK = 7 * 864e5;
  if (!aiTeam(u) && br.last_batch_at && Date.now() - new Date(br.last_batch_at) < WEEK)
    return text(`You can run one check a week, and results also update automatically every week. The next check is available on ${day(new Date(new Date(br.last_batch_at).getTime() + WEEK))}. Read the latest results with get_ai_visibility.`, true);
  const firstEver = !(await sql`select 1 from ai_jobs where user_id=${u.id} and kind='market' limit 1`).length;
  const r = await enqueue(u.id);
  if (firstEver) await notifyFirstStart(u.id).catch(() => {});
  return text(`Check started: ${r.queued} answers queued across ${enginesOn().length} assistants. It runs in the background and usually finishes in 10 to 20 minutes (faster if the dashboard is open at https://www.kiteoai.com/#ai). Read the results with get_ai_visibility.`);
}

function send(res, status, obj, extra = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id');
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  res.end(obj == null ? '' : JSON.stringify(obj));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version'); res.setHeader('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS'); res.statusCode = 204; return res.end(); }
  const base = SITE(req);
  const challenge = { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="kiteo"` };
  if (req.method === 'GET' || req.method === 'DELETE') return send(res, 405, { error: 'Use POST' }, { Allow: 'POST' });
  if (req.method !== 'POST') return send(res, 405, null);

  await ensureSchema(); await ensureMcp();
  const u = await userFromBearer(req);
  if (!u) return send(res, 401, { jsonrpc: '2.0', error: { code: -32001, message: 'Sign in to Kiteo to use this connector.' }, id: null }, challenge);
  await ensureAi();

  let msg = req.body;
  if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch { return send(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }); } }
  const batch = Array.isArray(msg), list = batch ? msg : [msg], out = [];
  for (const m of list) {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') { out.push({ jsonrpc: '2.0', error: { code: -32600, message: 'Invalid request' }, id: (m && m.id) ?? null }); continue; }
    if (m.id === undefined || m.id === null) continue; // notification
    const ok = result => out.push({ jsonrpc: '2.0', id: m.id, result }), fail = (code, message) => out.push({ jsonrpc: '2.0', id: m.id, error: { code, message } });
    try {
      if (m.method === 'initialize') {
        const want = m.params && m.params.protocolVersion;
        ok({ protocolVersion: VERSIONS.includes(want) ? want : VERSIONS[0], capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'kiteo', title: 'Kiteo', version: '1.0.0' },
          instructions: 'Kiteo shows whether AI assistants (ChatGPT, Gemini, Perplexity, Claude) recommend a business, what they say about it, and how to get recommended more. Use get_ai_visibility for results, get_brand_perception for facts and tone, check_website for any site, run_visibility_check to start the weekly check.' });
      } else if (m.method === 'ping') ok({});
      else if (m.method === 'tools/list') ok({ tools: TOOLS });
      else if (m.method === 'tools/call') {
        const name = m.params && m.params.name, a = (m.params && m.params.arguments) || {};
        const fn = { get_ai_visibility: () => aiVisibility(u), get_brand_perception: () => perception(u), check_website: () => website(u, a), run_visibility_check: () => runCheck(u) }[name];
        if (!fn) fail(-32602, `Unknown tool: ${name}`); else ok(await fn());
      } else if (m.method === 'resources/list') ok({ resources: [] });
      else if (m.method === 'prompts/list') ok({ prompts: [] });
      else fail(-32601, `Method not found: ${m.method}`);
    } catch (e) {
      console.error('mcp', m.method, e);
      if (m.method === 'tools/call') ok(text('Something went wrong on Kiteo’s side. Please try again.', true)); else fail(-32603, 'Internal error');
    }
  }
  if (!out.length) return send(res, 202, null);
  return send(res, 200, batch ? out : out[0]);
}
