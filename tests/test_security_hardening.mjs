import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { authError, clearSessionCookies } from '../web/lib/auth.js';

const read = (relativePath) => readFile(new URL(relativePath, import.meta.url), 'utf8');

test('clearSessionCookies uses matching secure and sameSite attributes when expiring cookies', () => {
  const prevSameSite = process.env.KITE_COOKIE_SAMESITE;
  process.env.KITE_COOKIE_SAMESITE = 'none';
  try {
    const calls = [];
    const response = {
      cookies: {
        set(name, value, options) {
          calls.push({ name, value, options });
        },
      },
    };
    const request = new Request('https://learnpythonwithkite.vercel.app/api/auth/logout', {
      method: 'POST',
    });
    clearSessionCookies(request, response);
    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.map((c) => c.name),
      ['kite_access', 'kite_refresh', 'kite_session'],
    );
    for (const call of calls) {
      assert.equal(call.value, '');
      assert.equal(call.options.maxAge, 0);
      assert.equal(call.options.httpOnly, true);
      assert.equal(call.options.secure, true);
      assert.equal(call.options.sameSite, 'none');
      assert.equal(call.options.path, '/');
    }
  } finally {
    if (prevSameSite === undefined) delete process.env.KITE_COOKIE_SAMESITE;
    else process.env.KITE_COOKIE_SAMESITE = prevSameSite;
  }
});

test('authError logs sanitized 5xx errors without exposing database URLs or bearer tokens', async () => {
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const err = new Error('failed postgresql://kite_runtime:supersecret@db.example:6543/postgres with Bearer secret-token');
    const req = new Request('https://learnpythonwithkite.vercel.app/api/me');
    const res = authError(err, req);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.detail, 'The service is temporarily unavailable. Please try again shortly.');
    assert.equal(logged.length, 1);
    const details = logged[0][1];
    assert.equal(details.path, '/api/me');
    assert.doesNotMatch(details.message, /supersecret/);
    assert.doesNotMatch(details.message, /secret-token/);
    assert.match(details.message, /\[redacted-url\]/);
    assert.match(details.message, /Bearer \[redacted\]/);
  } finally {
    console.error = originalError;
  }
});

test('sensitive account mutations verify current password and enforce rate limits', async () => {
  const [passwordRoute, emailRoute, resetComplete, sessionRoute] = await Promise.all([
    read('../web/app/api/me/password/route.js'),
    read('../web/app/api/me/email/route.js'),
    read('../web/app/api/auth/password-reset/complete/route.js'),
    read('../web/app/api/auth/session/route.js'),
  ]);
  assert.match(passwordRoute, /verifyPassword\(user\.email,\s*body\.current_password\)/);
  assert.match(passwordRoute, /enforceRateLimit\(request,\s*'password-change'/);
  assert.match(emailRoute, /verifyPassword\(user\.email,\s*body\.password\)/);
  assert.match(emailRoute, /enforceRateLimit\(request,\s*'email-change'/);
  assert.match(resetComplete, /enforceRateLimit\(request,\s*'password-reset-complete'/);
  assert.match(sessionRoute, /enforceRateLimit\(request,\s*'session-exchange'/);
});

test('profile name edits, session revocation, logout CSRF, and OAuth origin allowlist are hardened', async () => {
  const [authLib, logoutRoute, revokeRoute, googleAuthorize] = await Promise.all([
    read('../web/lib/auth.js'),
    read('../web/app/api/auth/logout/route.js'),
    read('../web/app/api/auth/sessions/[sessionId]/revoke/route.js'),
    read('../web/app/api/auth/google/authorize/route.js'),
  ]);
  assert.match(authLib, /const nextName = user\.name && user\.name\.trim\(\) \? user\.name : displayName/);
  assert.match(authLib, /if \(user\.auth_subject !== subject \|\| user\.email !== email \|\| user\.name !== nextName\)/);
  assert.match(logoutRoute, /if \(error\?\.status === 403\) return authError\(error, request\)/);
  assert.match(revokeRoute, /if \(current\) \{\s*return clearSessionCookies\(request, response\);/s);
  assert.doesNotMatch(googleAuthorize, /\.endsWith\('\.vercel\.app'\)/);
});

test('progress import, account deletions, webhooks, health check, and security headers are hardened', async () => {
  const [importRoute, meRoute, deletionsLib, cronRoute, webhookRoute, healthLib, vercelRaw, migrationSql] = await Promise.all([
    read('../web/app/api/progress/import/route.js'),
    read('../web/app/api/me/route.js'),
    read('../web/lib/account-deletions.js'),
    read('../web/app/api/internal/reconcile-account-deletions/route.js'),
    read('../web/app/api/payment-webhooks/[providerId]/route.js'),
    read('../web/lib/health.js'),
    read('../web/vercel.json'),
    read('../migrations/20261222_production_hardening.sql'),
  ]);

  assert.match(importRoute, /if \(PAYMENTS_ENABLED && \[\.\.\.requested\]\.some\(\(id\) => lessonMap\.get\(id\)\.premium\)\)/);
  assert.ok(
    meRoute.indexOf('/auth/v1/admin/users/') < meRoute.indexOf('/logout?scope=global'),
    'DELETE /api/me deletes Supabase Auth identity before best-effort logout',
  );
  assert.match(deletionsLib, /NEEDS_MANUAL_REVIEW/);
  assert.match(deletionsLib, /export async function reconcileAccountDeletions/);
  assert.match(cronRoute, /reconcileAccountDeletions\(\)/);
  assert.match(webhookRoute, /if \(providerId !== 'lenco'\)/);
  assert.match(healthLib, /'notification_deliveries'/);
  assert.match(migrationSql, /ix_activity_created_at_user_id/);
  assert.match(migrationSql, /ix_users_leaderboard/);
  assert.match(migrationSql, /GRANT DELETE ON TABLE public\.notification_deliveries TO kite_runtime/);

  const vercel = JSON.parse(vercelRaw);
  const globalRule = vercel.headers.find((rule) => rule.source === '/:path*');
  assert.ok(globalRule, 'global security headers rule is present');
  const globalKeys = new Set(globalRule.headers.map((h) => h.key));
  for (const key of ['Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options']) {
    assert.ok(globalKeys.has(key), `missing global header ${key}`);
  }
  const rootRule = vercel.headers.find((rule) => rule.source === '/');
  assert.ok(rootRule?.headers.some((h) => h.key === 'Content-Security-Policy'), 'root page sets CSP');
  const workerRule = vercel.headers.find((rule) => rule.source === '/assets/python-worker.js');
  assert.ok(
    workerRule?.headers.some((h) => h.key === 'Content-Security-Policy' && h.value.includes('wasm-unsafe-eval')),
    'Python worker keeps its dedicated CSP',
  );
});

test('signed-in session verification avoids auth_sessions lock storms and redundant lessons scans', async () => {
  const [dbLib, authLib, modulesRoute, lessonsRoute, appJs] = await Promise.all([
    read('../web/lib/db.js'),
    read('../web/lib/auth.js'),
    read('../web/app/api/modules/route.js'),
    read('../web/app/api/lessons/route.js'),
    read('../web/assets/app.js'),
  ]);
  assert.match(dbLib, /max:\s*5/);
  assert.match(authLib, /join users u on u\.id = s\.user_id/);
  assert.match(authLib, /if \(!row \|\| row\.revoked_at \|\| new Date\(row\.expires_at\) <= new Date\(\)\)/);
  assert.match(authLib, /LAST_SEEN_THROTTLE_MS/);
  assert.match(authLib, /isTokenFreshlyVerified\(suppliedHash\)/);
  assert.doesNotMatch(modulesRoute, /from lessons/);
  assert.doesNotMatch(lessonsRoute, /from lessons/);
  assert.match(appJs, /lastNotificationSyncAt/);
  assert.match(appJs, /path\.indexOf\("\/api\/notifications\/"\) !== 0/);
});
