import { NextResponse } from 'next/server';
import { authJson, authError, authResponse, COOKIE_SESSION, currentUser } from '../../../../../../lib/auth.js';
import { db } from '../../../../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  try {
    const { user } = await currentUser(request, { write: true });
    const { sessionId } = await params;
    const [session] = await db()`select id from auth_sessions
      where id = ${sessionId} and user_id = ${user.id} and revoked_at is null limit 1`;
    if (!session) return authJson(request, { detail: 'This session could not be found.' }, { status: 404 });
    await db()`update auth_sessions set revoked_at = now() where id = ${sessionId} and user_id = ${user.id}`;
    const current = request.cookies.get(COOKIE_SESSION)?.value === sessionId;
    const response = NextResponse.json({ ok: true, current });
    response.headers.set('Cache-Control', 'private, no-store');
    if (current) {
      response.cookies.delete('kite_access');
      response.cookies.delete('kite_refresh');
      response.cookies.delete(COOKIE_SESSION);
    }
    return authResponse(request, response);
  } catch (error) { return authError(error, request); }
}
