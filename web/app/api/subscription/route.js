import { applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../lib/auth.js';
import { db } from '../../../lib/db.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';
import { registrationPayload } from '../../../lib/payments.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = await currentUser(request);
    const sql = db();
    const [registration] = await sql`select * from subscription_registrations where user_id = ${auth.user.id}
      order by created_at desc limit 1`;
    const registrationResult = registration ? await registrationPayload(sql, registration) : null;
    const [subscription] = await sql`select * from subscriptions where user_id = ${auth.user.id}
      order by updated_at desc limit 1`;
    if (!subscription) {
      const response = Response.json({ plan: 'free', status: 'none', premium: false, cancel_url: null,
        billing_provider: null, registration: registrationResult }, { headers: { 'Cache-Control': 'private, no-store' } });
      return applyAuthRefresh(request, response, auth);
    }
    const mobile = String(subscription.product_id || '').startsWith('pawapay_')
      || String(subscription.product_id || '').startsWith('mobile_money_');
    const result = { plan: 'premium', status: subscription.state, premium: await premiumEntitled(auth.user.id),
      expires_at: subscription.expires_at ? new Date(subscription.expires_at).toISOString() : null,
      auto_renew: subscription.auto_renew,
      cancel_url: mobile ? null : 'https://play.google.com/store/account/subscriptions',
      billing_provider: mobile ? 'mobile_money' : 'google_play', registration: registrationResult };
    const response = Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
