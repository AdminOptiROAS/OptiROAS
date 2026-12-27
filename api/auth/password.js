import { ensureSchema, sql, json, body, currentUser, checkPassword, hashPassword, startSession, cookies, sha } from '../_lib/core.js';

// Change password while signed in: needs the current password. Signs out every other device (and ends connected apps' access), keeps this one signed in.
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST' });
  await ensureSchema();
  const u = await currentUser(req);
  if (!u) return json(res, 401, { error: 'Sign in first.' });
  const { current, password } = body(req);
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) return json(res, 400, { error: 'Use a new password of at least 8 characters.', field: 'password' });
  const r = (await sql`select pass_hash from users where id=${u.id}`)[0];
  if (!r || typeof current !== 'string' || !checkPassword(current, r.pass_hash)) return json(res, 400, { error: 'Your current password isn’t right.', field: 'current' });
  if (checkPassword(password, r.pass_hash)) return json(res, 400, { error: 'Choose a password you haven’t used here before.', field: 'password' });
  await sql`update users set pass_hash=${hashPassword(password)} where id=${u.id}`;
  const mine = cookies(req).or_session;
  await sql`delete from sessions where user_id=${u.id} and token_hash <> ${mine ? sha(mine) : ''}`;
  await sql`delete from mcp_tokens where user_id=${u.id}`.catch(() => {});
  return json(res, 200, { ok: true });
}
