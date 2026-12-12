import { NextResponse } from 'next/server';
import { enqueueReapply } from '@/lib/server/analysis-start';
import { refreshTypical } from '@/lib/server/analysis-runtime';
import { UploadError } from '@/lib/server/upload';

export const dynamic = 'force-dynamic';

/** Queues `kc-analyze reapply <clipId>` (ids.json -> judgements) behind whatever is running; poll `/api/analysis/jobs/<id>`. */
export async function POST(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  try {
    await refreshTypical();
    return NextResponse.json({ job: await enqueueReapply(clipId) }, { status: 202 });
  } catch (error) {
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : '다시 계산하지 못했어요.' }, { status: 500 });
  }
}
