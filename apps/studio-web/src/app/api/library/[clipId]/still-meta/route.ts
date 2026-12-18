import { NextResponse } from 'next/server';
import { getMemberStillMeta } from '@/lib/server/still-frame';

export const dynamic = 'force-dynamic';

/**
 * `GET /api/library/[clipId]/still-meta?t=<sec>&m=<member>&h=480&crop=full|upper&side=L|R`:
 * Exact frame timestamp, source-pixel crop, output JPEG dimensions, and normalised keypoints
 * matching `/api/library/[clipId]/still` for the same query parameters.
 */
export async function GET(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  const q = new URL(req.url).searchParams;
  const result = await getMemberStillMeta(clipId, q.get('t'), q.get('m'), q.get('h'), q.get('crop'), q.get('side'));
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(result.meta, {
    headers: {
      'Cache-Control': 'private, max-age=60',
    },
  });
}
