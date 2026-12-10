import { authJson, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../../../lib/auth.js';
import { db } from '../../../../../lib/db.js';
import { digest, mobileMoneyPaymentResult, refreshPawapayPayment } from '../../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  try {
    const auth = await currentUser(request);
    const { paymentId } = await params;
    const sql = db();
    let [payment] = await sql`select * from mobile_money_payments where id = ${paymentId}
      and user_id = ${auth.user.id} limit 1`;
    if (!payment) return authJson(request, { detail: 'Payment not found.' }, { status: 404 });
    if (['INITIATING', 'PENDING'].includes(payment.status)) payment = await refreshPawapayPayment(sql, payment);
    const result = mobileMoneyPaymentResult(payment);
    result.premium = await premiumEntitled(auth.user.id);
    if (payment.status === 'COMPLETED') {
      const [subscription] = await sql`select expires_at from subscriptions
        where token_hash = ${digest('pawapay:' + payment.id)} limit 1`;
      result.expires_at = subscription?.expires_at ? new Date(subscription.expires_at).toISOString() : null;
    }
    const response = Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
