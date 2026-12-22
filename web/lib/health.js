import { db } from './db.js';

const REQUIRED_TABLES = [
  'account_deletions', 'activity', 'api_rate_limits', 'auth_sessions',
  'lesson_progress', 'lessons',
  'mobile_money_payments', 'notification_deliveries', 'notifications', 'password_resets',
  'payment_attempts', 'payment_provider_configurations', 'payment_status_history',
  'payment_transactions', 'playground_errors', 'quiz_attempts', 'quiz_results',
  'revoked_tokens', 'subscription_plans', 'subscription_registrations',
  'subscriptions', 'users',
];

export async function assertDatabaseReady() {
  const sql = db();
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    const [role] = await sql`
      select rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication,
             rolbypassrls, rolinherit
      from pg_roles where rolname = current_user`;
    if (!role || !role.rolcanlogin || role.rolsuper || role.rolcreatedb
        || role.rolcreaterole || role.rolreplication || role.rolbypassrls || role.rolinherit) {
      throw new Error('Vercel must connect with the restricted kite_runtime database role.');
    }
  }

  const tables = await sql`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
      and table_name in ${sql(REQUIRED_TABLES)}`;
  if (tables.length !== REQUIRED_TABLES.length) {
    throw new Error('The database schema is missing required application tables.');
  }

  const columns = await sql`
    with required(table_name, column_name) as (values
      ('users', 'auth_subject'),
      ('users', 'auth_session_version'),
      ('auth_sessions', 'id'),
      ('auth_sessions', 'user_id'),
      ('auth_sessions', 'token_hash'),
      ('auth_sessions', 'created_at'),
      ('auth_sessions', 'last_seen_at'),
      ('auth_sessions', 'expires_at'),
      ('auth_sessions', 'remember_me'),
      ('auth_sessions', 'user_agent'),
      ('auth_sessions', 'revoked_at'),
      ('api_rate_limits', 'bucket_key'),
      ('api_rate_limits', 'window_started_at'),
      ('api_rate_limits', 'attempt_count'),
      ('api_rate_limits', 'expires_at'),
      ('account_deletions', 'id'),
      ('account_deletions', 'user_id'),
      ('account_deletions', 'provider_subject_hash'),
      ('account_deletions', 'provider_subject_ciphertext'),
      ('account_deletions', 'state'),
      ('account_deletions', 'provider_reconciled'),
      ('account_deletions', 'local_deleted'),
      ('account_deletions', 'created_at'),
      ('account_deletions', 'updated_at')
    )
    select required.table_name from required
    left join information_schema.columns existing
      on existing.table_schema = 'public'
      and existing.table_name = required.table_name
      and existing.column_name = required.column_name
    where existing.column_name is null`;
  if (columns.length) {
    throw new Error('The database schema is missing required application columns.');
  }
}
