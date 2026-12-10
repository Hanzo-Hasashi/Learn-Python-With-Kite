import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../../lib/auth.js';
import { db } from '../../../../../lib/db.js';
import { hasAuthCredential } from '../../../../../lib/request-auth.js';
import { authorizeRegistration, registrationPayload } from '../../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  let auth = null;
  try { auth = hasAuthCredential(request) ? await currentUser(request) : null; }
  catch (error) { return authError(error, request); }
  try {
    const { registrationId } = await params;
    const sql = db();
    const [registration] = await sql`select * from subscription_registrations where id = ${registrationId} limit 1`;
    if (!registration) return authJson(request, { detail: 'Subscription registration not found.' }, { status: 404 });
    await authorizeRegistration(sql, registration, auth?.user, request.headers.get('x-kite-registration-key'));
    const response = Response.json(await registrationPayload(sql, registration), { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
