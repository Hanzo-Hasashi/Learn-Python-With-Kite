import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';
import { hasAuthCredential } from '../../../../lib/request-auth.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  let auth = null;
  if (hasAuthCredential(request)) {
    try { auth = await currentUser(request, { write: true }); }
    catch (error) {
      if (error?.status !== 401) return authError(error, request);
    }
  }

  let body;
  try { body = await request.json(); }
  catch { return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 }); }
  if (typeof body?.error !== 'boolean') {
    return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
  }

  if (auth?.user) {
    if (body.error) {
      await db()`insert into playground_errors (user_id, created_at, fixed_at)
        values (${auth.user.id}, now(), null)`;
    } else {
      await db()`update playground_errors set fixed_at = now() where id = (
        select id from playground_errors where user_id = ${auth.user.id} and fixed_at is null
        order by created_at, id limit 1)`;
    }
  }

  const response = Response.json({ recorded: Boolean(auth?.user) }, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
  return applyAuthRefresh(request, response, auth);
}
