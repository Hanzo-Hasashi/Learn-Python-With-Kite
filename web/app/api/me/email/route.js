import { authJson, applyAuthRefresh, authError, currentUser, supabaseAuth, verifyPassword } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';
import { enforceRateLimit } from '../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user, accessToken } = auth;
    await enforceRateLimit(request, 'email-change', user.email, 5, 900);
    const body = await request.json();
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320
        || typeof body.password !== 'string' || body.password.length < 1 || body.password.length > 128) {
      return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    await verifyPassword(user.email, body.password);
    const [existing] = await db()`select id from users where lower(email) = ${email} and id <> ${user.id} limit 1`;
    if (existing) return authJson(request, { detail: 'An account with that email already exists.' }, { status: 409 });
    await supabaseAuth('/user', { method: 'PUT', data: { email }, accessToken });
    const response = Response.json({ message: 'Check your new email address to confirm the change.' },
      { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
