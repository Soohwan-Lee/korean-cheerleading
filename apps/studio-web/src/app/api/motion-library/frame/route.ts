import { readFile } from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { snippetFrame } from '@/lib/server/snippet-frame';

export const dynamic = 'force-dynamic';

/**
 * `GET /api/motion-library/frame?clip=<clipId>&member=<memberId>&t=<seconds>`: a cropped jpeg of that member in the
 * source video at time `t` (ffmpeg seek + crop, cached under the local media root). Faces are visible here, so this
 * is for the local review page only.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const result = await snippetFrame(q.get('clip') ?? '', q.get('member') ?? '', Number(q.get('t')));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  const bytes = await readFile(result.file);
  return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' } });
}
