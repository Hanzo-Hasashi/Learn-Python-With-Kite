import { authError, supabaseAuth } from '../../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    await enforceRateLimit(request, 'recovery-exchange', '', 10, 900);
    const body = await request.json();
    if (typeof body.code !== 'string' || !body.code || typeof body.code_verifier !== 'string'
        || body.code_verifier.length < 43 || body.code_verifier.length > 128) {
      return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const result = await supabaseAuth('/token?grant_type=pkce', {
      method: 'POST', data: { auth_code: body.code, code_verifier: body.code_verifier },
    });
    if (!result.access_token || !result.user?.id) {
      return Response.json({ detail: 'This password-reset link is invalid or expired.' }, { status: 401 });
    }
    return Response.json({ access_token: result.access_token, refresh_token: result.refresh_token },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return authError(error, request); }
}
