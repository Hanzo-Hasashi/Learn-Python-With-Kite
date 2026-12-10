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

/** Reconcile one durable account-deletion outbox record per scheduled call. */
export async function reconcileOneAccountDeletion() {
  const sql = db();
  return sql.begin(async (tx) => {
    const [deletion] = await tx`select * from account_deletions
      where state in ('PENDING_PROVIDER', 'PENDING_LOCAL', 'FAILED') and local_deleted = false
      order by created_at, id limit 1 for update skip locked`;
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
          await tx`update account_deletions set state = 'FAILED', updated_at = now() where id = ${deletion.id}`;
          return { processed: true, state: 'FAILED' };
        }
        const actual = Buffer.from(createHash('sha256').update(subject).digest('hex'));
        const expected = Buffer.from(String(deletion.provider_subject_hash));
        if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
          await tx`update account_deletions set state = 'FAILED', updated_at = now() where id = ${deletion.id}`;
          return { processed: true, state: 'FAILED' };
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
          return { processed: true, state: 'FAILED' };
        }
        if (![200, 202, 204, 404].includes(response.status)) {
          await tx`update account_deletions set state = 'FAILED', updated_at = now() where id = ${deletion.id}`;
          return { processed: true, state: 'FAILED' };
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
    return { processed: true, state: 'COMPLETED' };
  });
}
