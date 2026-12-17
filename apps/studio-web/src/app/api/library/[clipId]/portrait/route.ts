import { readFile } from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { getMemberPortrait } from '@/lib/server/still-frame';

export const dynamic = 'force-dynamic';

/**
 * `GET /api/library/[clipId]/portrait?m=<member>[&h=480]`:
 * One clear front-facing held-count portrait JPEG of a member for the member picker,
 * cached under `$KC_MEDIA_ROOT/library/<clipId>/stills/`.
 */
export async function GET(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  const q = new URL(req.url).searchParams;
  const result = await getMemberPortrait(clipId, q.get('m'), q.get('h'));
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  const bytes = await readFile(result.file);
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'private, max-age=2592000',
    },
  });
}
