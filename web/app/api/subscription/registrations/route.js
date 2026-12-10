import { createHash, randomUUID } from 'node:crypto';
import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';
import { hasAuthCredential } from '../../../../lib/request-auth.js';
import { appSecret, encryptSubscriptionPhone, normalizeZambianPhone, phoneLookupHash, registrationHash, registrationPayload } from '../../../../lib/payments.js';
import { enforceRateLimit } from '../../../../lib/rate-limit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export async function POST(request) {
  let auth = null;
  try { auth = hasAuthCredential(request) ? await currentUser(request, { write: true }) : null; }
  catch (error) { return authError(error, request); }
  try {
    await enforceRateLimit(request, 'subscription-registration', '', 10, 3600);
    const body = await request.json();
    const planId = body?.plan_id;
    const key = body?.idempotency_key;
    const phoneValue = body?.phone_number;
    const accessKey = body?.access_key;
    if (!['premium_monthly', 'premium_annual'].includes(planId) || typeof phoneValue !== 'string'
        || phoneValue.length < 7 || phoneValue.length > 40 || !validUuid(key)
        || typeof accessKey !== 'string' || accessKey.length < 43 || accessKey.length > 128
        || !/^[A-Za-z0-9_-]+$/.test(accessKey)) {
      return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    let phone;
    try { phone = normalizeZambianPhone(phoneValue); }
    catch { return authJson(request, { detail: 'Enter a valid Zambian mobile-money number.' }, { status: 422 }); }
    appSecret();
    const sql = db();
    const [plan] = await sql`select id from subscription_plans where id = ${planId} and active = true and premium = true limit 1`;
    if (!plan) return authJson(request, { detail: 'Choose an available Premium plan.' }, { status: 422 });
    const requestHash = registrationHash(auth?.user.id ?? null, planId, phone);
    const accessHash = createHash('sha256').update(accessKey).digest('hex');
    const existingRows = await sql`select * from subscription_registrations where idempotency_key = ${key} limit 1`;
    if (existingRows.length) {
      const existing = existingRows[0];
      if (existing.request_hash !== requestHash || existing.access_key_hash !== accessHash) {
        return authJson(request, { detail: 'This registration request was already used for different details.' }, { status: 409 });
      }
      if ((existing.user_id == null ? null : Number(existing.user_id)) !== (auth?.user.id ?? null)) {
        return authJson(request, { detail: 'This registration belongs to a different account.' }, { status: 409 });
      }
      const response = Response.json(await registrationPayload(sql, existing), { status: 200, headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }
    const id = randomUUID();
    const paymentId = randomUUID();
    const reference = `KITE-SUB-${randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase()}`;
    const created = await sql.begin(async (tx) => {
      const [registration] = await tx`insert into subscription_registrations
        (id, user_id, plan_id, idempotency_key, request_hash, access_key_hash, phone_ciphertext,
         phone_hash, phone_last4, status, created_at, updated_at)
        values (${id}, ${auth?.user.id ?? null}, ${planId}, ${key}, ${requestHash}, ${accessHash},
          ${encryptSubscriptionPhone(phone)}, ${phoneLookupHash(phone)}, ${phone.slice(-4)},
          'PENDING_PAYMENT', now(), now()) on conflict (idempotency_key) do nothing returning *`;
      if (!registration) return null;
      const [payment] = await tx`insert into payment_transactions
        (id, registration_id, reference, amount, currency, status, created_at, updated_at)
        select ${paymentId}, ${registration.id}, ${reference}, amount, currency, 'NOT_INITIATED', now(), now()
          from subscription_plans where id = ${planId} returning *`;
      await tx`insert into payment_status_history (transaction_id, previous_status, status, source, created_at)
        values (${payment.id}, null, 'NOT_INITIATED', 'registration', now())`;
      return registration;
    });
    if (!created) {
      const [existing] = await sql`select * from subscription_registrations where idempotency_key = ${key} limit 1`;
      if (!existing || existing.request_hash !== requestHash || existing.access_key_hash !== accessHash
          || (existing.user_id == null ? null : Number(existing.user_id)) !== (auth?.user.id ?? null)) {
        return authJson(request, { detail: 'This registration could not be created safely.' }, { status: 409 });
      }
      const response = Response.json(await registrationPayload(sql, existing), { status: 200,
        headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }
    const response = Response.json(await registrationPayload(sql, created), { status: 201,
      headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
