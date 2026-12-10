import announcements from '../../../../data/announcements.json';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(announcements, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
