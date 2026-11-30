import { currentUser, json, ensureSchema, sql } from '../_lib/core.js';
import { isAdmin } from '../_lib/plan.js';
import { LEADS } from '../_lib/outreach/wa-leads.js';

// Owner-triggered WhatsApp follow-up for one Kiteo lead, through the WhatsApp Cloud API (Meta).
// Needs WHATSAPP_TOKEN (system-user token with whatsapp_business_messaging) and WHATSAPP_PHONE_ID (the Kiteo number's phone number ID).
// Default: a TEST send of the lead's message to KITEO_WA_TEST_TO (the owner's own WhatsApp number). &to=client sends it to the lead.
// ?list=1 shows the leads and templates set up. Every client send is logged in email_events (type wa_sent / wa_failed).
const senders = () => (process.env.KITEO_OUTREACH_EMAILS || 'ibrahim.m.haidar@gmail.com').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

export default async function handler(req, res) {
  const user = await currentUser(req);
  if (!user || !(isAdmin(user) || senders().includes(String(user.email || '').toLowerCase()))) return json(res, 403, { error: 'Team accounts only. Sign in on kiteoai.com first.' });
  const q = req.query || {};
  if (q.list) return json(res, 200, { leads: Object.fromEntries(Object.entries(LEADS).map(([k, l]) => [k, `${l.name} · +${l.phone} · ${l.template} (${l.lang})`])) });
  const l = LEADS[String(q.lead || '')];
  if (!l) return json(res, 404, { error: 'Unknown lead. Add &list=1 to see them.', leads: Object.keys(LEADS) });
  const token = process.env.WHATSAPP_TOKEN, phoneId = process.env.WHATSAPP_PHONE_ID;
  if (!token || !phoneId) return json(res, 500, { error: 'WhatsApp is not connected yet: add WHATSAPP_TOKEN and WHATSAPP_PHONE_ID in Vercel.' });
  const live = String(q.to || '') === 'client';
  const to = live ? l.phone : String(process.env.KITEO_WA_TEST_TO || '').replace(/\D/g, '');
  if (!to) return json(res, 400, { error: 'Set KITEO_WA_TEST_TO (your own WhatsApp number) in Vercel for test sends, or add &to=client.' });
  const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: {
      name: l.template, language: { code: l.lang },
      components: [{ type: 'body', parameters: l.params.map(text => ({ type: 'text', text })) }] } })
  });
  const out = await r.json().catch(() => ({}));
  if (live) {
    await ensureSchema();
    await sql`insert into email_events(email_id, type, lead, to_addr, subject) values(${(out.messages && out.messages[0] && out.messages[0].id) || null},
      ${r.ok ? 'wa_sent' : 'wa_failed'}, ${String(q.lead)}, ${'+' + l.phone}, ${l.template})`.catch(() => {});
  }
  if (!r.ok) return json(res, 502, { sent: false, to: '+' + to, error: (out.error && (out.error.error_user_msg || out.error.message)) || 'WhatsApp refused the message.' });
  return json(res, 200, { sent: true, test: !live, to: '+' + to, lead: l.name, template: l.template });
}
