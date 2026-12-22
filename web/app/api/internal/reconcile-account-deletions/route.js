import { timingSafeEqual } from 'node:crypto';
import { reconcileAccountDeletions } from '../../../../lib/account-deletions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function authorized(request) {
  const secret = process.env.CRON_SECRET || '';
  const supplied = request.headers.get('authorization') || '';
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(supplied);
  return secret.length >= 32 && actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function GET(request) {
  if (!authorized(request)) return Response.json({ detail: 'Not found.' }, { status: 404 });
  try {
    const result = await reconcileAccountDeletions();
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[cron] Account-deletion reconciliation failed.', {
      code: typeof error?.code === 'string' ? error.code : undefined,
      message: error instanceof Error ? error.message : 'Unknown error',
    });
    return Response.json({ detail: 'Account-deletion reconciliation could not complete.' }, { status: 503 });
  }
}
