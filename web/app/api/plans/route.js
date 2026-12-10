import { db } from '../../../lib/db.js';
import defaultPlans from '../../../data/plans.json';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PAWAPAY_PROVIDERS = {
  AIRTEL_OAPI_ZMB: 'Airtel Money',
  MTN_MOMO_ZMB: 'MTN MoMo',
  ZAMTEL_ZMB: 'Zamtel Kwacha',
};
const LENCO_PROVIDERS = {
  lenco_airtel: 'Lenco · Airtel Money',
  lenco_mtn: 'Lenco · MTN MoMo',
  lenco_zamtel: 'Lenco · Zamtel Kwacha',
};

function validAmount(value) {
  const text = String(value);
  return /^\d+(?:\.\d{1,2})?$/.test(text) && Number.isFinite(Number(text)) && Number(text) > 0;
}

function lencoEnabled() {
  const token = process.env.KITE_LENCO_API_TOKEN || '';
  return process.env.KITE_LENCO_COLLECTION_ENABLED === 'true'
    && process.env.KITE_LENCO_ZMW_COLLECTION_CONFIRMED === 'true'
    && (process.env.KITE_LENCO_BASE_URL || '').replace(/\/+$/, '') === 'https://api.lenco.co/access/v2'
    && token.length > 0
    && token.trim() === token
    && !/\s/.test(token);
}

async function pawapayProviders() {
  if (process.env.KITE_PAWAPAY_ENABLED !== 'true'
      || !(process.env.KITE_PAWAPAY_API_TOKEN || '').trim()
      || !['sandbox', 'production'].includes(process.env.KITE_PAWAPAY_ENV || 'sandbox')) {
    return { available: false, providers: [], message: null };
  }

  const monthly = process.env.KITE_PAWAPAY_MONTHLY_AMOUNT || '19.99';
  const annual = process.env.KITE_PAWAPAY_ANNUAL_AMOUNT || '99.99';
  if (!validAmount(monthly) || !validAmount(annual)) {
    return { available: false, providers: [], message: null };
  }

  const origin = process.env.KITE_PAWAPAY_ENV === 'production'
    ? 'https://api.pawapay.io'
    : 'https://api.sandbox.pawapay.io';
  try {
    const response = await fetch(`${origin}/v2/active-conf?country=ZMB&operationType=DEPOSIT`, {
      headers: { Authorization: `Bearer ${process.env.KITE_PAWAPAY_API_TOKEN}` },
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store',
    });
    if (!response.ok) throw new Error('provider unavailable');
    const configuration = await response.json();
    const country = Array.isArray(configuration?.countries)
      ? configuration.countries.find((item) => item?.country === 'ZMB')
      : null;
    const active = [];
    for (const [id, name] of Object.entries(PAWAPAY_PROVIDERS)) {
      const provider = Array.isArray(country?.providers)
        ? country.providers.find((item) => item?.provider === id)
        : null;
      const currency = Array.isArray(provider?.currencies)
        ? provider.currencies.find((item) => item?.currency === 'ZMW')
        : null;
      if (currency?.operationTypes?.DEPOSIT?.status === 'OPERATIONAL') active.push({ id, name });
    }
    return { available: true, providers: active, message: active.length ? null :
      'No Zambia mobile-money providers are currently enabled and operational on this merchant account.' };
  } catch {
    console.warn('PawaPay provider availability could not be loaded.');
    return {
      available: true,
      providers: [],
      message: 'Mobile-money provider availability could not be checked. Try again later.',
    };
  }
}

export async function GET() {
  let plans = defaultPlans;
  let paymentProviders = [];
  let mobile = {
    available: false,
    providers: [],
    message: 'Subscription checkout is unavailable until Supabase and payment providers are configured.',
  };
  let subscriptionReady = false;

  try {
    const sql = db();
    const [storedPlans, configuredProviders] = await Promise.all([
      sql`select id, name, display_price, amount, currency, period, premium, summary, features_json
          from subscription_plans where active = true order by sort_order`,
      sql`select provider_id from payment_provider_configurations where enabled = true`,
    ]);

    if (storedPlans.length) plans = storedPlans;
    subscriptionReady = ['free', 'premium_monthly', 'premium_annual']
      .every((id) => plans.some((plan) => plan.id === id));
    paymentProviders = configuredProviders
      .map(({ provider_id }) => ({ id: provider_id, name: LENCO_PROVIDERS[provider_id] }))
      .filter(({ id, name }) => Boolean(name) && lencoEnabled());

    mobile = await pawapayProviders();
  } catch (error) {
    console.warn('Subscription checkout is unavailable; serving the bundled plan catalog.', error.message);
  }

  const planPayloads = plans.map((plan) => {
    let price = plan.display_price;
    if (plan.id === 'premium_monthly') price = process.env.KITE_MONTHLY_PRICE || price;
    if (plan.id === 'premium_annual') price = process.env.KITE_ANNUAL_PRICE || price;
    let features;
    if (Array.isArray(plan.features)) {
      features = plan.features;
    } else if (Array.isArray(plan.features_json)) {
      features = plan.features_json;
    } else {
      try {
        features = JSON.parse(plan.features_json || '[]');
      } catch {
        features = [];
      }
    }
    const result = {
      id: plan.id,
      name: plan.name,
      price,
      amount: plan.amount,
      currency: plan.currency,
      period: plan.period,
      premium: plan.premium,
      summary: plan.summary,
      features,
    };
    if (plan.id === 'premium_monthly') {
      result.product_id = process.env.KITE_PLAY_MONTHLY_PRODUCT_ID || 'kite_premium_monthly';
    } else if (plan.id === 'premium_annual') {
      result.product_id = process.env.KITE_PLAY_ANNUAL_PRODUCT_ID || 'kite_premium_annual';
      result.savings = 'K139.89 annually';
      result.percentage_savings = '58.3%';
      result.best_value = true;
    }
    return result;
  });

  const availabilityMessage = subscriptionReady ? null
    : 'Compare plans now. Checkout becomes available after Supabase and payment providers are configured.';

  return Response.json({
    plans: planPayloads,
    subscription_ready: subscriptionReady,
    availability_message: availabilityMessage,
    payment_providers: paymentProviders,
    mobile_money: {
      enabled: mobile.available && mobile.providers.length > 0,
      currency: 'ZMW',
      renewal: 'manual',
      providers: mobile.providers,
      message: mobile.message || availabilityMessage,
    },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
