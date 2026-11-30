// Transactional email through Resend (https://resend.com). Needs RESEND_API_KEY and a verified sending domain.
export const mailOn = () => !!process.env.RESEND_API_KEY;
export const SITE = () => process.env.SITE_URL || 'https://optiroas.com';
const FROM = () => process.env.EMAIL_FROM || 'OptiROAS <noreply@optiroas.com>';
const SUPPORT = 'admin@optiroas.com';
// Kiteo has its own support mailbox and sends from KITEO_EMAIL_FROM (kiteoai.com) with KITEO_RESEND_API_KEY.
export const KITEO_SUPPORT = () => process.env.KITEO_SUPPORT_EMAIL || 'admin@kiteoai.com';
const KITEO_FROM = () => process.env.KITEO_EMAIL_FROM || FROM().replace(/^[^<]*</, 'Kiteo <');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export async function sendMail({ to, subject, html, text, attachments, brand, bcc, tags }) {
  if (!mailOn()) { console.error('mail: RESEND_API_KEY not set, email not sent:', subject); return false; }
  const K = brand === 'kiteo';
  // Kiteo sends with its own Resend key (KITEO_RESEND_API_KEY, allowed to send from kiteoai.com); OptiROAS keeps RESEND_API_KEY.
  const key = K && process.env.KITEO_RESEND_API_KEY || process.env.RESEND_API_KEY;
  const send = from => fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], ...(bcc ? { bcc: [].concat(bcc) } : {}), subject, html, text, reply_to: K ? KITEO_SUPPORT() : SUPPORT, ...(attachments && attachments.length ? { attachments } : {}), ...(tags && tags.length ? { tags } : {}) })
  });
  try {
    let r = await send(K ? KITEO_FROM() : FROM());
    // Safety net: if the key can't send from kiteoai.com yet, send as "Kiteo" from the OptiROAS address rather than lose the email (replies still go to admin@kiteoai.com).
    if (K && r.status === 403 && !/@optiroas\.com/i.test(KITEO_FROM())) {
      console.error('mail: key not allowed to send from kiteoai.com, sent from the OptiROAS address instead. Add KITEO_RESEND_API_KEY.');
      r = await send(FROM().replace(/^[^<]*</, 'Kiteo <'));
    }
    if (!r.ok) { console.error('mail: Resend returned', r.status, (await r.text()).slice(0, 300)); return false; }
    return true;
  } catch (e) { console.error('mail:', e.message); return false; }
}

// One simple branded layout, English or Arabic.
// brand: 'optiroas' (default) or 'kiteo' (the AI visibility product)
export const KITEO_SITE = () => process.env.KITEO_SITE_URL || 'https://www.kiteoai.com';
export function layout({ lang, title, intro, button, link, outro, paras = [], unsub, brand }) {
  const K = brand === 'kiteo', C = K ? '#1e4fd8' : '#0a6c86';
  const ar = lang === 'ar', dir = ar ? 'rtl' : 'ltr';
  const html = `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${dir}"><body style="margin:0;background:#f4f7f9;font-family:Segoe UI,Arial,sans-serif;color:#0f1f2b">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:12px;padding:32px;text-align:${ar ? 'right' : 'left'}">
<tr><td style="font-size:22px;font-weight:800;color:#0f1f2b">${K ? `<span style="color:${C}">◆</span> Kiteo` : 'Opti<span style="color:#0a6c86">ROAS</span>'}</td></tr>
<tr><td style="padding-top:20px;font-size:18px;font-weight:700">${esc(title)}</td></tr>
<tr><td style="padding-top:10px;font-size:15px;line-height:1.6;color:#3d4f5c">${esc(intro)}</td></tr>
${paras.map(x => `<tr><td style="padding-top:10px;font-size:15px;line-height:1.6;color:#3d4f5c">${Array.isArray(x) ? `${esc(x[0])} <a href="${esc(x[1])}" style="color:${C};font-weight:600">${esc(x[2])}</a>` : esc(x)}</td></tr>`).join('')}
<tr><td style="padding:24px 0"><a href="${esc(link)}" style="background:${C};color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">${esc(button)}</a></td></tr>
<tr><td style="font-size:13px;line-height:1.6;color:#6b7c88">${esc(outro)}<br><br>${ar ? 'إذا لم يعمل الزر، انسخ هذا الرابط:' : 'If the button doesn’t work, copy this link:'}<br><span style="word-break:break-all">${esc(link)}</span></td></tr>
</table><p style="font-size:12px;color:#8a99a4">${K ? 'Kiteo' : 'OptiROAS'}, a product of Baan Technology Services FZC · ${K ? KITEO_SUPPORT() : SUPPORT}${unsub ? ` · <a href="${esc(unsub)}" style="color:#8a99a4">${ar ? 'إلغاء الاشتراك' : 'Unsubscribe'}</a>` : ''}</p></td></tr></table></body></html>`;
  const text = `${title}\n\n${intro}\n\n${paras.map(x => (Array.isArray(x) ? `${x[0]} ${x[2]}: ${x[1]}` : x) + '\n\n').join('')}${button}: ${link}\n\n${outro}\n\n${K ? 'Kiteo' : 'OptiROAS'}, a product of Baan Technology Services FZC · ${K ? KITEO_SUPPORT() : SUPPORT}${unsub ? `\n${ar ? 'إلغاء الاشتراك' : 'Unsubscribe'}: ${unsub}` : ''}`;
  return { html, text, brand: K ? 'kiteo' : undefined };
}
