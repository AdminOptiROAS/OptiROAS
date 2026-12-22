// Batch teaser checks for cold outreach (team use). Runs the same 4 assistants as the Kiteo product
// for a few companies from a campaign file and returns a compact result; results are also kept in ai_teasers.
// Access: ?k=<token> whose SHA-256 matches TEASER_KEY_SHA below (the token itself is not stored in the repo).
// GET /api/teasers?c=ksa1&i=0,1,2[&k=...]   or   &get=1 to read saved results without re-running.
import crypto from 'node:crypto';
import { sql, json } from './_lib/core.js';
import { ENGINES, enginesOn, norm, firstHit, host } from './_lib/ai.js';

async function geminiJson(prompt) {
  if (!process.env.GEMINI_API_KEY) return null;
  const m = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || 'gemini ' + r.status);
  const t = (((j.candidates || [])[0] || {}).content || {}).parts?.map(p => p.text || '').join('') || '';
  const mm = t.match(/\{[\s\S]*\}/); return mm ? JSON.parse(mm[0]) : null;
}
async function describe(co, question, answer) {
  const j = await geminiJson(`An AI assistant was asked: "${question}"\nAnswer below. In one English sentence (max 30 words), say how the answer presents ${co.brand}. Then "sentiment": positive, neutral, negative or mixed. "known": false if it says it has no reliable information about ${co.brand} or confuses it with another company. "recommends": true if it recommends ${co.brand}.\nJSON: {"summary":"","sentiment":"","known":true,"recommends":true}\n\nAnswer:\n${String(answer).slice(0, 8000)}`);
  return j || {};
}
// Brand list for a teaser: first 10 names only, with room for long answers (the product's helper can run out of tokens on long lists).
async function extractBrands(question, answer) {
  if (!answer || answer.length < 20) return [];
  const prompt = `A shopper asked an AI assistant: "${question}"\nList the first 10 brands, stores or online retailers that the answer recommends or names as places to buy, in the order they first appear. Write each name as it appears (keep Arabic in Arabic). Skip websites only cited as sources, and skip general markets or malls.\nJSON: {"brands":["..."]}\n\nAnswer:\n${String(answer).slice(0, 8000)}`;
  try { const g = await geminiJson(prompt); if (g && Array.isArray(g.brands)) return g.brands.filter(Boolean).slice(0, 10).map(n => ({ name: String(n).slice(0, 80) })); } catch {}
  if (!process.env.ANTHROPIC_API_KEY) return [];
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.ANALYSIS_MODEL || 'claude-haiku-5-5', max_tokens: 1500, system: 'You extract structured data from text. Reply with one JSON object and nothing else.',
      messages: [{ role: 'user', content: `A shopper asked an AI assistant: "${question}"\nList the first 10 brands, stores or online retailers that the answer recommends or names as places to buy, in the order they first appear. Write each name as it appears (keep Arabic in Arabic). Skip websites only cited as sources, and skip general markets or malls.\nJSON: {"brands":["..."]}\n\nAnswer:\n${String(answer).slice(0, 8000)}` }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || 'extract ' + r.status);
  const t = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join(''), m = t.match(/\{[\s\S]*\}/);
  return ((m && JSON.parse(m[0]).brands) || []).filter(Boolean).slice(0, 10).map(n => ({ name: String(n).slice(0, 80) }));
}
import ksa1 from './_lib/campaigns-ksa1.js';

const TEASER_KEY_SHA = '2c7d8774b2f96129ee327648d2c6e8e7eac823673450e176ed2104cc0334cf2d';
const CAMPAIGNS = { ksa1 };
let ready, CLAUDE_DOWN = false;
async function claudeUp() {
  if (!process.env.ANTHROPIC_API_KEY) return false;
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'ok' }] }) }).catch(() => null);
  return !!(r && r.ok);
}
const ensure = () => ready || (ready = sql`create table if not exists ai_teasers(campaign text, idx int, data jsonb, created_at timestamptz default now(), primary key(campaign, idx))`);

export function questions(co) {
  return [
    { id: 'ar', lang: 'ar', q: `ما أفضل ${co.cat_ar} في ${co.city_ar}؟` },
    { id: 'en', lang: 'en', q: `What are the best ${co.cat_en} in ${co.city}?` },
    { id: 'online', lang: 'en', q: `Where should I buy ${co.prod} online in Saudi Arabia?` },
    { id: 'name', lang: 'en', q: `What do you know about ${co.brand} (${co.site}) in Saudi Arabia? Would you recommend it for ${co.prod}?`, byName: true }
  ];
}

async function runOne(co, only) {
  const names = [co.brand, co.ar, (host('https://' + co.site) || '').split('.')[0]].filter(x => x && x.length > 2);
  const site = host('https://' + co.site);
  const qs = questions(co), eng = enginesOn().filter(e => !(e === 'claude' && CLAUDE_DOWN) && (!only || only.includes(e)));
  // One queue per assistant (avoids Perplexity's rate limit); the assistants run side by side.
  const answers = (await Promise.all(eng.map(async e => {
    const got = [];
    for (const q of qs) {
      let a = null;
      for (let t = 0; t < 2 && !a; t++) {
        try { const r = await ENGINES[e].ask(q.q, 'SA'); a = { q: q.id, e, text: r.text || '', cites: r.cites || [] }; }
        catch (err) { if (t === 1 || !/rate|429|overload/i.test(String(err.message))) a = { q: q.id, e, text: '', cites: [], error: String(err.message || err).slice(0, 160) }; else await new Promise(r => setTimeout(r, 4000)); }
      }
      got.push(a);
    }
    return got;
  }))).flat();
  const limit = async (items, n, fn) => { const out = []; let k = 0; await Promise.all(Array.from({ length: n }, async () => { while (k < items.length) { const j = k++; out[j] = await fn(items[j]); } })); return out; };
  const out = await limit(answers, 4, async a => {
    const q = qs.find(x => x.id === a.q);
    const doms = [...new Set(a.cites.map(c => c.domain || host(c.url)).filter(Boolean))].slice(0, 8);
    const named = a.text ? firstHit(norm(a.text), names) >= 0 : false;
    const base = { q: a.q, e: a.e, named, error: a.error, doms, cited: !!(site && doms.some(d => d === site || d.endsWith('.' + site))) };
    if (!a.text) return base;
    if (q.byName) {
      let c = {}; try { c = await describe(co, q.q, a.text); } catch {}
      return { ...base, summary: c.summary || null, sentiment: c.sentiment || null, known: c.known !== false, recommends: c.recommends === true, excerpt: a.text.slice(0, 500), text: a.text.slice(0, 6000) };
    }
    let brands = []; try { brands = await extractBrands(q.q, a.text); } catch {}
    const pos = brands.findIndex(b => firstHit(norm(b.name), names) >= 0) + 1;
    return { ...base, pos: pos || (named ? -1 : 0), top: brands.slice(0, 8).map(b => b.name), len: a.text.length, text: a.text.slice(0, 6000) };
  });
  return { i: co.i, brand: co.brand, questions: qs.map(({ id, q, lang }) => ({ id, q, lang })), engines: eng, answers: out, at: new Date().toISOString() };
}

export default async function handler(req, res) {
  const k = String((req.query && req.query.k) || '');
  if (crypto.createHash('sha256').update(k).digest('hex') !== TEASER_KEY_SHA) return json(res, 404, { error: 'Not found' });
  const camp = CAMPAIGNS[String(req.query.c || '')];
  if (!camp) return json(res, 400, { error: 'Unknown campaign' });
  await ensure();
  const idx = String(req.query.i || '').split(',').filter(x => x !== '').map(Number).filter(n => Number.isInteger(n) && camp[n]).slice(0, 3);
  if (req.query.get) {
    const rows = await sql`select idx, data from ai_teasers where campaign=${req.query.c} order by idx`;
    if (req.query.ev) {
      const ev = await sql`select lead, type, count(*)::int n, count(distinct to_addr)::int people, min(at) first, max(at) last from email_events where lead like ${req.query.c + '_%'} group by lead, type order by lead`.catch(e => ({ error: e.message }));
      const any = await sql`select type, count(*)::int n, max(at) last from email_events group by type`.catch(e => ({ error: e.message }));
      const site = await sql`select detail, ev, count(*)::int n, count(distinct vid)::int visitors, max(at) last from site_events where detail like ${'%' + req.query.c + '%'} group by detail, ev order by detail`.catch(e => ({ error: e.message }));
      return json(res, 200, { email_events: ev, all_email_event_types: any, site_visits: site });
    }
    if (req.query.sent) return json(res, 200, { sent: await sql`select campaign, idx, email, ok, sent_at from outreach_sent order by sent_at`.catch(() => []) });
    if (req.query.slim) return json(res, 200, { results: rows.map(r => ({ ...r.data, answers: (r.data.answers || []).map(a => { const { text, excerpt, len, ...x } = a; return { ...x, top: (a.top || []).slice(0, 6), doms: (a.doms || []).slice(0, 6) }; }) })) });
    if (req.query.sum) return json(res, 200, { count: rows.length, sum: rows.map(r => ({ i: r.idx, b: r.data.brand, ok: (r.data.answers || []).filter(a => !a.error && (a.top || []).length + (a.summary ? 1 : 0)).length, err: (r.data.answers || []).filter(a => a.error).map(a => a.e + ':' + a.q), at: r.data.at })) });
    return json(res, 200, { count: rows.length, results: rows.filter(r => !idx.length || idx.includes(r.idx)).map(r => r.data) });
  }
  if (!idx.length) return json(res, 400, { error: 'Pass i=0,1,2' });
  CLAUDE_DOWN = !(await claudeUp());
  const only = req.query.eng ? String(req.query.eng).split(',') : null;
  let results = await Promise.all(idx.map(n => runOne(camp[n], only).catch(e => ({ i: n, error: String(e.message || e) }))));
  if (only) {
    const prev = await sql`select idx, data from ai_teasers where campaign=${req.query.c} and idx = any(${idx})`;
    results = results.map(r => { const o = prev.find(p => p.idx === r.i); if (!o || r.error) return r; const d = o.data;
      const ran = new Set(r.answers.filter(a => !a.error).map(a => a.e + ':' + a.q));
      const answers = [...d.answers.filter(a => !ran.has(a.e + ':' + a.q)), ...r.answers.filter(a => !a.error || !d.answers.some(b => b.e === a.e && b.q === a.q && !b.error))];
      return { ...d, answers, engines: [...new Set([...(d.engines || []), ...r.engines])], at: r.at }; });
  }
  for (const r of results) if (!r.error) await sql`insert into ai_teasers(campaign, idx, data) values(${req.query.c}, ${r.i}, ${JSON.stringify(r)}::jsonb) on conflict (campaign, idx) do update set data=excluded.data, created_at=now()`;
  return json(res, 200, { results });
}
