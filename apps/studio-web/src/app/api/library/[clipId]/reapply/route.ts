import { NextResponse } from 'next/server';
import { parseFloorRequest } from '@/lib/analysis/floor-calib';
import { enqueueReapply } from '@/lib/server/analysis-start';
import { refreshTypical } from '@/lib/server/analysis-runtime';
import { UploadError } from '@/lib/server/upload';

export const dynamic = 'force-dynamic';

/**
 * Queues `kc-analyze reapply <clipId>` (ids.json -> judgements) behind whatever is running; poll `/api/analysis/jobs/<id>`.
 * Optional JSON body `{ floor: { points: [[x,y]×4], stageW, stageD } | 'auto' }` also sets (or clears) the stage floor calibration.
 */
export async function POST(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  try {
    let floor;
    const text = await req.text();
    if (text.trim()) {
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return NextResponse.json({ error: '요청 본문이 JSON이 아니에요.' }, { status: 400 });
      }
      try {
        floor = parseFloorRequest(body);
      } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : '바닥 보정 값이 올바르지 않아요.' }, { status: 400 });
      }
    }
    await refreshTypical();
    return NextResponse.json({ job: await enqueueReapply(clipId, floor) }, { status: 202 });
  } catch (error) {
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : '다시 계산하지 못했어요.' }, { status: 500 });
  }
}
