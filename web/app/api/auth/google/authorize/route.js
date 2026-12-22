import { authError } from '../../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function resolveRedirectOrigin(request) {
  const reqUrl = new URL(request.url);
  const forwardedHost = (request.headers.get('x-forwarded-host') || '').split(',')[0].trim();
  const forwardedProto = (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const requestOrigin = forwardedHost
    ? `${forwardedProto || reqUrl.protocol.replace(':', '')}://${forwardedHost}`
    : reqUrl.origin;
  const configured = (process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');
  const allowed = new Set(
    (process.env.KITE_CORS_ORIGINS || '').split(',').map((v) => v.trim().replace(/\/+$/, '')).filter(Boolean),
  );
  if (configured) allowed.add(configured);
  for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (host) allowed.add(`https://${host.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`);
  }
  if (allowed.has(requestOrigin)) return requestOrigin;
  try {
    const parsed = new URL(requestOrigin);
    if (!(process.env.VERCEL || process.env.VERCEL_ENV)
        && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return requestOrigin;
    }
  } catch { /* fall back to configured PUBLIC_APP_URL */ }
  return (configured || reqUrl.origin).replace(/\/+$/, '');
}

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
    const redirect = `${resolveRedirectOrigin(request)}/`;
    const params = new URLSearchParams({ provider: 'google', redirect_to: redirect,
      code_challenge: challenge, code_challenge_method: 's256' });
    return Response.json({ authorization_url: `${supabaseUrl}/auth/v1/authorize?${params}` },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return authError(error, request); }
}
