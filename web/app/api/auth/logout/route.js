import { NextResponse } from 'next/server';
import { authError, COOKIE_SESSION, currentUser, supabaseAuth } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user, accessToken, usingCookie, session } = auth;
    if (accessToken) {
      try { await supabaseAuth('/logout?scope=local', { method: 'POST', accessToken }); }
      catch (error) { return authError(error, request); }
    }
    if (usingCookie && session) await db()`update auth_sessions set revoked_at = now() where id = ${session.id}`;
    const response = NextResponse.json({ ok: true });
    response.headers.set('Cache-Control', 'private, no-store');
    if (usingCookie) {
      response.cookies.delete('kite_access');
      response.cookies.delete('kite_refresh');
      response.cookies.delete(COOKIE_SESSION);
    }
    return response;
  } catch (error) { return authError(error, request); }
}
