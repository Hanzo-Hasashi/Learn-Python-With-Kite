import { authError, supabaseAuth } from '../../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function passwordError(password) {
  if (password.length < 8 || password.length > 128) return 'Password must be between 8 and 128 characters.';
  if (['password', 'password1', 'password123', '12345678', '123456789', 'qwerty123', 'letmein123', 'admin1234'].includes(password.toLowerCase())) return 'Choose a less common password.';
  const kinds = [/[a-z]/.test(password), /[A-Z]/.test(password), /\d/.test(password), /[^a-zA-Z0-9]/.test(password)].filter(Boolean).length;
  return kinds < 2 ? 'Use a mix of letters, numbers, or symbols in your password.' : null;
}

export async function POST(request) {
  try {
    await enforceRateLimit(request, 'password-reset-complete', '', 10, 900);
    const body = await request.json();
    if (typeof body.token !== 'string' || body.token.length < 16 || body.token.length > 4096 || typeof body.password !== 'string') {
      return Response.json({ detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const error = passwordError(body.password);
    if (error) return Response.json({ detail: error }, { status: 422 });
    const user = await supabaseAuth('/user', { method: 'PUT', data: { password: body.password }, accessToken: body.token });
    return Response.json({ ok: Boolean(user.id) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return authError(error, request); }
}
