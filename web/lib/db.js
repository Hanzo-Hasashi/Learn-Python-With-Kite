import postgres from 'postgres';
import { databaseUrl } from './database-url.mjs';

let client;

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
