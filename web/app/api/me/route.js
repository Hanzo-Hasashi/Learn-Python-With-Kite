import { createHash, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { authJson, applyAuthRefresh, authError, clearSessionCookies, currentUser, supabaseAuth, userPayload } from '../../../lib/auth.js';
import { db } from '../../../lib/db.js';
import { enforceRateLimit } from '../../../lib/rate-limit.js';
import { encryptDeletionSubject } from '../../../lib/account-deletions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = await currentUser(request);
    const response = Response.json(await userPayload(auth.user), { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}

export async function PATCH(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user } = auth;
    const body = await request.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80) return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    const [updated] = await db()`update users set name = ${name} where id = ${user.id}
      returning id, auth_subject, email, name, xp, streak, best_streak, last_active, settings`;
    const response = Response.json(await userPayload(updated), { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}

export async function DELETE(request) {
  try {
    const auth = await currentUser(request, { write: true });
    await enforceRateLimit(request, 'account-delete', auth.user.email, 3, 900);
    const body = await request.json();
    if (typeof body.confirmation !== 'string' || body.confirmation.trim().toUpperCase() !== 'DELETE') {
      return authJson(request, { detail: 'Enter DELETE to confirm account deletion.' }, { status: 422 });
    }
    const subject = auth.user.auth_subject;
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (subject && !serviceKey) {
      return authJson(request, { detail: 'Account deletion is temporarily unavailable. Please use the deletion-request page.' }, { status: 503 });
    }
    const subjectHash = subject ? createHash('sha256').update(subject).digest('hex') : null;
    const ciphertext = subject ? encryptDeletionSubject(subject) : null;
    const sql = db();
    const [existing] = await sql`select id, provider_subject_ciphertext, local_deleted from account_deletions
      where user_id = ${auth.user.id} and local_deleted = false order by created_at desc limit 1`;
    const deletionId = existing?.id || randomUUID().replaceAll('-', '');
    if (existing) {
      if (ciphertext && !existing.provider_subject_ciphertext) {
        await sql`update account_deletions set provider_subject_ciphertext = ${ciphertext},
          provider_subject_hash = ${subjectHash}, updated_at = now() where id = ${deletionId}`;
      }
    } else {
      await sql`insert into account_deletions (id, user_id, provider_subject_hash, provider_subject_ciphertext,
        state, provider_reconciled, local_deleted, created_at, updated_at)
        values (${deletionId}, ${auth.user.id}, ${subjectHash}, ${ciphertext},
          ${subject ? 'PENDING_PROVIDER' : 'PENDING_LOCAL'}, ${!subject}, false, now(), now())`;
    }
    if (subject) {
      const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
      let response;
      try {
        response = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(subject)}`, {
          method: 'DELETE',
          headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
          signal: AbortSignal.timeout(12_000),
        });
      } catch {
        await sql`update account_deletions set state = 'FAILED', updated_at = now() where id = ${deletionId}`;
        return authJson(request, { detail: "We couldn't confirm account deletion right now. Please try again." }, { status: 503 });
      }
      if (![200, 202, 204, 404].includes(response.status)) {
        await sql`update account_deletions set state = 'FAILED', updated_at = now() where id = ${deletionId}`;
        return authJson(request, { detail: "We couldn't confirm account deletion right now. Please try again." }, { status: 503 });
      }
      try {
        await supabaseAuth('/logout?scope=global', { method: 'POST', accessToken: auth.accessToken });
      } catch { /* Best-effort session revocation; user identity is already deleted. */ }
    }
    await sql.begin(async (tx) => {
      const tables = await tx`select distinct c.table_name from information_schema.columns c
        join information_schema.tables t using (table_schema, table_name)
        where c.table_schema = 'public' and c.column_name = 'user_id'
          and c.table_name <> 'account_deletions' and t.table_type = 'BASE TABLE'`;
      for (const { table_name: table } of tables) {
        const identifier = `"${String(table).replaceAll('"', '""')}"`;
        await tx.unsafe(`delete from public.${identifier} where user_id = $1`, [auth.user.id]);
      }
      await tx`delete from users where id = ${auth.user.id}`;
      await tx`update account_deletions set provider_reconciled = true, local_deleted = true,
        state = 'COMPLETED', updated_at = now() where id = ${deletionId}`;
    });
    const response = NextResponse.json({ ok: true, message: 'Account and associated app data deleted.' });
    response.headers.set('Cache-Control', 'private, no-store');
    if (auth.usingCookie) {
      return clearSessionCookies(request, response);
    }
    return response;
  } catch (error) { return authError(error, request); }
}
