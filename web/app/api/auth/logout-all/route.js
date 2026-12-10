import { NextResponse } from 'next/server';
import { authError, COOKIE_SESSION, currentUser, supabaseAuth } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user, accessToken } = auth;
    try {
      await db().begin(async (tx) => {
        await tx`update auth_sessions set revoked_at = now() where user_id = ${user.id} and revoked_at is null`;
        await tx`update users set auth_session_version = auth_session_version + 1 where id = ${user.id}`;
        await supabaseAuth('/logout?scope=global', { method: 'POST', accessToken });
      });
    } catch (error) { return authError(error, request); }
    const response = NextResponse.json({ ok: true });
    response.headers.set('Cache-Control', 'private, no-store');
    response.cookies.delete('kite_access');
    response.cookies.delete('kite_refresh');
    response.cookies.delete(COOKIE_SESSION);
    return response;
  } catch (error) { return authError(error, request); }
}
