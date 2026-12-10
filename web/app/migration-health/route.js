import { assertDatabaseReady } from '../../lib/health.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await assertDatabaseReady();
    return Response.json({ api: 'nextjs', database: 'ok', schema: 'ok' }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch {
    return Response.json({ api: 'nextjs', database: 'unavailable' }, {
      status: 503,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}
