import { applyAuthRefresh, authError, csrfToken, currentUser, userPayload } from '../../../../lib/auth.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user } = auth;
    const response = Response.json({ user: await userPayload(user), csrf_token: csrfToken(user.id) },
      { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
