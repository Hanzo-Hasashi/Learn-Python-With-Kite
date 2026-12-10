import { createHash } from 'node:crypto';
import { authJson, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';
import { decryptPurchaseToken, fetchGooglePurchase } from '../../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function readSettings(value) {
  try { return typeof value === 'string' ? JSON.parse(value || '{}') : value || {}; }
  catch { return {}; }
}

export async function POST(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const sql = db();
    const [subscription] = await sql`select * from subscriptions where user_id = ${auth.user.id}
      order by updated_at desc limit 1`;
    if (!subscription) {
      const response = Response.json({ plan: 'free', premium: false, status: 'none' }, { headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }
    const mobile = subscription.product_id.startsWith('pawapay_') || subscription.product_id.startsWith('mobile_money_');
    if (mobile) {
      const expiry = subscription.expires_at ? new Date(subscription.expires_at) : null;
      const wasActive = await premiumEntitled(auth.user.id);
      if (expiry && expiry <= new Date() && subscription.state === 'SUBSCRIPTION_STATE_ACTIVE') {
        await sql.begin(async (tx) => {
          await tx`update subscriptions set state = 'SUBSCRIPTION_STATE_EXPIRED', updated_at = now() where id = ${subscription.id}`;
          if (wasActive && readSettings(auth.user.settings).notifications !== false) {
            await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
              values (${auth.user.id}, 'Kite Premium has expired',
                'Your prepaid Premium access has ended. Renew from Settings whenever you are ready.',
                'subscription', false, ${'mobile-money-expired:' + subscription.id}, 'preferences', now())
              on conflict (user_id, event_key) do nothing`;
          }
        });
      }
      const premium = await premiumEntitled(auth.user.id);
      const response = Response.json({ plan: premium ? 'premium' : 'free', premium,
        status: expiry && expiry <= new Date() ? 'SUBSCRIPTION_STATE_EXPIRED' : subscription.state,
        expires_at: expiry?.toISOString() || null, auto_renew: false, cancel_url: null,
        billing_provider: 'mobile_money' }, { headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }

    let purchaseToken;
    try { purchaseToken = decryptPurchaseToken(subscription.token_ciphertext); }
    catch { return authJson(request, { detail: 'Subscription status could not be refreshed.' }, { status: 503 }); }
    const verified = await fetchGooglePurchase(subscription.product_id, purchaseToken);
    const previousState = subscription.state;
    const previousExpiry = subscription.expires_at ? new Date(subscription.expires_at) : null;
    const expiryChanged = previousExpiry === null
      ? verified.expiresAt !== null
      : verified.expiresAt === null || previousExpiry.getTime() !== verified.expiresAt.getTime();
    const [updated] = await sql.begin(async (tx) => {
      const [row] = await tx`update subscriptions set state = ${verified.state},
        expires_at = ${verified.expiresAt?.toISOString() || null}, auto_renew = ${verified.autoRenew}, updated_at = now()
        where id = ${subscription.id} returning *`;
      if (previousState !== verified.state || expiryChanged) {
        let title; let body;
        if (verified.state === 'SUBSCRIPTION_STATE_EXPIRED') {
          title = 'Kite Premium has expired'; body = 'Your premium access has ended. You can renew from Settings.';
        } else if (verified.state === 'SUBSCRIPTION_STATE_CANCELED') {
          title = 'Subscription renewal canceled'; body = 'Premium access remains available until the current paid period ends.';
        } else if (expiryChanged) {
          title = 'Kite Premium renewed'; body = 'Your verified subscription period has been updated.';
        } else {
          title = 'Kite Premium status updated'; body = 'Your subscription status was updated by Google Play.';
        }
        if (readSettings(auth.user.settings).notifications !== false) {
          const suffix = `${verified.state}:${verified.expiresAt?.toISOString() || 'none'}`;
          const suffixHash = createHash('sha256').update(suffix).digest('hex').slice(0, 32);
          await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
            values (${auth.user.id}, ${title}, ${body}, 'subscription', false,
              ${`subscription-refresh:${subscription.id}:${suffixHash}`}, 'preferences', now())
            on conflict (user_id, event_key) do nothing`;
        }
      }
      return [row];
    });
    const premium = await premiumEntitled(auth.user.id);
    const response = Response.json({ plan: premium ? 'premium' : 'free', premium,
      status: updated.state, expires_at: updated.expires_at ? new Date(updated.expires_at).toISOString() : null,
      auto_renew: updated.auto_renew, cancel_url: 'https://play.google.com/store/account/subscriptions' },
    { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
