import { db } from '../../../../lib/db.js';
import { authError, csrfToken, establishSession, localUser, supabaseAuth, userPayload, verifiedEmail } from '../../../../lib/auth.js';
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validEmail(value) {
  return typeof value === 'string' && value.length <= 320
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function passwordError(password) {
  if (password.length < 8 || password.length > 128) return 'Password must be between 8 and 128 characters.';
  if (['password', 'password1', 'password123', '12345678', '123456789', 'qwerty123', 'letmein123', 'admin1234'].includes(password.toLowerCase())) {
    return 'Choose a less common password.';
  }
  const categories = [/[a-z]/.test(password), /[A-Z]/.test(password), /\d/.test(password), /[^a-zA-Z0-9]/.test(password)].filter(Boolean).length;
  return categories < 2 ? 'Use a mix of letters, numbers, or symbols in your password.' : null;
}

export async function POST(request) {
  try {
    const body = await request.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    await enforceRateLimit(request, 'register', email, 5, 3600);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!name || name.length > 80 || !validEmail(email) || password.length < 8 || password.length > 128) {
      return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const strength = passwordError(password);
    if (strength) return Response.json({ detail: strength }, { status: 422 });
    const redirect = `${(process.env.PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/+$/, '')}/`;
    const result = await supabaseAuth(`/signup?redirect_to=${encodeURIComponent(redirect)}`, {
      method: 'POST', data: { email, password, data: { name } },
    });
    const authUser = result.user || {};
    if (!result.access_token || !authUser.id || !verifiedEmail(authUser)) {
      return Response.json({ message: 'If this address can be registered, check your inbox for verification instructions.' },
        { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
    }
    const user = await localUser(authUser);
    await db()`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
      values (${user.id}, 'Welcome to Kite!', 'Your learning journey starts here.', 'updates', false, 'welcome', 'learn', now())
      on conflict do nothing`;
    const response = NextResponse.json({ user: await userPayload(user), csrf_token: csrfToken(user.id) }, { status: 201 });
    response.headers.set('Cache-Control', 'private, no-store');
    await establishSession(
      request, response, user, result.access_token, result.refresh_token, Boolean(body.remember_me),
    );
    return response;
  } catch (error) {
    return authError(error, request);
  }
}
