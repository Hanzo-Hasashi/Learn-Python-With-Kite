import { NextResponse } from 'next/server';
import { authError, clearSessionCookies, COOKIE_SESSION, currentUser, supabaseAuth } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clearedResponse(request) {
  const response = NextResponse.json({ ok: true });
  response.headers.set('Cache-Control', 'private, no-store');
  return clearSessionCookies(request, response);
}

export async function POST(request) {
  let auth = null;
  try {
    auth = await currentUser(request, { write: true });
  } catch (error) {
    if (error?.status === 403) return authError(error, request);
    // Even if the session is already expired/missing, clear cookies so sign-out succeeds.
    if (error?.status === 401) {
      const sessionId = request.cookies.get(COOKIE_SESSION)?.value;
      if (sessionId) {
        try { await db()`update auth_sessions set revoked_at = now() where id = ${sessionId}`; }
        catch { /* Best-effort revocation for already expired session. */ }
      }
      return clearedResponse(request);
    }
    return clearedResponse(request);
  }
  const { accessToken, usingCookie, session } = auth;
  if (accessToken) {
    try { await supabaseAuth('/logout?scope=local', { method: 'POST', accessToken }); }
    catch (error) {
      console.warn('Supabase logout returned an error; clearing local session anyway.', error?.message);
    }
  }
  if (usingCookie && session) {
    try { await db()`update auth_sessions set revoked_at = now() where id = ${session.id}`; }
    catch (error) { console.warn('Could not mark auth session revoked.', error?.message); }
  }
  return clearedResponse(request);
}
