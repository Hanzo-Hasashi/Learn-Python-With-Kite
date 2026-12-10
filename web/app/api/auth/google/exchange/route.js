import { NextResponse } from 'next/server';
import { authError, csrfToken, establishSession, localUser, supabaseAuth, userPayload } from '../../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    await enforceRateLimit(request, 'google-exchange', '', 10, 900);
    const body = await request.json();
    if (typeof body.code !== 'string' || !body.code || typeof body.code_verifier !== 'string'
        || body.code_verifier.length < 43 || body.code_verifier.length > 128) {
      return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const result = await supabaseAuth('/token?grant_type=pkce', {
      method: 'POST', data: { auth_code: body.code, code_verifier: body.code_verifier },
    });
    if (!result.access_token || !result.user?.id) {
      return Response.json({ detail: 'Google sign-in could not verify your account.' }, { status: 401 });
    }
    const user = await localUser(result.user);
    const response = NextResponse.json({ user: await userPayload(user), csrf_token: csrfToken(user.id) });
    response.headers.set('Cache-Control', 'private, no-store');
    await establishSession(request, response, user, result.access_token, result.refresh_token, Boolean(body.remember_me));
    return response;
  } catch (error) { return authError(error, request); }
}
