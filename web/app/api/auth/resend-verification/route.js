import { authError, supabaseAuth } from '../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json();
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    await enforceRateLimit(request, 'verification', email, 3, 3600);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const redirect = `${(process.env.PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/+$/, '')}/`;
    await supabaseAuth(`/resend?redirect_to=${encodeURIComponent(redirect)}`, {
      method: 'POST', data: { type: 'signup', email },
    });
    return Response.json({ message: 'If the address needs verification, an email will be sent shortly.' },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return authError(error, request); }
}
