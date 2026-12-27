// Kiteo "Manage billing": opens the customer's own Stripe billing page straight away, with no second email sign-in.
// Needs STRIPE_SECRET_KEY in Vercel (a restricted key with Customer portal: write). Without it, or before the customer has a Stripe record,
// the page falls back to Stripe's email sign-in link.
import { sql, json, currentUser } from '../_lib/core.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST' });
  const u = await currentUser(req);
  if (!u) return json(res, 401, { error: 'Sign in first.' });
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return json(res, 501, { code: 'no_key', error: 'Billing sign-in link only.' });
  const c = (await sql`select stripe_customer_id from users where id=${u.id}`)[0];
  if (!c || !c.stripe_customer_id) return json(res, 404, { code: 'no_customer', error: 'No billing record yet.' });
  const site = u.brand === 'kiteo' ? 'https://www.kiteoai.com' : 'https://www.optiroas.com';
  const r = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ customer: c.stripe_customer_id, return_url: `${site}/#account` })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.url) { console.error('stripe portal session failed', r.status, j.error && j.error.message); return json(res, 502, { code: 'stripe', error: 'Could not open billing right now.' }); }
  return json(res, 200, { url: j.url });
}
