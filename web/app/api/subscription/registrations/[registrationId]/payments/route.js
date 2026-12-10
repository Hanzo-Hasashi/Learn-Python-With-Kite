import { randomUUID } from 'node:crypto';
import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../../../lib/auth.js';
import { db } from '../../../../../../lib/db.js';
import { hasAuthCredential } from '../../../../../../lib/request-auth.js';
import { authorizeRegistration, decryptSubscriptionPhone, lencoEnabled, lencoRequest, latestPaymentTransaction, registrationPayload, setPaymentStatus } from '../../../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function validateLencoData(data, payment, operator, providerReference = null) {
  const numericAmount = Number(data?.amount);
  const details = data?.mobileMoneyDetails;
  if (data?.reference !== payment.reference || !Number.isFinite(numericAmount)
      || numericAmount !== Number(payment.amount) || data?.currency !== 'ZMW'
      || data?.type !== 'mobile-money' || typeof data?.lencoReference !== 'string'
      || !data.lencoReference.trim() || providerReference && data.lencoReference !== providerReference
      || !details || details.country !== 'zm' || details.operator !== operator) {
    throw new Error('Lenco returned collection details that do not match the request.');
  }
  const statuses = { successful: 'SUCCESSFUL', failed: 'FAILED', pending: 'PENDING', 'pay-offline': 'PENDING' };
  if (!statuses[data.status]) throw new Error('Lenco returned an unsupported collection status.');
  return { status: statuses[data.status], providerReference: data.lencoReference };
}

export async function POST(request, { params }) {
  let auth = null;
  try { auth = hasAuthCredential(request) ? await currentUser(request, { write: true }) : null; }
  catch (error) { return authError(error, request); }
  let body;
  try { body = await request.json(); }
  catch { return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 }); }
  const providerId = body?.provider_id;
  const idempotencyKey = body?.idempotency_key;
  if (typeof providerId !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(providerId) || !validUuid(idempotencyKey)) {
    return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
  }
  const { registrationId } = await params;
  const sql = db();
  try {
    const prepared = await sql.begin(async (tx) => {
      const [registration] = await tx`select * from subscription_registrations where id = ${registrationId} for update`;
      if (!registration) return { error: { status: 404, detail: 'Subscription registration not found.' } };
      await authorizeRegistration(tx, registration, auth?.user, request.headers.get('x-kite-registration-key'));
      if (['CANCELLED', 'FAILED', 'EXPIRED'].includes(registration.status)) {
        return { error: { status: 409, detail: 'This subscription registration is no longer available for payment.' } };
      }
      const [duplicate] = await tx`select transaction_id from payment_attempts where idempotency_key = ${idempotencyKey} limit 1`;
      if (duplicate) {
        const [payment] = await tx`select registration_id from payment_transactions where id = ${duplicate.transaction_id}`;
        if (payment?.registration_id !== registration.id) return { error: { status: 409, detail: 'This payment request was already used.' } };
        return { registration, noStart: true };
      }
      const [configuration] = await tx`select enabled from payment_provider_configurations where provider_id = ${providerId} limit 1`;
      if (!configuration?.enabled || !['lenco_airtel', 'lenco_mtn', 'lenco_zamtel'].includes(providerId) || !lencoEnabled()) {
        return { registration, unavailable: true };
      }
      if (!registration.user_id) return { error: { status: 409,
        detail: 'Sign in and link this registration before starting payment so Premium can be associated with your account.' } };
      const activeGoogle = await tx`select id from subscriptions where user_id = ${registration.user_id}
        and product_id not like 'pawapay_%' and product_id not like 'mobile_money_%'
        and state in ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED')
        and expires_at > now() limit 1`;
      if (activeGoogle.length) return { error: { status: 409,
        detail: 'An active Google Play subscription already exists. Manage it through Google Play.' } };
      if (registration.status === 'ACTIVE') return { error: { status: 409, detail: 'This subscription registration is already active.' } };
      let payment = await latestPaymentTransaction(tx, registration.id);
      if (!payment) return { error: { status: 409, detail: 'The registration has no payment record.' } };
      if (['PENDING', 'PROCESSING', 'SUCCESSFUL'].includes(payment.status)) {
        return { error: { status: 409, detail: 'A payment is already in progress or has been verified.' } };
      }
      if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(payment.status)) {
        const id = randomUUID();
        const reference = `KITE-SUB-${randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase()}`;
        [payment] = await tx`insert into payment_transactions (id, registration_id, reference, amount, currency,
          status, created_at, updated_at) values (${id}, ${registration.id}, ${reference}, ${payment.amount},
          ${payment.currency}, 'NOT_INITIATED', now(), now()) returning *`;
        await tx`insert into payment_status_history (transaction_id, previous_status, status, source, created_at)
          values (${payment.id}, null, 'NOT_INITIATED', 'retry', now())`;
      }
      const attemptCount = await tx`select count(*)::int as count from payment_attempts a
        join payment_transactions t on t.id = a.transaction_id where t.registration_id = ${registration.id}`;
      const [attempt] = await tx`insert into payment_attempts (transaction_id, attempt_number, idempotency_key,
        provider_id, status, failure_code, started_at) values (${payment.id}, ${Number(attemptCount[0]?.count || 0) + 1},
        ${idempotencyKey}, ${providerId}, 'PROCESSING', null, now()) returning *`;
      await tx`update payment_transactions set provider_id = ${providerId}, expires_at = now() + interval '30 minutes'
        where id = ${payment.id}`;
      await setPaymentStatus(tx, payment, 'PROCESSING', 'initiation');
      return { registration, payment, attempt, phoneCiphertext: registration.phone_ciphertext };
    });
    if (prepared.error) return authJson(request, { detail: prepared.error.detail }, { status: prepared.error.status });
    if (prepared.unavailable || prepared.noStart) {
      const payload = await registrationPayload(sql, prepared.registration);
      if (prepared.unavailable) payload.message = 'Registration is saved. Payment has not started because this payment provider is not available for checkout.';
      const response = Response.json(payload, { headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }
    const operator = providerId.slice('lenco_'.length);
    let result;
    let failureCode = null;
    try {
      const phone = decryptSubscriptionPhone(prepared.phoneCiphertext);
      const data = await lencoRequest('POST', '/collections/mobile-money', {
        amount: Number(prepared.payment.amount), reference: prepared.payment.reference,
        phone: `0${phone.slice(4)}`, operator, country: 'zm', bearer: 'merchant',
      });
      result = validateLencoData(data, prepared.payment, operator);
      if (result.status === 'FAILED') failureCode = 'LENCO_COLLECTION_FAILED';
    } catch {
      result = { status: 'PENDING', providerReference: null };
      failureCode = 'PROVIDER_RESPONSE_UNKNOWN';
    }
    await sql.begin(async (tx) => {
      const [payment] = await tx`select * from payment_transactions where id = ${prepared.payment.id} for update`;
      if (!payment) return;
      const [attempt] = await tx`select * from payment_attempts where id = ${prepared.attempt.id} for update`;
      if (result.providerReference) await tx`update payment_transactions set provider_reference = ${result.providerReference} where id = ${payment.id}`;
      if (result.status === 'SUCCESSFUL') {
        await setPaymentStatus(tx, payment, 'PROCESSING', 'initiation');
        await tx`update payment_attempts set completed_at = now(), status = 'PROCESSING', failure_code = ${failureCode} where id = ${attempt.id}`;
      } else {
        await setPaymentStatus(tx, payment, result.status, 'initiation', failureCode || (result.status === 'FAILED' ? 'LENCO_COLLECTION_FAILED' : null));
        await tx`update payment_attempts set completed_at = now(), status = ${result.status}, failure_code = ${failureCode} where id = ${attempt.id}`;
      }
    });
    const payload = await registrationPayload(sql, prepared.registration);
    if (failureCode) payload.message = 'Payment submission is unconfirmed. Check its status before trying again.';
    const response = Response.json(payload, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
