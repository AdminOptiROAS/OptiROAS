import { ensureSchema, sql, json, body, currentUser, brandOf } from '../_lib/core.js';
import { ensureAi, COUNTRIES } from '../_lib/ai.js';
import { ensureMcp } from '../_lib/mcp-auth.js';

// Kiteo "My account": profile, business details (shared with the tracked brand) and connected apps.
const clip = (s, n) => String(s == null ? '' : s).trim().slice(0, n);
const site = s => clip(s, 120).replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[/?#].*$/, '').toLowerCase();

async function read(u) {
  const me = (await sql`select name, email, phone, company, website from users where id=${u.id}`)[0] || {};
  const b = (await sql`select brand, website, country, competitors, (select count(*)::int from ai_prompts p where p.user_id=ai_brands.user_id) as questions from ai_brands where user_id=${u.id}`.catch(() => []))[0] || null;
  const apps = await sql`select c.name, max(t.created_at) as connected_at from mcp_tokens t join mcp_clients c on c.id=t.client_id
    where t.user_id=${u.id} and t.kind='refresh' and t.expires_at > now() group by c.name order by 2 desc`.catch(() => []);
  return {
    profile: { name: me.name || '', email: me.email, phone: me.phone || '' },
    business: { brand: (b && b.brand) || me.company || '', website: (b && b.website) || me.website || '', country: (b && b.country) || '', tracked: !!b,
      competitors: b ? (b.competitors || []).length : 0, questions: b ? b.questions : 0 },
    countries: Object.entries(COUNTRIES).map(([code, v]) => ({ code, en: v.en, ar: v.ar })),
    apps: apps.map(a => ({ name: a.name, connectedAt: a.connected_at }))
  };
}

export default async function handler(req, res) {
  if (brandOf(req) !== 'kiteo' && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(req.headers.host || ''))) return json(res, 404, { error: 'Not found.' });
  await ensureSchema(); await ensureAi(); await ensureMcp();
  const u = await currentUser(req);
  if (!u) return json(res, 401, { error: 'Sign in first.' });
  if (req.method === 'GET') return json(res, 200, await read(u));
  if (req.method !== 'POST') return json(res, 405, { error: 'Use GET or POST' });
  const b = body(req);

  if (b.section === 'profile') {
    const name = clip(b.name, 80), phone = clip(b.phone, 30);
    if (!name) return json(res, 400, { error: 'Enter your name.', field: 'name' });
    if (phone && !/^\+?[0-9 ()-]{7,20}$/.test(phone)) return json(res, 400, { error: 'Enter a phone number with digits only, like +971 50 123 4567.', field: 'phone' });
    await sql`update users set name=${name}, phone=${phone || null} where id=${u.id}`;
  } else if (b.section === 'business') {
    const brand = clip(b.brand, 80), website = site(b.website), country = COUNTRIES[b.country] ? b.country : null;
    if (!brand) return json(res, 400, { error: 'Enter your brand name.', field: 'brand' });
    if (website && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(website)) return json(res, 400, { error: 'Enter a website like example.com.', field: 'website' });
    await sql`update users set company=${brand}, website=${website || null} where id=${u.id}`;
    // the tracked brand follows; its next check uses the new details
    await sql`update ai_brands set brand=${brand}, website=${website || null}, country=coalesce(${country}, country), updated_at=now() where user_id=${u.id}`;
  } else if (b.section === 'apps') {
    await sql`delete from mcp_tokens where user_id=${u.id}`;
  } else return json(res, 400, { error: 'Unknown section.' });
  return json(res, 200, await read(u));
}
