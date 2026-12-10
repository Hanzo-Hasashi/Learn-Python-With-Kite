import { authJson, applyAuthRefresh, authError, currentUser } from '../../../lib/auth.js';
import { db } from '../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user } = auth;
    const body = await request.json();
    if (body.theme !== undefined && !['light', 'dark', 'system'].includes(body.theme)) {
      return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    if (body.notifications !== undefined && typeof body.notifications !== 'boolean') {
      return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const settings = typeof user.settings === 'string' ? JSON.parse(user.settings || '{}') : { ...(user.settings || {}) };
    if (body.theme !== undefined) settings.theme = body.theme;
    if (body.notifications !== undefined) settings.notifications = body.notifications;
    const [updated] = await db()`update users set settings = ${JSON.stringify(settings)} where id = ${user.id}
      returning id, auth_subject, email, name, xp, streak, best_streak, last_active, settings`;
    const saved = typeof updated.settings === 'string' ? JSON.parse(updated.settings || '{}') : updated.settings;
    const response = Response.json(saved, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
