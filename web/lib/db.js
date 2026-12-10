import postgres from 'postgres';

let client;

function databaseUrl() {
  const value = (process.env.SUPABASE_DB_URL || '').trim();
  if (!value) throw new Error('SUPABASE_DB_URL is required for the Next.js API.');
  if (!/^postgres(?:ql)?:\/\//i.test(value)) {
    throw new Error('SUPABASE_DB_URL must be a PostgreSQL connection URL.');
  }
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    let username;
    try { username = decodeURIComponent(new URL(value).username); }
    catch { throw new Error('SUPABASE_DB_URL must be a valid PostgreSQL connection URL.'); }
    if (username !== 'kite_runtime' && !username.startsWith('kite_runtime.')) {
      throw new Error('Vercel must connect with the restricted kite_runtime database role.');
    }
  }
  return value;
}

/** Shared, server-only client sized for Vercel's short-lived function instances. */
export function db() {
  if (!client) {
    client = postgres(databaseUrl(), {
      max: 1,
      prepare: false,
      ssl: 'require',
      connect_timeout: 10,
      idle_timeout: 20,
    });
  }
  return client;
}
