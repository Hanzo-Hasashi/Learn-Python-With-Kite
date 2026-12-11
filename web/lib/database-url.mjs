export function databaseUrl(env = process.env) {
  const value = (env.SUPABASE_DB_URL || env.DATABASE_URL || '').trim();
  if (!value) throw new Error('SUPABASE_DB_URL or DATABASE_URL is required for the Next.js API.');
  if (!/^postgres(?:ql)?:\/\//i.test(value)) {
    throw new Error('SUPABASE_DB_URL must be a PostgreSQL connection URL.');
  }
  if (env.VERCEL || env.VERCEL_ENV) {
    let username;
    try { username = decodeURIComponent(new URL(value).username); }
    catch { throw new Error('SUPABASE_DB_URL must be a valid PostgreSQL connection URL.'); }
    if (username !== 'kite_runtime' && !username.startsWith('kite_runtime.')) {
      throw new Error('Vercel must connect with the restricted kite_runtime database role.');
    }
  }
  return value;
}
