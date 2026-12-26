import { sql, currentUser, json } from '../_lib/core.js';
import { isAdmin } from '../_lib/plan.js';
import { sendMail, KITEO_SUPPORT } from '../_lib/mail.js';
import ksa1 from '../_lib/outreach/ksa1.js';
import ksa1fu from '../_lib/outreach/ksa1fu.js';

// Team only (signed in): send a cold-outreach batch of personalised teaser emails.
//   /api/admin/campaign?c=ksa1                 -> TEST: 3 sample emails to the Kiteo admin mailbox
//   /api/admin/campaign?c=ksa1&to=clients      -> LIVE: every company in the batch not emailed yet (one email each, throttled)
//   &only=0,3,7 limits a live send to those companies. Each company is emailed once; re-opening the link skips those already sent.
const senders = () => (process.env.KITEO_OUTREACH_EMAILS || 'ibrahim.m.haidar@gmail.com,admin@kiteoai.com').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const CAMPAIGNS = { ksa1, ksa1fu };
const wait = ms => new Promise(r => setTimeout(r, ms));
const tag = (html, src, camp = 'ksa1') => html.replace(/href="(https:\/\/(?:www\.)?(?:kiteoai\.com|calendly\.com)[^"#]*)(#[^"]*)?"/g, (m, url, hash) =>
  `href="${url}${url.includes('?') ? '&amp;' : '?'}utm_source=${src}&amp;utm_medium=email&amp;utm_campaign=${camp}${hash || ''}"`);

export default async function handler(req, res) {
  const user = await currentUser(req);
  if (!user) return json(res, 401, { error: `Not signed in on ${req.headers.host}. Sign in on this same address, then open the link again.` });
  if (!(isAdmin(user) || senders().includes(String(user.email || '').toLowerCase()))) return json(res, 403, { error: `Signed in as ${user.email}, which is not on the team list. Add it to KITEO_OUTREACH_EMAILS in Vercel, or sign in with the team account.` });
  const key = String(req.query.c || ''), list = CAMPAIGNS[key];
  if (!list) return json(res, 404, { error: 'Unknown campaign', campaigns: Object.keys(CAMPAIGNS) });
  await sql`create table if not exists outreach_sent(campaign text, idx int, email text, ok boolean, sent_at timestamptz default now(), primary key(campaign, idx))`;
  const live = String(req.query.to || '') === 'clients';
  if (!live) {
    const sample = list.slice(0, 3); const out = [];
    for (const m of sample) out.push({ brand: m.brand, sent: await sendMail({ brand: 'kiteo', to: KITEO_SUPPORT(), subject: `[TEST → ${m.to}] ${m.subject}`, html: tag(m.html, 'email_test', key), tags: [{ name: 'kind', value: 'test' }] }) });
    return json(res, 200, { mode: 'test', to: KITEO_SUPPORT(), samples: out, total: list.length, liveLink: `/api/admin/campaign?c=${key}&to=clients` });
  }
  const only = String(req.query.only || '').split(',').filter(Boolean).map(Number);
  const done = new Set((await sql`select idx from outreach_sent where campaign=${key} and ok`).map(r => r.idx));
  const todo = list.filter(m => !done.has(m.i) && (!only.length || only.includes(m.i)));
  const results = [];
  for (const m of todo) {
    const ok = await sendMail({ brand: 'kiteo', to: m.to, subject: m.subject, html: tag(m.html, `email_${key}_${m.i}`, key), tags: [{ name: 'lead', value: `${key}_${m.i}` }, { name: 'kind', value: 'client' }] });
    await sql`insert into outreach_sent(campaign, idx, email, ok) values(${key}, ${m.i}, ${m.to}, ${ok}) on conflict (campaign, idx) do update set ok=excluded.ok, sent_at=now()`;
    results.push({ i: m.i, brand: m.brand, to: m.to, sent: ok });
    await wait(700);
  }
  return json(res, 200, { mode: 'live', sent: results.filter(r => r.sent).length, failed: results.filter(r => !r.sent), skippedAlreadySent: done.size, results });
}
