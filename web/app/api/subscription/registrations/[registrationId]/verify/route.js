import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../../../lib/auth.js';
import { db } from '../../../../../../lib/db.js';
import { hasAuthCredential } from '../../../../../../lib/request-auth.js';
import { authorizeRegistration, latestPaymentTransaction, lencoEnabled, registrationPayload, reconcilePaymentResult, verifyLencoPayment } from '../../../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  let auth = null;
  try { auth = hasAuthCredential(request) ? await currentUser(request, { write: true }) : null; }
  catch (error) { return authError(error, request); }
  try {
    const { registrationId } = await params;
    const sql = db();
    const [registration] = await sql`select * from subscription_registrations where id = ${registrationId} limit 1`;
    if (!registration) return authJson(request, { detail: 'Subscription registration not found.' }, { status: 404 });
    await authorizeRegistration(sql, registration, auth?.user, request.headers.get('x-kite-registration-key'));
    const payment = await latestPaymentTransaction(sql, registration.id);
    if (!payment?.provider_id) {
      const response = Response.json(await registrationPayload(sql, registration), { headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }
    const [config] = await sql`select enabled from payment_provider_configurations where provider_id = ${payment.provider_id} limit 1`;
    if (!config?.enabled || !['lenco_airtel', 'lenco_mtn', 'lenco_zamtel'].includes(payment.provider_id) || !lencoEnabled()) {
      const response = Response.json(await registrationPayload(sql, registration), { headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }
    const result = await verifyLencoPayment(payment.reference, payment.provider_reference);
    if (result.verified && result.operator !== payment.provider_id.slice('lenco_'.length)) result.verified = false;
    await sql.begin((tx) => reconcilePaymentResult(tx, payment.id, result, 'verification'));
    const [freshRegistration] = await sql`select * from subscription_registrations where id = ${registration.id}`;
    const response = Response.json(await registrationPayload(sql, freshRegistration), { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (error?.status === 503) return authJson(request, { detail: 'Payment status could not be confirmed. Please check again.' }, { status: 503 });
    return authError(error, request);
  }
}
