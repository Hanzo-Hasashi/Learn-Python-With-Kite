import { NextResponse } from 'next/server';
import { authError, csrfToken, establishSession, localUser, supabaseAuth, userPayload } from '../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json();
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    await enforceRateLimit(request, 'login', email, 8, 900);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length > 128) {
      return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const result = await supabaseAuth('/token?grant_type=password', {
      method: 'POST', data: { email, password },
    });
    if (!result.access_token || !result.user?.id) {
      return Response.json({ detail: 'Email or password is incorrect.' }, { status: 401 });
    }
    const user = await localUser(result.user);
    const response = NextResponse.json({ user: await userPayload(user), csrf_token: csrfToken(user.id) });
    response.headers.set('Cache-Control', 'private, no-store');
    await establishSession(request, response, user, result.access_token, result.refresh_token, Boolean(body.remember_me));
    return response;
  } catch (error) {
    return authError(error, request);
  }
}
