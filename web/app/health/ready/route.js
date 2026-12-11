import { assertDatabaseReady } from '../../../lib/health.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await assertDatabaseReady();
    return Response.json({ status: 'ready', database: 'connected', schema: 'ready' }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[health/ready] Database readiness check failed.', {
      code: typeof error?.code === 'string' ? error.code : undefined,
      message: error instanceof Error ? error.message : 'Unknown readiness error',
    });
    return Response.json({
      detail: 'The service is temporarily unavailable. Please try again shortly.',
    }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
