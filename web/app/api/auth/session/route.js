import { NextResponse } from 'next/server';
import { authJson, applyAuthRefresh, authError, csrfToken, currentUser, establishSession, localUser, supabaseAuth, userPayload } from '../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    await enforceRateLimit(request, 'session-exchange', '', 15, 900);
    const body = await request.json();
    let accessToken = typeof body.access_token === 'string' ? body.access_token : '';
    let refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : '';
    let authUser;
    try {
      authUser = await supabaseAuth('/user', { accessToken });
    } catch (error) {
      if (error.status !== 401 || !refreshToken) throw error;
      const refreshed = await supabaseAuth('/token?grant_type=refresh_token', {
        method: 'POST', data: { refresh_token: refreshToken },
      });
      accessToken = refreshed.access_token || '';
      refreshToken = refreshed.refresh_token || refreshToken;
      authUser = refreshed.user || {};
    }
    if (!accessToken || !authUser?.id || !authUser.email) {
      return authJson(request, { detail: 'This verification link is invalid or expired.' }, { status: 401 });
    }
    const user = await localUser(authUser);
    const remember = Boolean(body.remember_me);
    const response = NextResponse.json({ user: await userPayload(user), csrf_token: csrfToken(user.id) });
    response.headers.set('Cache-Control', 'private, no-store');
    await establishSession(request, response, user, accessToken, refreshToken, remember);
    return response;
  } catch (error) {
    return authError(error, request);
  }
}

export async function GET(request) {
  try {
    const auth = await currentUser(request);
    const { user, session } = auth;
    const response = Response.json({ user: await userPayload(user), csrf_token: csrfToken(user.id),
      remember_me: Boolean(session?.remember_me) }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    return authError(error, request);
  }
}
