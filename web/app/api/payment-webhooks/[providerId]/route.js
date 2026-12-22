import { db } from '../../../../lib/db.js';
import { lencoEnabled, reconcilePaymentResult, verifyLencoPayment, verifyLencoWebhookSignature } from '../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LENCO_EVENTS = new Set(['collection.successful', 'collection.failed', 'collection.settled']);

export async function POST(request, { params }) {
  const { providerId } = await params;
  if (providerId !== 'lenco') {
    return Response.json({ detail: 'Payment provider webhook is not configured.' }, { status: 404 });
  }
  const body = Buffer.from(await request.arrayBuffer());
  if (!verifyLencoWebhookSignature(body, request.headers.get('x-lenco-signature'))) {
    return Response.json({ detail: 'Payment webhook signature is invalid.' }, { status: 400 });
  }
  let event;
  try { event = JSON.parse(body.toString('utf8')); }
  catch { return Response.json({ detail: 'Payment webhook payload is invalid.' }, { status: 400 }); }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return Response.json({ detail: 'Payment webhook payload is invalid.' }, { status: 400 });
  }
  if (!LENCO_EVENTS.has(event.event)) return Response.json({ received: true, ignored: true });
  const reference = event.data?.reference;
  if (typeof reference !== 'string' || !reference) {
    return Response.json({ detail: 'Payment webhook reference is invalid.' }, { status: 400 });
  }
  const sql = db();
  let [payment] = await sql`select * from payment_transactions where reference = ${reference}
    and provider_id in ('lenco_airtel', 'lenco_mtn', 'lenco_zamtel') limit 1`;
  if (!payment) return Response.json({ received: true, ignored: true });
  const configuredId = payment.provider_id;
  const [configuration] = await sql`select enabled from payment_provider_configurations where provider_id = ${configuredId} limit 1`;
  if (!configuration?.enabled || !['lenco_airtel', 'lenco_mtn', 'lenco_zamtel'].includes(configuredId) || !lencoEnabled()) {
    return Response.json({ detail: 'Payment provider webhook is not configured.' }, { status: 404 });
  }
  let result;
  try {
    const reference = payment?.reference || event?.data?.reference;
    result = await verifyLencoPayment(reference, event?.data?.lencoReference || payment?.provider_reference);
    const hookData = event?.data;
    const hookAmount = Number(hookData?.amount);
    if (providerId === 'lenco' && (!result.verified || !Number.isFinite(hookAmount)
        || hookAmount !== Number(result.amount) || hookData.currency !== result.currency
        || (hookData.type != null && hookData.type !== 'mobile-money'))) {
      result.verified = false;
      result.failureCode = 'PROVIDER_VERIFICATION_MISMATCH';
    }
    if (result.verified && result.operator !== configuredId.slice('lenco_'.length)) {
      result.verified = false;
      result.failureCode = 'PROVIDER_VERIFICATION_MISMATCH';
    }
  } catch {
    return Response.json({ detail: 'Payment status could not be confirmed. The provider may retry this webhook.' }, { status: 503 });
  }
  if (result.failureCode === 'IGNORED_EVENT') return Response.json({ received: true, ignored: true });
  if (!result.verified || !result.transactionReference) {
    return Response.json({ detail: 'Payment webhook signature or transaction is invalid.' }, { status: 400 });
  }
  if (!payment) {
    [payment] = await sql`select * from payment_transactions where reference = ${result.transactionReference}
      and provider_id = ${configuredId} limit 1`;
  }
  if (!payment) return Response.json({ detail: 'Payment transaction not found.' }, { status: 404 });
  await sql.begin((tx) => reconcilePaymentResult(tx, payment.id, result, 'webhook'));
  const [fresh] = await sql`select status from payment_transactions where id = ${payment.id}`;
  return Response.json({ received: true, status: fresh.status }, { headers: { 'Cache-Control': 'private, no-store' } });
}
