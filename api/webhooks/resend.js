import crypto from 'node:crypto';
import { ensureSchema, sql, json } from '../_lib/core.js';

// Resend → Kiteo outreach tracking. Resend signs each webhook (Svix): headers svix-id, svix-timestamp, svix-signature,
// checked with RESEND_WEBHOOK_SECRET (whsec_…, from Resend → Webhooks). Stores delivered / opened / clicked / bounced / complained
// events for emails tagged lead=<report key> by /api/admin/outreach; other emails (sign-ups, reports) are ignored.
export const config = { api: { bodyParser: false } };
const KEEP = { 'email.delivered': 'delivered', 'email.opened': 'opened', 'email.clicked': 'clicked', 'email.bounced': 'bounced', 'email.complained': 'complained' };

async function raw(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  const chunks = []; for await (const c of req) chunks.push(c); return Buffer.concat(chunks).toString('utf8');
}
function verify(payload, h, secret) {
  const id = h['svix-id'], t = h['svix-timestamp'], sig = String(h['svix-signature'] || '');
  if (!id || !t || !sig || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
  const want = crypto.createHmac('sha256', key).update(`${id}.${t}.${payload}`).digest('base64');
  return sig.split(' ').map(s => s.split(',')[1]).filter(Boolean)
    .some(s => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}
// Resend sends tags either as an object {lead: 'x'} or as a list [{name, value}]
const tag = (tags, name) => Array.isArray(tags) ? (tags.find(t => t && t.name === name) || {}).value : tags && tags[name];

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST' });
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return json(res, 500, { error: 'Webhook not configured' });
  const payload = await raw(req);
  if (!verify(payload, req.headers, secret)) return json(res, 400, { error: 'Bad signature' });
  let ev; try { ev = JSON.parse(payload); } catch { return json(res, 400, { error: 'Bad JSON' }); }
  const type = KEEP[ev.type], d = ev.data || {};
  const lead = tag(d.tags, 'lead');
  if (!type || !lead || tag(d.tags, 'kind') === 'test') return json(res, 200, { ok: true, skipped: true });
  await ensureSchema();
  await sql`insert into email_events(email_id, type, lead, to_addr, subject, link)
    values(${String(d.email_id || '').slice(0, 80)}, ${type}, ${String(lead).slice(0, 60)}, ${String([].concat(d.to || [])[0] || '').slice(0, 200)},
      ${String(d.subject || '').slice(0, 300)}, ${d.click && d.click.link ? String(d.click.link).slice(0, 500) : null})`;
  return json(res, 200, { ok: true });
}
