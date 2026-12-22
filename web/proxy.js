import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';

const ALLOW_METHODS = 'GET, HEAD, POST, PATCH, DELETE, OPTIONS';
const ALLOW_HEADERS = 'Authorization, Content-Type, X-Kite-CSRF, X-Kite-Registration-Key';

function allowedOrigins() {
  const configured = (process.env.KITE_CORS_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean);
  if (configured.length) return new Set(configured);
  const origins = [process.env.PUBLIC_APP_URL || 'https://learnpythonwithkite.vercel.app'];
  if (!(process.env.VERCEL || process.env.VERCEL_ENV)) origins.push('http://localhost', 'https://localhost');
  return new Set(origins);
}

export function proxy(request) {
  const requestId = randomUUID();
  const origin = request.headers.get('origin');
  const isAllowed = Boolean(origin && (origin === request.nextUrl.origin || allowedOrigins().has(origin)));
  const isWebhook = request.nextUrl.pathname.startsWith('/api/payment-webhooks/');
  if ((process.env.VERCEL || process.env.VERCEL_ENV)
      && request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS'
      && request.nextUrl.pathname.startsWith('/api/') && !isWebhook && origin && !isAllowed) {
    return Response.json({ detail: 'This request origin is not allowed.' }, { status: 403,
      headers: { 'Cache-Control': 'private, no-store', 'X-Kite-Request-ID': requestId } });
  }
  const isPublicCurriculumGet = request.method === 'GET'
    && !request.headers.get('authorization')
    && !request.headers.get('cookie')?.includes('kite_access=')
    && !request.headers.get('cookie')?.includes('kite_refresh=')
    && /^\/api\/(?:modules|lessons|challenges|quizzes)(?:\/|$)/.test(request.nextUrl.pathname);
  const headers = new Headers({
    'Access-Control-Allow-Methods': ALLOW_METHODS,
    'Access-Control-Allow-Headers': ALLOW_HEADERS,
    'Access-Control-Max-Age': '600',
    'Access-Control-Expose-Headers': 'X-Kite-Request-ID, X-Kite-Entitlement',
    'X-Kite-Request-ID': requestId,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    Vary: 'Origin',
  });
  if (!isPublicCurriculumGet) {
    headers.set('Cache-Control', 'private, no-store');
  }
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  }
  if (isAllowed) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  const response = NextResponse.next();
  for (const [name, value] of headers) response.headers.set(name, value);
  return response;
}

export const config = { matcher: ['/api/:path*'] };
