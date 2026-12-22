import { createCipheriv, createDecipheriv, createHash, timingSafeEqual, randomBytes } from 'node:crypto';
import { db } from './db.js';

const CONTEXT = 'kite-account-deletion-v1';

function deletionKey() {
  const secret = process.env.KITE_SECRET_KEY || process.env.KITE_TOKEN_SECRET || '';
  if (secret.length < 32) throw new Error('Account deletion key is not configured.');
  return createHash('sha256').update(Buffer.concat([
    Buffer.from(secret), Buffer.from('kite-account-deletion-subject'),
  ])).digest();
}

export function encryptDeletionSubject(subject) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deletionKey(), nonce);
  cipher.setAAD(Buffer.from(CONTEXT));
  const encrypted = Buffer.concat([cipher.update(subject, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([nonce, encrypted]).toString('base64url');
}

export function decryptDeletionSubject(value) {
  const data = Buffer.from(value, 'base64url');
  if (data.length < 29) throw new Error('Invalid account deletion ciphertext.');
  const decipher = createDecipheriv('aes-256-gcm', deletionKey(), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(CONTEXT));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8');
}

/** Reconcile one durable account-deletion outbox record, optionally skipping already-attempted IDs. */
export async function reconcileOneAccountDeletion({ excludeIds = [] } = {}) {
  const sql = db();
  return sql.begin(async (tx) => {
    const [deletion] = excludeIds.length
      ? await tx`select * from account_deletions
          where state in ('PENDING_PROVIDER', 'PENDING_LOCAL', 'FAILED') and local_deleted = false
            and id not in ${tx(excludeIds)}
          order by case when state = 'FAILED' then 1 else 0 end, updated_at, id
          limit 1 for update skip locked`
      : await tx`select * from account_deletions
          where state in ('PENDING_PROVIDER', 'PENDING_LOCAL', 'FAILED') and local_deleted = false
          order by case when state = 'FAILED' then 1 else 0 end, updated_at, id
          limit 1 for update skip locked`;
    if (!deletion) return { processed: false };

    if (!deletion.provider_reconciled) {
      if (deletion.provider_subject_hash) {
        const serviceRole = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
        const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
        if (!deletion.provider_subject_ciphertext || !serviceRole || !supabaseUrl) {
          throw new Error('Account deletion provider is not configured.');
        }
        let subject;
        try { subject = decryptDeletionSubject(deletion.provider_subject_ciphertext); }
        catch {
          console.error('[account-deletions] Unrecoverable deletion ciphertext; marking for manual review.', { id: deletion.id });
          await tx`update account_deletions set state = 'NEEDS_MANUAL_REVIEW', updated_at = now() where id = ${deletion.id}`;
          return { processed: true, id: deletion.id, state: 'NEEDS_MANUAL_REVIEW' };
        }
        const actual = Buffer.from(createHash('sha256').update(subject).digest('hex'));
        const expected = Buffer.from(String(deletion.provider_subject_hash));
        if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
          console.error('[account-deletions] Subject hash mismatch; marking for manual review.', { id: deletion.id });
          await tx`update account_deletions set state = 'NEEDS_MANUAL_REVIEW', updated_at = now() where id = ${deletion.id}`;
          return { processed: true, id: deletion.id, state: 'NEEDS_MANUAL_REVIEW' };
        }
        let response;
        try {
          response = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(subject)}`, {
            method: 'DELETE',
            headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` },
            cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(12_000),
          });
        } catch {
          await tx`update account_deletions set state = 'FAILED', updated_at = now() where id = ${deletion.id}`;
          return { processed: true, id: deletion.id, state: 'FAILED' };
        }
        if (![200, 202, 204, 404].includes(response.status)) {
          await tx`update account_deletions set state = 'FAILED', updated_at = now() where id = ${deletion.id}`;
          return { processed: true, id: deletion.id, state: 'FAILED' };
        }
      }
      await tx`update account_deletions set provider_reconciled = true, state = 'PENDING_LOCAL', updated_at = now()
        where id = ${deletion.id}`;
    }

    const tables = await tx`select distinct c.table_name from information_schema.columns c
      join information_schema.tables t using (table_schema, table_name)
      where c.table_schema = 'public' and c.column_name = 'user_id'
        and c.table_name <> 'account_deletions' and t.table_type = 'BASE TABLE'`;
    for (const { table_name: table } of tables) {
      const identifier = `"${String(table).replaceAll('"', '""')}"`;
      await tx.unsafe(`delete from public.${identifier} where user_id = $1`, [deletion.user_id]);
    }
    await tx`delete from users where id = ${deletion.user_id}`;
    await tx`update account_deletions set provider_reconciled = true, local_deleted = true,
      state = 'COMPLETED', updated_at = now() where id = ${deletion.id}`;
    return { processed: true, id: deletion.id, state: 'COMPLETED' };
  });
}

/** Reconcile a bounded batch of pending account-deletion records within a time budget. */
export async function reconcileAccountDeletions({ maxItems = 20, maxDurationMs = 20_000 } = {}) {
  const startedAt = Date.now();
  const excludeIds = [];
  let completed = 0;
  let failed = 0;
  let manualReview = 0;
  while (excludeIds.length < maxItems && Date.now() - startedAt < maxDurationMs) {
    const result = await reconcileOneAccountDeletion({ excludeIds });
    if (!result.processed) break;
    if (result.id) excludeIds.push(result.id);
    if (result.state === 'COMPLETED') completed += 1;
    else if (result.state === 'NEEDS_MANUAL_REVIEW') manualReview += 1;
    else failed += 1;
  }
  return {
    processed: excludeIds.length > 0,
    count: excludeIds.length,
    completed,
    failed,
    manual_review: manualReview,
  };
}
