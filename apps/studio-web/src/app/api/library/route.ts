import { readLibrary } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await readLibrary(), { headers: { 'Cache-Control': 'no-store' } });
}
