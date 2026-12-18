import { readFile } from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { getMemberStill } from '@/lib/server/still-frame';

export const dynamic = 'force-dynamic';

/**
 * `GET /api/library/[clipId]/still?t=<sec>&m=<member>&h=480&crop=full|upper&side=L|R`:
 * Sharp native-resolution portrait JPEG of one member around time `t`, cached under
 * `$KC_MEDIA_ROOT/library/<clipId>/stills/`.
 */
export async function GET(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  const q = new URL(req.url).searchParams;
  const result = await getMemberStill(clipId, q.get('t'), q.get('m'), q.get('h'), q.get('crop'), q.get('side'));
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  const bytes = await readFile(result.file);
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'private, max-age=60',
    },
  });
}
