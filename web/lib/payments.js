import { createCipheriv, createDecipheriv, createHash, createHmac, createSign, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { premiumEntitled } from './auth.js';

const PAYMENT_STATES = new Set(['NOT_INITIATED', 'PENDING', 'PROCESSING', 'SUCCESSFUL', 'FAILED', 'CANCELLED', 'EXPIRED']);
const TRANSITIONS = {
  NOT_INITIATED: new Set(['PENDING', 'PROCESSING', 'FAILED', 'CANCELLED', 'EXPIRED']),
  PENDING: new Set(['PROCESSING', 'SUCCESSFUL', 'FAILED', 'CANCELLED', 'EXPIRED']),
  PROCESSING: new Set(['PENDING', 'SUCCESSFUL', 'FAILED', 'CANCELLED', 'EXPIRED']),
  FAILED: new Set(['SUCCESSFUL']), CANCELLED: new Set(['SUCCESSFUL']), EXPIRED: new Set(['SUCCESSFUL']),
  SUCCESSFUL: new Set(),
};

export function appSecret() {
  const secret = process.env.KITE_SECRET_KEY || process.env.KITE_TOKEN_SECRET || '';
  if (secret.length < 32) throw Object.assign(new Error('KITE_SECRET_KEY must contain at least 32 characters.'), { status: 503 });
  return Buffer.from(secret);
}

export function digest(value) { return createHash('sha256').update(value).digest('hex'); }
export function keyedDigest(value) { return createHmac('sha256', appSecret()).update(value).digest('hex'); }

export function normalizeZambianPhone(value) {
  if (typeof value !== 'string') throw new TypeError('phone');
  const text = value.trim();
  if (!text || !/^\+?[0-9\s().-]+$/.test(text) || (text.match(/\+/g) || []).length > 1 || (text.includes('+') && !text.startsWith('+'))) {
    throw new TypeError('phone');
  }
  let digits = text.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  const national = digits.startsWith('260') ? digits.slice(3) : digits.startsWith('0') ? digits.slice(1) : digits;
  if (national.length !== 9 || !['7', '9'].includes(national[0])) throw new TypeError('phone');
  return `+260${national}`;
}

function crypt(value, context, decrypt = false) {
  const key = createHash('sha256').update(Buffer.concat([appSecret(), Buffer.from(context)])).digest();
  if (!decrypt) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(context));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    return Buffer.concat([nonce, encrypted]).toString('base64url');
  }
  const raw = Buffer.from(value, 'base64url');
  const nonce = raw.subarray(0, 12);
  const encrypted = raw.subarray(12, -16);
  const tag = raw.subarray(-16);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export const encryptSubscriptionPhone = (value) => crypt(value, 'kite-subscription-phone-v1');
export const decryptSubscriptionPhone = (value) => crypt(value, 'kite-subscription-phone-v1', true);
export const encryptPurchaseToken = (value) => crypt(value, 'kite-google-play-token');
export const decryptPurchaseToken = (value) => crypt(value, 'kite-google-play-token', true);

export async function setPaymentStatus(tx, payment, status, source, failureCode = null) {
  if (!PAYMENT_STATES.has(status)) throw new Error('Unknown payment status.');
  const previous = payment.status;
  if (previous !== status && !TRANSITIONS[previous]?.has(status)) {
    throw Object.assign(new Error('This payment status transition is not allowed.'), { status: 409 });
  }
  if (previous !== status) {
    await tx`insert into payment_status_history (transaction_id, previous_status, status, source, created_at)
      values (${payment.id}, ${previous}, ${status}, ${source}, now())`;
  }
  const [updated] = await tx`update payment_transactions set status = ${status}, failure_code = ${failureCode}, updated_at = now()
    where id = ${payment.id} returning *`;
  Object.assign(payment, updated);
  return payment;
}

export async function latestPaymentTransaction(tx, registrationId) {
  const [payment] = await tx`select * from payment_transactions where registration_id = ${registrationId}
    order by created_at desc limit 1`;
  return payment || null;
}

export async function paymentTransactionPayload(tx, payment) {
  const [row] = await tx`select count(*)::int as count from payment_attempts where transaction_id = ${payment.id}`;
  return {
    id: payment.id, reference: payment.reference, provider_id: payment.provider_id,
    provider_reference: payment.provider_reference, amount: payment.amount, currency: payment.currency,
    status: payment.status, failure_code: payment.failure_code, attempt_count: Number(row?.count || 0),
    expires_at: payment.expires_at ? new Date(payment.expires_at).toISOString() : null,
    verified_at: payment.verified_at ? new Date(payment.verified_at).toISOString() : null,
  };
}

export async function registrationPayload(tx, registration) {
  const [plan] = await tx`select id, name, display_price, amount, currency, period, summary, features_json
    from subscription_plans where id = ${registration.plan_id} limit 1`;
  const payment = await latestPaymentTransaction(tx, registration.id);
  const paymentPayload = payment ? await paymentTransactionPayload(tx, payment) : null;
  let subscription = null;
  if (payment?.subscription_id) {
    [subscription] = await tx`select id, expires_at from subscriptions where id = ${payment.subscription_id} limit 1`;
  }
  const expiresAt = subscription?.expires_at ? new Date(subscription.expires_at) : null;
  let status = registration.status;
  if (status === 'ACTIVE' && expiresAt && expiresAt <= new Date()) {
    status = 'EXPIRED';
    await tx`update subscription_registrations set status = 'EXPIRED', updated_at = now() where id = ${registration.id}`;
  }
  let message = 'Registration saved. Premium starts only after payment is verified.';
  if (status === 'ACTIVE') message = 'Verified payment received. Your prepaid Kite Premium access is active.';
  else if (paymentPayload?.status === 'NOT_INITIATED') message = 'Registration saved. Payment has not started, and Premium is not active.';
  else if (['lenco_airtel', 'lenco_mtn', 'lenco_zamtel'].includes(paymentPayload?.provider_id)
      && ['PENDING', 'PROCESSING'].includes(paymentPayload?.status)) {
    message = 'Lenco payment request sent. Approve it on your selected mobile-money phone; Kite will activate Premium only after server-side verification.';
  } else if (paymentPayload?.status === 'FAILED') message = 'Registration saved, but the latest payment attempt failed. Premium is not active.';
  else if (paymentPayload?.status === 'SUCCESSFUL') message = 'Payment was verified. Subscription activation is pending account association.';
  let premiumActive = false;
  if (registration.user_id && status === 'ACTIVE') premiumActive = await premiumEntitled(registration.user_id);
  let features = [];
  try { features = JSON.parse(plan?.features_json || '[]'); } catch { features = []; }
  return {
    registration_id: registration.id,
    plan: plan ? { id: plan.id, name: plan.name, price: plan.display_price, amount: plan.amount,
      currency: plan.currency, period: plan.period, summary: plan.summary, features } : null,
    phone_number: `••••${registration.phone_last4}`,
    subscription_status: status,
    subscription_expires_at: expiresAt?.toISOString() || null,
    renewal: 'manual', premium_active: premiumActive, payment: paymentPayload, message,
    created_at: new Date(registration.created_at).toISOString(),
  };
}

export async function authorizeRegistration(tx, registration, user, accessKey) {
  if (user && Number(registration.user_id) === Number(user.id)) return true;
  const actual = Buffer.from(digest(accessKey || ''));
  const expected = Buffer.from(String(registration.access_key_hash || ''));
  if (!accessKey || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw Object.assign(new Error('Subscription registration not found.'), { status: 404 });
  }
  return true;
}

export function registrationHash(userId, planId, phoneNumber) {
  return keyedDigest(`${userId ?? 'guest'}|${planId}|${phoneNumber}`);
}
export function phoneLookupHash(phoneNumber) {
  return keyedDigest(`kite-phone-lookup-v1|${phoneNumber}`);
}

export function pawapayEnabled() {
  return process.env.KITE_PAWAPAY_ENABLED?.toLowerCase() === 'true'
    && Boolean(process.env.KITE_PAWAPAY_API_TOKEN)
    && ['sandbox', 'production'].includes(process.env.KITE_PAWAPAY_ENV || 'sandbox');
}

export async function pawapayRequest(method, path, data) {
  if (!pawapayEnabled()) throw Object.assign(new Error('Mobile-money checkout is not configured.'), { status: 503 });
  const origin = process.env.KITE_PAWAPAY_ENV === 'production'
    ? 'https://api.pawapay.io' : 'https://api.sandbox.pawapay.io';
  try {
    const response = await fetch(`${origin}${path}`, {
      method, headers: { Authorization: `Bearer ${process.env.KITE_PAWAPAY_API_TOKEN}`,
        ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}), cache: 'no-store', signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('provider status');
    const body = await response.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('provider body');
    return body;
  } catch {
    throw Object.assign(new Error('Mobile-money status could not be confirmed. Please check again.'), { status: 503 });
  }
}

export async function pawapayAmount(planId) {
  const key = planId === 'premium_monthly' ? 'KITE_PAWAPAY_MONTHLY_AMOUNT' : 'KITE_PAWAPAY_ANNUAL_AMOUNT';
  const amount = process.env[key] || (planId === 'premium_monthly' ? '19.99' : '99.99');
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    throw Object.assign(new Error('Mobile-money pricing must be positive and use at most two decimal places.'), { status: 503 });
  }
  return Number(amount).toFixed(2);
}

export async function pawapayProviderConfig(provider, amount) {
  const configuration = await pawapayRequest('GET', '/v2/active-conf?country=ZMB&operationType=DEPOSIT');
  const country = configuration.countries?.find((row) => row?.country === 'ZMB');
  const gateway = country?.providers?.find((row) => row?.provider === provider);
  const currency = gateway?.currencies?.find((row) => row?.currency === 'ZMW');
  const operation = currency?.operationTypes?.DEPOSIT;
  if (operation?.status !== 'OPERATIONAL') {
    throw Object.assign(new Error('This mobile-money provider is not available for checkout right now.'), { status: 503 });
  }
  const value = Number(amount);
  const minimum = operation.minAmount == null ? null : Number(operation.minAmount);
  const maximum = operation.maxAmount == null ? null : Number(operation.maxAmount);
  if (operation.decimalsInAmount === 'NONE' && !Number.isInteger(value)) {
    throw Object.assign(new Error('This mobile-money provider does not accept decimal amounts.'), { status: 503 });
  }
  if (minimum != null && value < minimum || maximum != null && value > maximum) {
    throw Object.assign(new Error("This plan price is outside the provider's current transaction limits."), { status: 503 });
  }
  return operation;
}

export function lencoEnabled() {
  const token = process.env.KITE_LENCO_API_TOKEN || '';
  return process.env.KITE_LENCO_COLLECTION_ENABLED === 'true'
    && process.env.KITE_LENCO_ZMW_COLLECTION_CONFIRMED === 'true'
    && process.env.KITE_LENCO_BASE_URL === 'https://api.lenco.co/access/v2'
    && token.length > 0 && token.trim() === token && !/\s/.test(token);
}

export async function lencoRequest(method, path, data) {
  if (!lencoEnabled()) throw Object.assign(new Error('Lenco mobile-money collection is not enabled.'), { status: 503 });
  try {
    const response = await fetch(`${process.env.KITE_LENCO_BASE_URL}${path}`, {
      method, headers: { Authorization: `Bearer ${process.env.KITE_LENCO_API_TOKEN}`, Accept: 'application/json',
        ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}), cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json();
    if (!response.ok || result?.status !== true || !result.data || typeof result.data !== 'object') throw new Error('provider response');
    return result.data;
  } catch {
    throw Object.assign(new Error('Mobile-money status could not be confirmed. Please check again.'), { status: 503 });
  }
}

export function verifyLencoWebhookSignature(body, signature) {
  const token = process.env.KITE_LENCO_API_TOKEN || '';
  if (!token || typeof signature !== 'string') return false;
  const key = createHash('sha256').update(token).digest('hex');
  const expected = createHmac('sha512', key).update(body).digest('hex');
  const actualBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export async function verifyLencoPayment(reference, expectedProviderReference = null) {
  const data = await lencoRequest('GET', `/collections/status/${encodeURIComponent(reference)}`);
  const amount = data?.amount;
  if (!['string', 'number'].includes(typeof amount) || data?.currency !== 'ZMW') {
    return { status: 'PENDING', failureCode: 'PROVIDER_VERIFICATION_MISMATCH' };
  }
  const numericAmount = Number(amount);
  const details = data.mobileMoneyDetails;
  const referenceParts = String(reference).match(/^KITE-SUB-([A-F0-9]{20})$/);
  if (!referenceParts || data.reference !== reference || !Number.isFinite(numericAmount)
      || typeof data.lencoReference !== 'string' || !data.lencoReference.trim()
      || expectedProviderReference && data.lencoReference !== expectedProviderReference
      || data.type !== 'mobile-money' || !details || details.country !== 'zm') {
    return { status: 'PENDING', failureCode: 'PROVIDER_VERIFICATION_MISMATCH' };
  }
  const operator = details.operator;
  if (!['airtel', 'mtn', 'zamtel'].includes(operator)) return { status: 'PENDING', failureCode: 'PROVIDER_VERIFICATION_MISMATCH' };
  const status = { successful: 'SUCCESSFUL', failed: 'FAILED', pending: 'PENDING', 'pay-offline': 'PENDING' }[data.status];
  if (!status) return { status: 'PENDING', failureCode: 'PROVIDER_VERIFICATION_MISMATCH' };
  return { verified: true, status, transactionReference: reference, providerReference: data.lencoReference,
    amount: String(amount), currency: 'ZMW', failureCode: status === 'FAILED' ? 'LENCO_COLLECTION_FAILED' : null,
    operator, data };
}

function amountsMatch(left, right) {
  if (typeof left === 'boolean' || typeof right === 'boolean') return false;
  const a = Number(left); const b = Number(right);
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

export async function activateVerifiedPayment(tx, payment) {
  const [registration] = await tx`select * from subscription_registrations where id = ${payment.registration_id} for update`;
  if (!registration || registration.user_id == null) return;
  if (payment.subscription_id) {
    await tx`update subscription_registrations set status = 'ACTIVE', updated_at = now() where id = ${registration.id}`;
    return;
  }
  const [plan] = await tx`select period, premium from subscription_plans where id = ${registration.plan_id}`;
  if (!plan?.premium) return;
  const tokenHash = digest(`mobile-money:${payment.id}`);
  let [subscription] = await tx`select * from subscriptions where token_hash = ${tokenHash} limit 1`;
  if (!subscription) {
    const active = await tx`select expires_at from subscriptions where user_id = ${registration.user_id}
      and (product_id like 'pawapay_%' or product_id like 'mobile_money_%')
      and state in ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_CANCELED') and expires_at > now()`;
    const start = active.reduce((latest, row) => new Date(row.expires_at) > latest ? new Date(row.expires_at) : latest, new Date());
    const expires = new Date(start);
    expires.setUTCDate(expires.getUTCDate() + (plan.period === 'month' ? 30 : 365));
    [subscription] = await tx`insert into subscriptions (user_id, product_id, token_hash, token_ciphertext,
      state, expires_at, auto_renew, updated_at)
      values (${registration.user_id}, ${'mobile_money_' + registration.plan_id}, ${tokenHash},
        ${encryptPurchaseToken(payment.id)}, 'SUBSCRIPTION_STATE_ACTIVE', ${expires.toISOString()}, false, now())
      returning *`;
  }
  await tx`update payment_transactions set subscription_id = ${subscription.id} where id = ${payment.id}`;
  await tx`update subscription_registrations set status = 'ACTIVE', updated_at = now() where id = ${registration.id}`;
  const dateText = new Date(subscription.expires_at).toISOString().slice(0, 10);
  const period = plan.period === 'month' ? 'monthly' : 'annual';
  await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
    values (${registration.user_id}, 'Payment confirmed — Kite Premium active',
      ${`${payment.currency} ${payment.amount} received. Your prepaid ${period} access is active through ${dateText}.`},
      'payments', false, ${'mobile-money-verified:' + payment.id}, 'preferences', now())
    on conflict (user_id, event_key) do nothing`;
}

export async function reconcilePaymentResult(tx, paymentId, result, source) {
  const [payment] = await tx`select * from payment_transactions where id = ${paymentId} for update`;
  if (!payment) return false;
  const verified = Boolean(result?.verified)
    && result.transactionReference === payment.reference
    && amountsMatch(result.amount, payment.amount)
    && result.currency === payment.currency
    && PAYMENT_STATES.has(result.status);
  if (!verified) {
    await tx`update payment_transactions set failure_code = ${result?.failureCode || 'VERIFICATION_MISMATCH'}, updated_at = now()
      where id = ${payment.id}`;
    return false;
  }
  if (result.providerReference) await tx`update payment_transactions set provider_reference = ${result.providerReference} where id = ${payment.id}`;
  if (result.status === 'SUCCESSFUL') {
    await setPaymentStatus(tx, payment, 'SUCCESSFUL', source);
    await tx`update payment_transactions set verified_at = now() where id = ${payment.id}`;
    await activateVerifiedPayment(tx, payment);
  } else {
    await setPaymentStatus(tx, payment, result.status, source, result.failureCode || null);
  }
  const [attempt] = await tx`select id from payment_attempts where transaction_id = ${payment.id}
    order by attempt_number desc limit 1`;
  if (attempt) await tx`update payment_attempts set completed_at = now(), status = ${result.status},
    failure_code = ${result.failureCode || null} where id = ${attempt.id}`;
  return true;
}

export function mobileMoneyPaymentResult(payment) {
  return { payment_id: payment.id, plan_id: payment.plan_id, status: payment.status,
    failure_code: payment.failure_code, currency: 'ZMW', amount: payment.amount };
}

export async function linkLegacyPawapayPayment(sql, registration, mobilePayment, idempotencyKey) {
  await sql.begin(async (tx) => {
    let transaction = await latestPaymentTransaction(tx, registration.id);
    if (!transaction) throw Object.assign(new Error('This registration has no payment record.'), { status: 409 });
    if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(transaction.status)) {
      const id = randomBytes(16).toString('hex');
      const reference = `KITE-SUB-${randomBytes(10).toString('hex').toUpperCase()}`;
      [transaction] = await tx`insert into payment_transactions (id, registration_id, reference, amount, currency,
        status, created_at, updated_at) values (${id}, ${registration.id}, ${reference}, ${mobilePayment.amount},
        'ZMW', 'NOT_INITIATED', now(), now()) returning *`;
      await tx`insert into payment_status_history (transaction_id, previous_status, status, source, created_at)
        values (${transaction.id}, null, 'NOT_INITIATED', 'pawapay-retry', now())`;
    }
    if (['PENDING', 'PROCESSING', 'SUCCESSFUL'].includes(transaction.status)
        && transaction.provider_reference !== mobilePayment.id) {
      throw Object.assign(new Error('Another payment is already in progress for this registration.'), { status: 409 });
    }
    const [oldAttempt] = await tx`select transaction_id from payment_attempts where idempotency_key = ${idempotencyKey} limit 1`;
    if (oldAttempt) {
      if (oldAttempt.transaction_id !== transaction.id) throw Object.assign(new Error('This payment request was already used.'), { status: 409 });
      return;
    }
    const count = await tx`select count(*)::int as count from payment_attempts a join payment_transactions t
      on t.id = a.transaction_id where t.registration_id = ${registration.id}`;
    await tx`update payment_transactions set provider_id = 'pawapay', provider_reference = ${mobilePayment.id},
      amount = ${mobilePayment.amount}, currency = 'ZMW', expires_at = now() + interval '30 minutes'
      where id = ${transaction.id}`;
    await setPaymentStatus(tx, transaction, 'PROCESSING', 'pawapay-initiation');
    await tx`insert into payment_attempts (transaction_id, attempt_number, idempotency_key, provider_id, status, started_at)
      values (${transaction.id}, ${Number(count[0]?.count || 0) + 1}, ${idempotencyKey}, 'pawapay', 'PROCESSING', now())`;
  });
  await syncLegacyPawapayPayment(sql, mobilePayment);
}

export async function syncLegacyPawapayPayment(sql, mobilePayment) {
  await sql.begin(async (tx) => {
    const [payment] = await tx`select * from payment_transactions where provider_id = 'pawapay'
      and provider_reference = ${mobilePayment.id} for update`;
    if (!payment) return;
    const [attempt] = await tx`select * from payment_attempts where transaction_id = ${payment.id}
      order by attempt_number desc limit 1 for update`;
    const [registration] = await tx`select * from subscription_registrations where id = ${payment.registration_id} for update`;
    if (attempt) {
      const status = mobilePayment.status === 'COMPLETED' ? 'SUCCESSFUL'
        : mobilePayment.status === 'FAILED' ? 'FAILED' : 'PROCESSING';
      await tx`update payment_attempts set completed_at = now(), status = ${status}, failure_code = ${mobilePayment.failure_code}
        where id = ${attempt.id}`;
    }
    if (mobilePayment.status === 'COMPLETED') {
      await setPaymentStatus(tx, payment, 'SUCCESSFUL', 'pawapay-verification');
      await tx`update payment_transactions set verified_at = now() where id = ${payment.id}`;
      const [subscription] = await tx`select id from subscriptions where token_hash = ${digest('pawapay:' + mobilePayment.id)} limit 1`;
      if (subscription) {
        await tx`update payment_transactions set subscription_id = ${subscription.id} where id = ${payment.id}`;
        if (registration) await tx`update subscription_registrations set status = 'ACTIVE', updated_at = now() where id = ${registration.id}`;
      }
    } else if (mobilePayment.status === 'FAILED') {
      await setPaymentStatus(tx, payment, 'FAILED', 'pawapay-verification', mobilePayment.failure_code);
    } else if (mobilePayment.status === 'REVIEW_REQUIRED') {
      await tx`update payment_transactions set failure_code = ${mobilePayment.failure_code}, updated_at = now() where id = ${payment.id}`;
    } else {
      await setPaymentStatus(tx, payment, 'PENDING', 'pawapay-response');
    }
  });
}

export async function settlePawapayPayment(sql, payment, details) {
  const payer = details?.payer?.accountDetails || {};
  const verified = details?.depositId === payment.id && details?.country === 'ZMB'
    && details?.currency === 'ZMW' && details?.status === 'COMPLETED'
    && amountsMatch(details?.amount, payment.amount) && payer.provider === payment.provider;
  if (!verified) {
    const [updated] = await sql`update mobile_money_payments set status = 'REVIEW_REQUIRED',
      failure_code = 'PAYMENT_DETAILS_MISMATCH', updated_at = now() where id = ${payment.id} returning *`;
    await syncLegacyPawapayPayment(sql, updated);
    return updated;
  }
  const updated = await sql.begin(async (tx) => {
    const [locked] = await tx`select * from mobile_money_payments where id = ${payment.id} for update`;
    const tokenHash = digest('pawapay:' + locked.id);
    let [subscription] = await tx`select * from subscriptions where token_hash = ${tokenHash} limit 1`;
    if (!subscription) {
      const active = await tx`select expires_at from subscriptions where user_id = ${locked.user_id}
        and product_id like 'pawapay_%' and state in ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_CANCELED')
        and expires_at > now()`;
      const start = active.reduce((latest, row) => new Date(row.expires_at) > latest ? new Date(row.expires_at) : latest, new Date());
      const expires = new Date(start);
      expires.setUTCDate(expires.getUTCDate() + (locked.plan_id === 'premium_monthly' ? 30 : 365));
      [subscription] = await tx`insert into subscriptions (user_id, product_id, token_hash, token_ciphertext,
        state, expires_at, auto_renew, updated_at)
        values (${locked.user_id}, ${'pawapay_' + locked.plan_id}, ${tokenHash}, ${encryptPurchaseToken(locked.id)},
          'SUBSCRIPTION_STATE_ACTIVE', ${expires.toISOString()}, false, now()) returning *`;
      const period = locked.plan_id === 'premium_monthly' ? 'monthly' : 'annual';
      await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
        values (${locked.user_id}, 'Payment confirmed — Kite Premium active',
          ${`ZMW ${locked.amount} received. Your ${period} prepaid access is active through ${expires.toISOString().slice(0, 10)}.`},
          'payments', false, ${'mobile-money-subscription:' + locked.id}, 'preferences', now())
        on conflict (user_id, event_key) do nothing`;
    }
    const [saved] = await tx`update mobile_money_payments set status = 'COMPLETED', failure_code = null,
      updated_at = now() where id = ${locked.id} returning *`;
    return saved;
  });
  await syncLegacyPawapayPayment(sql, updated);
  return updated;
}

export async function refreshPawapayPayment(sql, payment) {
  const result = await pawapayRequest('GET', `/v2/deposits/${encodeURIComponent(payment.id)}`);
  if (result.status !== 'FOUND' || !result.data || typeof result.data !== 'object') return payment;
  if (result.data.status === 'COMPLETED') return settlePawapayPayment(sql, payment, result.data);
  if (result.data.status === 'FAILED') {
    const reason = result.data.failureReason;
    const [updated] = await sql`update mobile_money_payments set status = 'FAILED',
      failure_code = ${typeof reason?.failureCode === 'string' ? reason.failureCode : null}, updated_at = now()
      where id = ${payment.id} returning *`;
    await syncLegacyPawapayPayment(sql, updated);
    return updated;
  }
  return payment;
}

async function googleServiceAccount() {
  let raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!raw && process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    try { raw = await readFile(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'); }
    catch { throw Object.assign(new Error('Google Play purchase verification is not configured.'), { status: 503 }); }
  }
  if (!raw) throw Object.assign(new Error('Google Play purchase verification is not configured.'), { status: 503 });
  try {
    const value = JSON.parse(raw);
    if (!value.client_email || !value.private_key) throw new Error('missing credential fields');
    return value;
  } catch {
    throw Object.assign(new Error('Google Play purchase verification is not configured.'), { status: 503 });
  }
}

async function googlePublisherToken(credentials) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: credentials.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher', aud: credentials.token_uri || 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600 })}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const assertion = `${unsigned}.${signer.sign(credentials.private_key).toString('base64url')}`;
  let response;
  try {
    response = await fetch(credentials.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      cache: 'no-store', signal: AbortSignal.timeout(15_000),
    });
  } catch { throw Object.assign(new Error('Google Play could not verify the purchase right now.'), { status: 502 }); }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw Object.assign(new Error('Google Play could not verify the purchase right now.'), { status: 502 });
  }
  return payload.access_token;
}

export async function fetchGooglePurchase(productId, purchaseToken) {
  const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME;
  if (!packageName) throw Object.assign(new Error('Google Play purchase verification is not configured.'), { status: 503 });
  const allowed = new Set([
    process.env.KITE_PLAY_MONTHLY_PRODUCT_ID || 'kite_premium_monthly',
    process.env.KITE_PLAY_ANNUAL_PRODUCT_ID || 'kite_premium_annual',
  ]);
  if (!allowed.has(productId)) throw Object.assign(new Error('This Google Play product is not configured for Kite.'), { status: 400 });
  const credentials = await googleServiceAccount();
  const token = await googlePublisherToken(credentials);
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
  let response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  } catch { throw Object.assign(new Error('Google Play could not verify the purchase right now.'), { status: 502 }); }
  if (response.status !== 200) throw Object.assign(new Error('Google Play did not verify this purchase.'), { status: 400 });
  const result = await response.json().catch(() => null);
  const item = result?.lineItems?.find((line) => line?.productId === productId);
  if (!item) throw Object.assign(new Error('Purchase product does not match the selected Kite plan.'), { status: 400 });
  const expiry = item.expiryTime ? new Date(item.expiryTime) : null;
  return { state: result.subscriptionState || 'SUBSCRIPTION_STATE_UNSPECIFIED',
    expiresAt: expiry && Number.isFinite(expiry.getTime()) ? expiry : null,
    autoRenew: Boolean(item.autoRenewingPlan?.autoRenewEnabled) };
}
