import { createHash } from 'node:crypto';
import { authJson, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../../../lib/auth.js';
import { db } from '../../../../../lib/db.js';
import { encryptPurchaseToken, fetchGooglePurchase } from '../../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const body = await request.json();
    if (typeof body.product_id !== 'string' || !body.product_id || body.product_id.length > 120
        || typeof body.purchase_token !== 'string' || body.purchase_token.length < 10 || body.purchase_token.length > 4096) {
      return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const hash = createHash('sha256').update(body.purchase_token).digest('hex');
    const sql = db();
    const [existing] = await sql`select user_id from subscriptions where token_hash = ${hash} limit 1`;
    if (existing && Number(existing.user_id) !== Number(auth.user.id)) {
      return authJson(request, { detail: 'This purchase is already associated with another account.' }, { status: 409 });
    }
    const verified = await fetchGooglePurchase(body.product_id, body.purchase_token);
    const expiry = verified.expiresAt;
    if (!['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED'].includes(verified.state)
        || !expiry || expiry <= new Date()) {
      return authJson(request, { detail: 'This Google Play subscription is not currently active.' }, { status: 402 });
    }
    const wasActive = await premiumEntitled(auth.user.id);
    const saved = await sql.begin(async (tx) => {
      let [subscription] = await tx`select * from subscriptions where token_hash = ${hash} for update`;
      if (subscription && Number(subscription.user_id) !== Number(auth.user.id)) {
        return { error: { status: 409, detail: 'This purchase is already associated with another account.' } };
      }
      const previousExpiry = subscription?.expires_at ? new Date(subscription.expires_at) : null;
      const previousState = subscription?.state;
      if (!subscription) {
        [subscription] = await tx`insert into subscriptions (user_id, product_id, token_hash, token_ciphertext,
          state, expires_at, auto_renew, updated_at)
          values (${auth.user.id}, ${body.product_id}, ${hash}, ${encryptPurchaseToken(body.purchase_token)},
            ${verified.state}, ${expiry.toISOString()}, ${verified.autoRenew}, now()) returning *`;
      } else {
        [subscription] = await tx`update subscriptions set product_id = ${body.product_id},
          token_ciphertext = ${encryptPurchaseToken(body.purchase_token)}, state = ${verified.state},
          expires_at = ${expiry.toISOString()}, auto_renew = ${verified.autoRenew}, updated_at = now()
          where id = ${subscription.id} returning *`;
      }
      const changedExpiry = !previousExpiry || previousExpiry.getTime() !== expiry.getTime();
      if (!existing || changedExpiry) {
        const period = body.product_id.includes('monthly') ? 'monthly' : 'annual';
        const event = `subscription:${hash.slice(0, 48)}:${Math.floor(expiry.getTime() / 1000)}`;
        const text = `Your verified ${period} purchase is active through ${expiry.toISOString().slice(0, 10)}.`;
        await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
          values (${auth.user.id}, 'Payment confirmed — Kite Premium active', ${text}, 'payments', false, ${event}, 'preferences', now())
          on conflict (user_id, event_key) do nothing`;
      } else if (!wasActive && verified.state === 'SUBSCRIPTION_STATE_ACTIVE') {
        await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
          values (${auth.user.id}, 'Kite Premium is active again', 'Your verified subscription has restored premium access.',
            'payments', false, ${'subscription-reactivated:' + hash}, 'preferences', now())
          on conflict (user_id, event_key) do nothing`;
      }
      return { subscription };
    });
    if (saved.error) return authJson(request, { detail: saved.error.detail }, { status: saved.error.status });
    const response = Response.json({ plan: 'premium', premium: true, status: saved.subscription.state,
      expires_at: new Date(saved.subscription.expires_at).toISOString(), auto_renew: saved.subscription.auto_renew },
    { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
