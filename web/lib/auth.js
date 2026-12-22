import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { db } from './db.js';
import { PAYMENTS_ENABLED } from './features.js';

const COOKIE_ACCESS = 'kite_access';
const COOKIE_REFRESH = 'kite_refresh';
const COOKIE_SESSION = 'kite_session';
const SESSION_HOURS = 8;
const REMEMBER_DAYS = 30;
const requestRefreshes = new WeakMap();

function secret() {
  const value = process.env.KITE_SECRET_KEY || process.env.KITE_TOKEN_SECRET || '';
  if (value.length < 32) throw new Error('KITE_SECRET_KEY must contain at least 32 characters.');
  return value;
}

function authConfig() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_ANON_KEY || '';
  if (!url || !key) throw Object.assign(new Error('Authentication is not configured.'), { status: 503 });
  return { url, key };
}

export async function supabaseAuth(path, { method = 'GET', data, accessToken } = {}) {
  const { url, key } = authConfig();
  let response;
  try {
    response = await fetch(`${url}/auth/v1${path}`, {
      method,
      headers: {
        apikey: key,
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw Object.assign(new Error('Authentication service is unavailable.'), { status: 503 });
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = String(body.msg || body.message || body.error_description || '').toLowerCase();
    let status = response.status >= 500 ? 503 : response.status;
    let detail = 'Authentication service could not complete the request.';
    if (response.status === 429) {
      status = 429;
      detail = 'Too many attempts. Please wait a little while and try again.';
    } else if (path.startsWith('/token?grant_type=password')) {
      status = message.includes('confirm') && message.includes('email') ? 403 : 401;
      detail = status === 403 ? 'Confirm your email address before signing in.' : 'Email or password is incorrect.';
    } else if (path.startsWith('/signup')) {
      status = /password|weak|length/.test(message) ? 422 : 400;
      detail = status === 422 ? 'Choose a stronger password and try again.'
        : 'We couldn\'t complete registration. If you already have an account, try signing in.';
    } else if (path.startsWith('/resend')) {
      status = 400;
      detail = 'Verification email could not be sent. Please try again later.';
    } else if (path.startsWith('/recover')) {
      status = 503;
      detail = 'Password recovery is temporarily unavailable. Please try again later.';
    } else if (path.startsWith('/token?grant_type=pkce')) {
      status = 401;
      detail = 'The sign-in or password-reset link expired or could not be completed. Please try again.';
    } else if (path.startsWith('/token?grant_type=refresh_token')) {
      status = 401;
      detail = 'Your session has expired. Sign in again.';
    } else if (path.startsWith('/user') && method === 'PUT') {
      status = 400;
      detail = "We couldn't update your account. The link may be expired; request a new one and try again.";
    } else if (path.startsWith('/user') || path.startsWith('/logout')) {
      status = 401;
      detail = 'Your session has expired. Sign in again.';
    }
    throw Object.assign(new Error(detail), { status });
  }
  return body;
}

export function csrfToken(userId) {
  return createHmac('sha256', secret()).update(`kite-csrf-v1:${userId}`).digest('hex');
}

export function verifiedEmail(user) {
  return Boolean(
    user?.email_confirmed_at ||
    user?.confirmed_at ||
    user?.email_verified === true ||
    user?.user_metadata?.email_verified === true
  );
}

export async function localUser(authUser) {
  const subject = String(authUser?.id || '');
  const email = String(authUser?.email || '').trim().toLowerCase();
  if (!subject || !email || !verifiedEmail(authUser)) {
    throw Object.assign(new Error('Confirm your email address before signing in.'), { status: 403 });
  }
  const sql = db();
  const metadata = authUser.user_metadata || {};
  const [existing] = await sql`select id, auth_subject, email, name, xp, streak, best_streak,
                                     last_active, settings
                                from users where auth_subject = ${subject} limit 1`;
  let user = existing;
  if (!user) {
    [user] = await sql`select id, auth_subject, email, name, xp, streak, best_streak,
                              last_active, settings
                         from users where lower(email) = ${email} limit 1`;
  }
  if (user?.auth_subject && user.auth_subject !== subject) {
    throw Object.assign(new Error('This email is already connected to another Kite sign-in method.'), { status: 409 });
  }
  const displayName = String(
    metadata.full_name || metadata.name || metadata.given_name || email.split('@')[0]
  ).trim().slice(0, 80) || email.split('@')[0];
  if (!user) {
    [user] = await sql`insert into users (email, auth_subject, name, password_hash, xp, streak,
                                          best_streak, settings, auth_session_version, created_at)
                        values (${email}, ${subject}, ${displayName}, ${`supabase:${randomBytes(32).toString('hex')}`},
                                0, 0, 0, '{}', 0, now())
                        returning id, auth_subject, email, name, xp, streak, best_streak, last_active, settings`;
  } else {
    const nextName = user.name && user.name.trim() ? user.name : displayName;
    if (user.auth_subject !== subject || user.email !== email || user.name !== nextName) {
      [user] = await sql`update users set auth_subject = ${subject}, email = ${email}, name = ${nextName}
                          where id = ${user.id}
                          returning id, auth_subject, email, name, xp, streak, best_streak, last_active, settings`;
    }
  }
  return user;
}

export async function verifyPassword(email, password) {
  let verified;
  try {
    verified = await supabaseAuth('/token?grant_type=password', {
      method: 'POST',
      data: { email, password },
    });
  } catch (error) {
    if (error?.status === 401) {
      throw Object.assign(new Error('Current password is incorrect.'), { status: 401 });
    }
    throw error;
  }
  if (!verified?.access_token) {
    throw Object.assign(new Error('Current password is incorrect.'), { status: 401 });
  }
  try {
    await supabaseAuth('/logout?scope=local', { method: 'POST', accessToken: verified.access_token });
  } catch { /* Best-effort cleanup of temporary verification session. */ }
}

export async function userPayload(user) {
  const premium = await premiumEntitled(user.id);
  const settings = typeof user.settings === 'string' ? JSON.parse(user.settings || '{}') : (user.settings || {});
  let streak = Number(user.streak || 0);
  if (user.last_active) {
    const lastActive = new Date(user.last_active);
    const yesterday = new Date();
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    if (lastActive < new Date(Date.UTC(yesterday.getUTCFullYear(), yesterday.getUTCMonth(), yesterday.getUTCDate()))) streak = 0;
  } else streak = 0;
  return { id: user.id, email: user.email, name: user.name, xp: Number(user.xp || 0), streak,
    premium, settings };
}

export async function premiumEntitled(userId) {
  if (!PAYMENTS_ENABLED) return true;
  const [subscription] = await db()`select 1 from subscriptions
    where user_id = ${userId}
      and state in ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED')
      and expires_at > now() limit 1`;
  return Boolean(subscription);
}

function cookieOptions(request, remember) {
  const sameSite = (process.env.KITE_COOKIE_SAMESITE || 'lax').toLowerCase();
  if (!['lax', 'none'].includes(sameSite)) throw new Error("KITE_COOKIE_SAMESITE must be 'lax' or 'none'.");
  const forwardedProto = (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const secure = sameSite === 'none'
    || forwardedProto === 'https'
    || new URL(request.url).protocol === 'https:'
    || process.env.KITE_COOKIE_SECURE === 'true';
  return { httpOnly: true, secure, sameSite, path: '/', ...(remember ? { maxAge: REMEMBER_DAYS * 86400 } : {}) };
}

export function clearSessionCookies(request, response) {
  const options = { ...cookieOptions(request, false), maxAge: 0 };
  response.cookies.set(COOKIE_ACCESS, '', options);
  response.cookies.set(COOKIE_REFRESH, '', options);
  response.cookies.set(COOKIE_SESSION, '', options);
  return response;
}

const VERIFIED_TOKEN_TTL_MS = 120_000;
const LAST_SEEN_THROTTLE_MS = 300_000;
const verifiedTokenCache = new Map();

function jwtExpiryMs(jwt) {
  try {
    const parts = String(jwt || '').split('.');
    if (parts.length !== 3) return 0;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return Number.isFinite(payload?.exp) ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function rememberVerifiedToken(tokenHash, accessToken) {
  if (!tokenHash) return;
  const expMs = jwtExpiryMs(accessToken);
  const now = Date.now();
  const expiresAt = expMs > now ? Math.min(now + VERIFIED_TOKEN_TTL_MS, expMs - 15_000) : now + VERIFIED_TOKEN_TTL_MS;
  if (expiresAt <= now) return;
  if (verifiedTokenCache.size > 256) {
    const oldestKey = verifiedTokenCache.keys().next().value;
    if (oldestKey) verifiedTokenCache.delete(oldestKey);
  }
  verifiedTokenCache.set(tokenHash, expiresAt);
}

function isTokenFreshlyVerified(tokenHash) {
  const expiresAt = verifiedTokenCache.get(tokenHash);
  if (!expiresAt) return false;
  if (Date.now() < expiresAt) return true;
  verifiedTokenCache.delete(tokenHash);
  return false;
}

export async function establishSession(request, response, user, accessToken, refreshToken, remember) {
  const sql = db();
  const sessionId = randomBytes(24).toString('hex');
  const durationSeconds = remember ? REMEMBER_DAYS * 86400 : SESSION_HOURS * 3600;
  const userAgent = (request.headers.get('user-agent') || 'Browser').slice(0, 200);
  const tokenHash = createHash('sha256').update(accessToken).digest('hex');
  await sql`insert into auth_sessions (id, user_id, token_hash, created_at, last_seen_at, expires_at,
                                       remember_me, user_agent)
            values (${sessionId}, ${user.id}, ${tokenHash},
                    now(), now(), now() + (${durationSeconds} * interval '1 second'), ${remember}, ${userAgent})`;
  rememberVerifiedToken(tokenHash, accessToken);
  const options = cookieOptions(request, remember);
  response.cookies.set(COOKIE_ACCESS, accessToken, options);
  if (refreshToken) response.cookies.set(COOKIE_REFRESH, refreshToken, options);
  else response.cookies.set(COOKIE_REFRESH, '', { ...options, maxAge: 0 });
  response.cookies.set(COOKIE_SESSION, sessionId, options);
  return csrfToken(user.id);
}

export async function currentUser(request, { write = false } = {}) {
  const authorization = request.headers.get('authorization') || '';
  const bearer = authorization.startsWith('Bearer ');
  let accessToken = bearer ? authorization.slice(7) : request.cookies.get(COOKIE_ACCESS)?.value;
  if (!accessToken) throw Object.assign(new Error('Sign in to continue.'), { status: 401 });
  const usingCookie = !bearer;
  const sql = db();
  let session = null;
  let joinedUser = null;
  const suppliedHash = createHash('sha256').update(accessToken).digest('hex');
  if (usingCookie) {
    const sessionId = request.cookies.get(COOKIE_SESSION)?.value;
    const [row] = sessionId ? await sql`
      select s.id, s.user_id, s.token_hash, s.created_at, s.last_seen_at, s.expires_at,
             s.remember_me, s.user_agent, s.revoked_at,
             u.auth_subject, u.email, u.name, u.xp, u.streak, u.best_streak, u.last_active, u.settings
        from auth_sessions s
        join users u on u.id = s.user_id
       where s.id = ${sessionId}
       limit 1` : [];
    if (!row || row.revoked_at || new Date(row.expires_at) <= new Date()) {
      throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 });
    }
    if (row.token_hash !== suppliedHash) {
      throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 });
    }
    session = {
      id: row.id,
      user_id: row.user_id,
      token_hash: row.token_hash,
      created_at: row.created_at,
      last_seen_at: row.last_seen_at,
      expires_at: row.expires_at,
      remember_me: row.remember_me,
      user_agent: row.user_agent,
      revoked_at: row.revoked_at,
    };
    joinedUser = {
      id: row.user_id,
      auth_subject: row.auth_subject,
      email: row.email,
      name: row.name,
      xp: row.xp,
      streak: row.streak,
      best_streak: row.best_streak,
      last_active: row.last_active,
      settings: row.settings,
    };
  }

  let user = null;
  let refresh = null;
  if (usingCookie && joinedUser && isTokenFreshlyVerified(suppliedHash)) {
    user = joinedUser;
    if (write) {
      const supplied = request.headers.get('x-kite-csrf') || '';
      const expected = csrfToken(user.id);
      const a = Buffer.from(supplied); const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        throw Object.assign(new Error('This request could not be verified. Refresh the page and try again.'), { status: 403 });
      }
    }
  } else {
    let authUser;
    try {
      authUser = await supabaseAuth('/user', { accessToken });
      rememberVerifiedToken(suppliedHash, accessToken);
    } catch (error) {
      const refreshToken = request.cookies.get(COOKIE_REFRESH)?.value;
      if (error.status !== 401 || !usingCookie || !refreshToken || !session) throw error;
      const updated = await supabaseAuth('/token?grant_type=refresh_token', {
        method: 'POST', data: { refresh_token: refreshToken },
      });
      accessToken = updated.access_token || '';
      const nextRefreshToken = updated.refresh_token || refreshToken;
      authUser = updated.user || {};
      if (!accessToken || !authUser.id || !authUser.email) {
        throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 });
      }
      const nextHash = createHash('sha256').update(accessToken).digest('hex');
      await sql`update auth_sessions set token_hash = ${nextHash},
        last_seen_at = now(), expires_at = now() + (${session.remember_me ? REMEMBER_DAYS * 86400 : SESSION_HOURS * 3600} * interval '1 second')
        where id = ${session.id}`;
      rememberVerifiedToken(nextHash, accessToken);
      refresh = { accessToken, refreshToken: nextRefreshToken, sessionId: session.id,
        remember: Boolean(session.remember_me) };
      requestRefreshes.set(request, refresh);
    }
    if (!authUser?.id || !authUser?.email) throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 });
    if (usingCookie && write) {
      const supplied = request.headers.get('x-kite-csrf') || '';
      user = joinedUser && joinedUser.auth_subject === String(authUser.id) ? joinedUser : await localUser(authUser);
      const expected = csrfToken(user.id);
      const a = Buffer.from(supplied); const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        throw Object.assign(new Error('This request could not be verified. Refresh the page and try again.'), { status: 403 });
      }
    }
    if (!user) {
      user = joinedUser && joinedUser.auth_subject === String(authUser.id) ? joinedUser : await localUser(authUser);
    }
  }

  if (usingCookie && session && !refresh) {
    const lastSeenMs = session.last_seen_at ? new Date(session.last_seen_at).getTime() : 0;
    if (!lastSeenMs || (Date.now() - lastSeenMs) > LAST_SEEN_THROTTLE_MS) {
      await sql`update auth_sessions set last_seen_at = now() where id = ${session.id} and revoked_at is null`;
    }
  }
  return { user, accessToken, usingCookie, session, refresh };
}

export function applyAuthRefresh(request, response, auth) {
  if (!auth?.refresh) return response;
  const options = cookieOptions(request, auth.refresh.remember);
  const attributes = [`Path=${options.path}`, 'HttpOnly', `SameSite=${options.sameSite}`];
  if (options.secure) attributes.push('Secure');
  if (options.maxAge !== undefined) attributes.push(`Max-Age=${options.maxAge}`);
  for (const [name, value] of [
    [COOKIE_ACCESS, auth.refresh.accessToken],
    [COOKIE_REFRESH, auth.refresh.refreshToken],
    [COOKIE_SESSION, auth.refresh.sessionId],
  ]) response.headers.append('Set-Cookie', `${name}=${value}; ${attributes.join('; ')}`);
  return response;
}

export function authResponse(request, response) {
  const refresh = request && requestRefreshes.get(request);
  return refresh ? applyAuthRefresh(request, response, { refresh }) : response;
}

export function authJson(request, body, init) {
  return authResponse(request, Response.json(body, init));
}

export function authJsonError(request, status, detail, headers = {}) {
  return authJson(request, { detail }, {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...headers },
  });
}

export function authError(error, request) {
  const status = error instanceof SyntaxError ? 422 : Number(error?.status) || 503;
  if (status >= 500) {
    let path;
    try { path = request?.url ? new URL(request.url).pathname : undefined; } catch { /* ignore invalid URL */ }
    const rawMessage = error instanceof Error ? error.message : 'Unknown error';
    const message = rawMessage
      .replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted-url]')
      .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    console.error('[api] Request failed.', {
      status,
      path,
      code: typeof error?.code === 'string' ? error.code : undefined,
      message,
    });
  }
  const detail = status >= 500
    ? 'The service is temporarily unavailable. Please try again shortly.'
    : error?.message || 'Please check the submitted details and try again.';
  const response = Response.json({ detail }, {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...(status === 429 && error?.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {}) },
  });
  return authResponse(request, response);
}

export { COOKIE_ACCESS, COOKIE_REFRESH, COOKIE_SESSION };
