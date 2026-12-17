import { NextResponse } from 'next/server';
import { isValidGenJobId } from '@/lib/create/gen-params';
import { createGenQueue } from '@/lib/server/create-gen-runtime';

export const dynamic = 'force-dynamic';

/** Status of one learned-generator job: queued / running (with stage + progress) / done / failed (with log tail). */
export async function GET(_req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  if (!isValidGenJobId(jobId)) {
    return NextResponse.json({ error: '올바르지 않은 jobId예요.' }, { status: 400 });
  }
  const job = (await createGenQueue()).get(jobId);
  if (!job) {
    return NextResponse.json({ error: '작업을 찾지 못했어요.' }, { status: 404 });
  }
  return NextResponse.json(job, { headers: { 'cache-control': 'no-store' } });
}

/** Cancels a queued or running job spawned by this queue. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  if (!isValidGenJobId(jobId)) {
    return NextResponse.json({ error: '올바르지 않은 jobId예요.' }, { status: 400 });
  }
  const queue = await createGenQueue();
  if (!queue.cancel(jobId)) {
    const existing = queue.get(jobId);
    return NextResponse.json(
      { error: existing ? '이미 끝난 작업이에요.' : '작업을 찾지 못했어요.' },
      { status: existing ? 409 : 404 },
    );
  }
  return NextResponse.json(queue.get(jobId), { headers: { 'cache-control': 'no-store' } });
}
