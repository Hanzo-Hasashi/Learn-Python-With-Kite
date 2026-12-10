import { randomUUID, timingSafeEqual } from 'node:crypto';
import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';
import { pawapayAmount, pawapayEnabled, pawapayProviderConfig, pawapayRequest,
  authorizeRegistration, keyedDigest, linkLegacyPawapayPayment, mobileMoneyPaymentResult,
  decryptSubscriptionPhone, normalizeZambianPhone, syncLegacyPawapayPayment } from '../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PROVIDERS = new Set(['AIRTEL_OAPI_ZMB', 'MTN_MOMO_ZMB', 'ZAMTEL_ZMB']);
const PLAN = /^premium_(monthly|annual)$/;

function sameDigest(left, right) {
  const a = Buffer.from(String(left || '')); const b = Buffer.from(String(right || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request) {
  let auth;
  try { auth = await currentUser(request, { write: true }); }
  catch (error) { return authError(error, request); }
  let body;
  try { body = await request.json(); }
  catch { return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 }); }
  const { user } = auth;
  if (!PLAN.test(body?.plan_id || '') || !PROVIDERS.has(body?.provider)
      || typeof body.idempotency_key !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(body.idempotency_key)
      || body.phone_number != null && (typeof body.phone_number !== 'string' || body.phone_number.length < 7 || body.phone_number.length > 40)
      || body.registration_id != null && (typeof body.registration_id !== 'string' || body.registration_id.length !== 36)
      || body.registration_key != null && (typeof body.registration_key !== 'string' || body.registration_key.length < 43 || body.registration_key.length > 128)) {
    return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
  }
  if (!pawapayEnabled()) return authJson(request, { detail: 'Mobile-money checkout is not configured.' }, { status: 503 });
  const sql = db();
  try {
    const amount = await pawapayAmount(body.plan_id);
    let registration = null;
    let phone;
    if (body.registration_id) {
      [registration] = await sql`select * from subscription_registrations where id = ${body.registration_id} limit 1`;
      if (!registration) return authJson(request, { detail: 'Subscription registration not found.' }, { status: 404 });
      await authorizeRegistration(sql, registration, user, body.registration_key);
      if (registration.user_id != null && Number(registration.user_id) !== Number(user.id)) {
        return authJson(request, { detail: 'This registration belongs to another account.' }, { status: 409 });
      }
      if (registration.plan_id !== body.plan_id) return authJson(request, { detail: 'The selected plan does not match this registration.' }, { status: 409 });
      if (registration.user_id == null) {
        [registration] = await sql`update subscription_registrations set user_id = ${user.id}, updated_at = now()
          where id = ${registration.id} returning *`;
      }
      phone = decryptSubscriptionPhone(registration.phone_ciphertext);
      if (body.phone_number) {
        let supplied;
        try { supplied = normalizeZambianPhone(body.phone_number); }
        catch { return authJson(request, { detail: 'Enter a valid Zambian mobile-money number.' }, { status: 422 }); }
        if (supplied !== phone) return authJson(request, { detail: 'The mobile number does not match this registration.' }, { status: 409 });
      }
    } else {
      if (!body.phone_number) return authJson(request, { detail: 'Enter a Zambian mobile-money number.' }, { status: 422 });
      try { phone = normalizeZambianPhone(body.phone_number); }
      catch { return authJson(request, { detail: 'Enter a valid Zambian mobile-money number.' }, { status: 422 }); }
    }
    const phoneDigits = phone.replace(/^\+/, '');
    const requestHash = keyedDigest(`${body.plan_id}|${body.provider}|${phoneDigits}|${registration?.id || ''}`);
    let [payment] = await sql`select * from mobile_money_payments where user_id = ${user.id}
      and idempotency_key = ${body.idempotency_key} limit 1`;
    if (payment && !sameDigest(payment.request_hash, requestHash)) {
      return authJson(request, { detail: 'This payment request was already used for different details.' }, { status: 409 });
    }
    if (payment && ['COMPLETED', 'FAILED', 'REVIEW_REQUIRED'].includes(payment.status)) {
      if (registration) await linkLegacyPawapayPayment(sql, registration, payment, body.idempotency_key);
      return authJson(request, mobileMoneyPaymentResult(payment), { headers: { 'Cache-Control': 'private, no-store' } });
    }
    if (!payment) {
      const [activeGoogle] = await sql`select id from subscriptions where user_id = ${user.id}
        and product_id not like 'pawapay_%'
        and state in ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED')
        and expires_at > now() limit 1`;
      if (activeGoogle) return authJson(request, { detail: 'A Google Play subscription is already active. Manage it through Google Play.' }, { status: 409 });
      const id = randomUUID();
      const created = await sql.begin(async (tx) => {
        const [row] = await tx`insert into mobile_money_payments
          (id, user_id, idempotency_key, request_hash, plan_id, amount, provider, status, created_at, updated_at)
          values (${id}, ${user.id}, ${body.idempotency_key}, ${requestHash}, ${body.plan_id}, ${amount},
            ${body.provider}, 'INITIATING', now(), now()) on conflict (user_id, idempotency_key) do nothing returning *`;
        return row || null;
      });
      payment = created || (await sql`select * from mobile_money_payments where user_id = ${user.id}
        and idempotency_key = ${body.idempotency_key} limit 1`)[0];
      if (!payment || !sameDigest(payment.request_hash, requestHash)) {
        return authJson(request, { detail: 'This payment request could not be created safely.' }, { status: 409 });
      }
      if (registration) await linkLegacyPawapayPayment(sql, registration, payment, body.idempotency_key);
    }
    await pawapayProviderConfig(payment.provider, payment.amount);
    let providerResponse;
    try {
      providerResponse = await pawapayRequest('POST', '/v2/deposits', {
        depositId: payment.id, amount: payment.amount, currency: 'ZMW',
        payer: { type: 'MMO', accountDetails: { phoneNumber: phoneDigits, provider: payment.provider } },
      });
    } catch {
      [payment] = await sql`update mobile_money_payments set status = 'PENDING', updated_at = now()
        where id = ${payment.id} returning *`;
      if (registration) await syncLegacyPawapayPayment(sql, payment);
      const payload = { ...mobileMoneyPaymentResult(payment),
        message: 'Payment submission is unconfirmed. Check its status before trying again.' };
      const response = Response.json(payload, { headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }
    let status = 'PENDING';
    let failureCode = null;
    if (providerResponse.depositId != null && providerResponse.depositId !== payment.id) {
      status = 'REVIEW_REQUIRED'; failureCode = 'PAYMENT_REFERENCE_MISMATCH';
    } else if (providerResponse.status === 'REJECTED') {
      status = 'FAILED'; failureCode = providerResponse.failureReason?.failureCode || null;
    }
    [payment] = await sql`update mobile_money_payments set status = ${status}, failure_code = ${failureCode}, updated_at = now()
      where id = ${payment.id} returning *`;
    if (registration) await syncLegacyPawapayPayment(sql, payment);
    const response = Response.json(mobileMoneyPaymentResult(payment), { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
