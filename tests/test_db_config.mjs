import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseUrl } from '../web/lib/database-url.mjs';

test('database URL prefers SUPABASE_DB_URL and accepts the legacy DATABASE_URL', () => {
  assert.equal(databaseUrl({
    SUPABASE_DB_URL: 'postgresql://kite_runtime:new@pooler.example:6543/postgres',
    DATABASE_URL: 'postgresql://kite_runtime:old@pooler.example:6543/postgres',
  }), 'postgresql://kite_runtime:new@pooler.example:6543/postgres');
  assert.equal(databaseUrl({
    DATABASE_URL: 'postgresql://kite_runtime:old@pooler.example:6543/postgres',
  }), 'postgresql://kite_runtime:old@pooler.example:6543/postgres');
});

test('Vercel rejects legacy URLs unless they use the restricted runtime role', () => {
  assert.throws(
    () => databaseUrl({
      VERCEL: '1',
      DATABASE_URL: 'postgresql://postgres:admin@pooler.example:6543/postgres',
    }),
    /restricted kite_runtime database role/,
  );
});

test('database URL configuration requires a PostgreSQL URL', () => {
  assert.throws(() => databaseUrl({}), /SUPABASE_DB_URL or DATABASE_URL is required/);
  assert.throws(() => databaseUrl({ SUPABASE_DB_URL: 'https://example.test' }), /PostgreSQL connection URL/);
});
