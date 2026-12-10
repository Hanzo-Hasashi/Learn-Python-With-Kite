import { authError, supabaseAuth } from '../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json();
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    await enforceRateLimit(request, 'password-reset', email, 4, 3600);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const redirect = `${(process.env.PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/+$/, '')}/#reset`;
    const recovery = { email };
    if (typeof body.code_challenge === 'string' && typeof body.code_challenge_method === 'string') {
      if (body.code_challenge.length < 43 || body.code_challenge.length > 128 || body.code_challenge_method !== 's256') {
        return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
      }
      recovery.code_challenge = body.code_challenge;
      recovery.code_challenge_method = body.code_challenge_method;
    }
    await supabaseAuth(`/recover?redirect_to=${encodeURIComponent(redirect)}`, { method: 'POST', data: recovery });
    return Response.json({ message: 'If that address has an account, password reset instructions will be sent.' },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return authError(error, request); }
}
