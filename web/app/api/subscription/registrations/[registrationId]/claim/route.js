import { createHash, timingSafeEqual } from 'node:crypto';
import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../../../lib/auth.js';
import { db } from '../../../../../../lib/db.js';
import { registrationPayload } from '../../../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameHash(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function POST(request, { params }) {
  try {
    const auth = await currentUser(request, { write: true });
    const body = await request.json();
    if (typeof body.access_key !== 'string' || body.access_key.length < 43 || body.access_key.length > 128
        || !/^[A-Za-z0-9_-]+$/.test(body.access_key)) {
      return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const { registrationId } = await params;
    const sql = db();
    const registration = await sql.begin(async (tx) => {
      const [row] = await tx`select * from subscription_registrations where id = ${registrationId} for update`;
      if (!row || !sameHash(row.access_key_hash, createHash('sha256').update(body.access_key).digest('hex'))) {
        return { error: { status: 404, message: 'Subscription registration not found.' } };
      }
      if (row.user_id != null && Number(row.user_id) !== Number(auth.user.id)) {
        return { error: { status: 409, message: 'This registration is already associated with another account.' } };
      }
      const [updated] = await tx`update subscription_registrations set user_id = ${auth.user.id}, updated_at = now()
        where id = ${row.id} returning *`;
      return updated;
    });
    if (registration.error) return authJson(request, { detail: registration.error.message }, { status: registration.error.status });
    const response = Response.json(await registrationPayload(sql, registration), { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
