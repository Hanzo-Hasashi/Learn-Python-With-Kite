import { authError } from '../../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    await enforceRateLimit(request, 'google', '', 10, 900);
    const challenge = new URL(request.url).searchParams.get('code_challenge') || '';
    if (challenge.length < 43 || challenge.length > 128) {
      return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
    if (!supabaseUrl || !process.env.SUPABASE_ANON_KEY) {
      return Response.json({ detail: 'Google sign-in requires configured Supabase Auth and Google OAuth credentials.' }, { status: 503 });
    }
    const redirect = `${(process.env.PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/+$/, '')}/`;
    const params = new URLSearchParams({ provider: 'google', redirect_to: redirect,
      code_challenge: challenge, code_challenge_method: 's256' });
    return Response.json({ authorization_url: `${supabaseUrl}/auth/v1/authorize?${params}` },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return authError(error, request); }
}
