// Payments are hidden while Kite runs free during launch and promotion.
// Set KITE_PAYMENTS_ENABLED=true on the server to re-enable subscriptions and paywalls.
export const PAYMENTS_ENABLED = process.env.KITE_PAYMENTS_ENABLED === 'true';
