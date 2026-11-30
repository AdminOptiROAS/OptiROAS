import { currentUser, json, ensureSchema, sql } from '../_lib/core.js';
import { isAdmin } from '../_lib/plan.js';
import { LEADS } from '../_lib/outreach/wa-leads.js';

// Owner-triggered WhatsApp follow-up for one Kiteo lead, through the WhatsApp Cloud API (Meta).
// Needs WHATSAPP_TOKEN (system-user token with whatsapp_business_messaging) and WHATSAPP_PHONE_ID (the Kiteo number's phone number ID).
// Default: a TEST send of the lead's message to KITEO_WA_TEST_TO (the owner's own WhatsApp number). &to=client sends it to the lead.
// ?list=1 shows the leads and templates set up. Every client send is logged in email_events (type wa_sent / wa_failed).

// The two templates, submitted to Meta for approval with ?templates=create (needs WHATSAPP_WABA_ID). ?templates=status shows their review status.
const CAL = 'https://calendly.com/admin-kiteoai/kiteo-15-minute-ai-visibility-call';
const TEMPLATES = [
  ['kiteo_report_sent', 'en', "Hi {{1}}, this is the Kiteo team. We've sent the AI visibility report for {{2}} to {{3}}. It shows what ChatGPT and Gemini tell your customers, and who they recommend instead. If it isn't in your inbox, please check spam. Happy to walk you through it.", ['Parvez', 'Sinopec', 'name@example.com'], 'Book a 15-min call', CAL],
  ['kiteo_report_sent', 'ar', 'مرحباً {{1}}، معكم فريق Kiteo. أرسلنا تقرير ظهور {{2}} في الذكاء الاصطناعي إلى {{3}}. يوضح التقرير ما يقوله ChatGPT وGemini لعملائكم ومن يرشّحان بدلاً منكم. إن لم يصلكم، يُرجى التحقق من مجلد الرسائل غير المرغوبة. يسعدنا شرح النتائج لكم.', ['الأستاذ علاء', 'مقرأة الملك خالد', 'name@example.com'], 'احجز مكالمة 15 دقيقة', CAL],
  ['kiteo_details_request', 'en', "Hi {{1}}, this is the Kiteo team. Thanks for your interest in checking whether ChatGPT and Gemini recommend your business. To prepare your free AI report, reply with your business name, your website or Instagram, and the city you serve.", ['Sandeep'], 'Visit Kiteo', 'https://www.kiteoai.com/'],
  ['kiteo_details_request', 'ar', 'مرحباً {{1}}، معكم فريق Kiteo. شكراً لاهتمامك بمعرفة ما إذا كان ChatGPT وGemini يرشّحان نشاطك التجاري. لنجهّز تقريرك المجاني، أرسل لنا اسم نشاطك، وموقعك أو حسابك على إنستغرام، والمدينة التي تخدمها.', ['محمد'], 'زيارة Kiteo', 'https://www.kiteoai.com/'],
];
async function templates(mode, token) {
  // The WhatsApp Business Account ID: WHATSAPP_WABA_ID if set, otherwise read from the token itself (the account it was granted for).
  let waba = process.env.WHATSAPP_WABA_ID;
  if (!waba) {
    const d = await fetch(`https://graph.facebook.com/v21.0/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(token)}`).then(r => r.json()).catch(() => ({}));
    const sc = ((d.data && d.data.granular_scopes) || []).find(x => x.scope === 'whatsapp_business_management');
    waba = sc && sc.target_ids && sc.target_ids[0];
  }
  if (!waba) return { status: 500, body: { error: 'Could not find the WhatsApp Business Account from the token. Check the token has whatsapp_business_management for the Kiteo WhatsApp account, or add WHATSAPP_WABA_ID in Vercel.' } };
  const G = `https://graph.facebook.com/v21.0/${waba}/message_templates`;
  if (mode === 'status') {
    const r = await fetch(`${G}?fields=name,language,status,rejected_reason&limit=50`, { headers: { Authorization: `Bearer ${token}` } });
    const j = await r.json().catch(() => ({}));
    return { status: r.ok ? 200 : 502, body: r.ok ? { templates: (j.data || []).filter(t => t.name.startsWith('kiteo_')) } : { error: j.error && j.error.message } };
  }
  const results = [];
  for (const [name, language, text, example, btn, url] of TEMPLATES) {
    const r = await fetch(G, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, language, category: 'MARKETING', components: [
        { type: 'BODY', text, example: { body_text: [example] } },
        { type: 'BUTTONS', buttons: [{ type: 'URL', text: btn, url }] }] }) });
    const j = await r.json().catch(() => ({}));
    results.push({ name, language, ok: r.ok, status: j.status, error: j.error && (j.error.error_user_msg || j.error.message) });
  }
  return { status: 200, body: { submitted: results } };
}

const senders = () => (process.env.KITEO_OUTREACH_EMAILS || 'ibrahim.m.haidar@gmail.com').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

export default async function handler(req, res) {
  const user = await currentUser(req);
  if (!user || !(isAdmin(user) || senders().includes(String(user.email || '').toLowerCase()))) return json(res, 403, { error: 'Team accounts only. Sign in on kiteoai.com first.' });
  const q = req.query || {};
  if (q.list) return json(res, 200, { leads: Object.fromEntries(Object.entries(LEADS).map(([k, l]) => [k, `${l.name} · +${l.phone} · ${l.template} (${l.lang})`])) });
  if (q.templates) {
    if (!process.env.WHATSAPP_TOKEN) return json(res, 500, { error: 'Add WHATSAPP_TOKEN in Vercel first.' });
    const t = await templates(String(q.templates), process.env.WHATSAPP_TOKEN);
    return json(res, t.status, t.body);
  }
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
