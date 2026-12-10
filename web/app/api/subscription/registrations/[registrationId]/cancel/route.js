import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../../../lib/auth.js';
import { db } from '../../../../../../lib/db.js';
import { hasAuthCredential } from '../../../../../../lib/request-auth.js';
import { authorizeRegistration, latestPaymentTransaction, registrationPayload, setPaymentStatus } from '../../../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  let auth = null;
  try { auth = hasAuthCredential(request) ? await currentUser(request, { write: true }) : null; }
  catch (error) { return authError(error, request); }
  try {
    const { registrationId } = await params;
    const sql = db();
    const outcome = await sql.begin(async (tx) => {
      const [registration] = await tx`select * from subscription_registrations where id = ${registrationId} for update`;
      if (!registration) return { error: { status: 404, message: 'Subscription registration not found.' } };
      await authorizeRegistration(tx, registration, auth?.user, request.headers.get('x-kite-registration-key'));
      if (registration.status === 'ACTIVE') return { error: { status: 409,
        message: 'This prepaid subscription does not auto-renew. Its verified access remains active until expiry.' } };
      const payment = await latestPaymentTransaction(tx, registration.id);
      if (payment && ['PENDING', 'PROCESSING', 'SUCCESSFUL'].includes(payment.status)) {
        return { error: { status: 409,
          message: 'A payment is in progress or already verified. Refresh its status before taking further action.' } };
      }
      if (payment?.status === 'NOT_INITIATED') await setPaymentStatus(tx, payment, 'CANCELLED', 'registration-cancelled');
      const [updated] = await tx`update subscription_registrations set status = 'CANCELLED', updated_at = now()
        where id = ${registration.id} returning *`;
      return { registration: updated };
    });
    if (outcome.error) return authJson(request, { detail: outcome.error.message }, { status: outcome.error.status });
    const response = Response.json(await registrationPayload(sql, outcome.registration), { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
