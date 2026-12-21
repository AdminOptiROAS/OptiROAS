import { currentUser, json } from '../_lib/core.js';
import { isAdmin } from '../_lib/plan.js';
import { sendMail, KITEO_SUPPORT } from '../_lib/mail.js';
import * as maqraaKK from '../_lib/outreach/maqraa-kk.js';
import * as ybf from '../_lib/outreach/ybf.js';
import * as sinopec from '../_lib/outreach/sinopec.js';
import * as saudiMais from '../_lib/outreach/saudi-mais.js';
import * as ardco from '../_lib/outreach/ardco.js';
import * as sinopecFu from '../_lib/outreach/sinopec-fu.js';
import * as saudiMaisFu from '../_lib/outreach/saudi-mais-fu.js';
import * as ardcoFu from '../_lib/outreach/ardco-fu.js';
import * as maqraaFu from '../_lib/outreach/maqraa-kk-fu.js';

// Team only (ADMIN_EMAILS, signed in): send a prepared Kiteo outreach email as a TEST to the Kiteo admin mailbox.
// Open /api/admin/outreach?r=maqraa-kk while signed in. It never sends to the lead from here.
// Who may trigger it: ADMIN_EMAILS, plus KITEO_OUTREACH_EMAILS (comma-separated; defaults to the owner's account).
const senders = () => (process.env.KITEO_OUTREACH_EMAILS || 'ibrahim.m.haidar@gmail.com,admin@kiteoai.com').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const REPORTS = { 'maqraa-kk': maqraaKK, ybf, sinopec, 'saudi-mais': saudiMais, ardco, 'sinopec-fu': sinopecFu, 'saudi-mais-fu': saudiMaisFu, 'ardco-fu': ardcoFu, 'maqraa-kk-fu': maqraaFu };

export default async function handler(req, res) {
  const user = await currentUser(req);
  if (!user) return json(res, 401, { error: `Not signed in on ${req.headers.host}. Sign in on this same address, then open the link again.` });
  if (!(isAdmin(user) || senders().includes(String(user.email || '').toLowerCase()))) return json(res, 403, { error: `Signed in as ${user.email}, which is not on the team list. Add it to KITEO_OUTREACH_EMAILS in Vercel, or sign in with the team account.` });
  const r = REPORTS[String((req.query && req.query.r) || '')];
  if (!r) return json(res, 404, { error: 'Unknown report.', reports: Object.keys(REPORTS) });
  // Default: a [TEST] copy to the Kiteo admin mailbox. &to=client sends the real email to the lead's address set in the report file.
  const live = String((req.query && req.query.to) || '') === 'client';
  if (live && !r.client) return json(res, 400, { error: 'No client address set for this report yet.' });
  const to = live ? r.client : KITEO_SUPPORT();
  // Per-lead links: kiteoai.com visits from this email show as source "email_<report>" in the daily Kiteo report; Calendly bookings carry the same tag.
  const key = String(req.query.r), src = live ? `email_${key.replace(/[^\w-]/g, '_')}` : 'email_test';
  const html = r.html.replace(/href="(https:\/\/(?:www\.)?(?:kiteoai\.com|calendly\.com)[^"#]*)(#[^"]*)?"/g, (m, url, hash) =>
    `href="${url}${url.includes('?') ? '&amp;' : '?'}utm_source=${src}&amp;utm_medium=email&amp;utm_campaign=outreach${hash || ''}"`);
  const ok = await sendMail({ to, tags: [{ name: 'lead', value: key.replace(/[^\w-]/g, '_') }, { name: 'kind', value: live ? 'client' : 'test' }], subject: (live ? '' : `[TEST ${new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' })}] `) + r.subject, html, text: r.subject + '\n\nhttps://www.kiteoai.com/#kpricing', brand: 'kiteo', ...(live ? { bcc: KITEO_SUPPORT() } : {}) });
  return json(res, ok ? 200 : 502, ok ? { sent: true, to, ...(live ? { copy: KITEO_SUPPORT() } : {}) } : { sent: false, error: 'Email service refused the message; check the logs.' });
}
