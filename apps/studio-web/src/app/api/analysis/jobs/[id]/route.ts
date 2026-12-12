import { NextResponse } from 'next/server';
import { analysisQueue } from '@/lib/server/analysis-runtime';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const job = (await analysisQueue()).get((await params).id);
  return job ? NextResponse.json({ job }) : NextResponse.json({ error: '작업을 찾지 못했어요.' }, { status: 404 });
}

/** Cancels a queued or running job. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const queue = await analysisQueue();
  if (!queue.cancel(id)) return NextResponse.json({ error: queue.get(id) ? '이미 끝난 작업이에요.' : '작업을 찾지 못했어요.' }, { status: 404 });
  return NextResponse.json({ job: queue.get(id) });
}
