import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-static';

export async function GET() {
  try {
    const html = await readFile(path.join(process.cwd(), 'public', 'index.html'));
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=0, must-revalidate',
      },
    });
  } catch {
    return Response.json({ detail: 'Kite frontend entry point is missing.' }, { status: 500 });
  }
}
