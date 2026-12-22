import { authJson, applyAuthRefresh, authError, currentUser, supabaseAuth, verifyPassword } from '../../../../lib/auth.js';
import { enforceRateLimit } from '../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function passwordError(password) {
  if (password.length < 8 || password.length > 128) return 'Password must be between 8 and 128 characters.';
  if (['password', 'password1', 'password123', '12345678', '123456789', 'qwerty123', 'letmein123', 'admin1234'].includes(password.toLowerCase())) return 'Choose a less common password.';
  const kinds = [/[a-z]/.test(password), /[A-Z]/.test(password), /\d/.test(password), /[^a-zA-Z0-9]/.test(password)].filter(Boolean).length;
  return kinds < 2 ? 'Use a mix of letters, numbers, or symbols in your password.' : null;
}

export async function PATCH(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user, accessToken } = auth;
    await enforceRateLimit(request, 'password-change', user.email, 5, 900);
    const body = await request.json();
    if (typeof body.current_password !== 'string' || !body.current_password || body.current_password.length > 128
        || typeof body.new_password !== 'string') {
      return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const error = passwordError(body.new_password);
    if (error) return authJson(request, { detail: error }, { status: 422 });
    await verifyPassword(user.email, body.current_password);
    await supabaseAuth('/user', { method: 'PUT', data: { password: body.new_password }, accessToken });
    const response = Response.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
