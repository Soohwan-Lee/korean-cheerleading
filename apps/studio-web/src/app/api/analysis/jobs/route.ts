import path from 'node:path';
import { NextResponse } from 'next/server';
import { analysisQueue, corpusDir, refreshTypical } from '@/lib/server/analysis-runtime';
import { clipTaken, enqueueVideo, parseMembers, videoExtOk } from '@/lib/server/analysis-start';
import { clipIdFromFileName, UploadError, uniqueId } from '@/lib/server/upload';
import { isValidClipId } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

/** All analysis jobs: the running one, the queue, and recent results. */
export async function GET() {
  await refreshTypical();
  return NextResponse.json({ jobs: (await analysisQueue()).list() }, { headers: { 'cache-control': 'no-store' } });
}

/** Queues `kc-analyze video` for a video that is already in the corpus folder: `{ file, clipId?, title?, members? }`. */
export async function POST(req: Request) {
  let body: { file?: unknown; clipId?: unknown; title?: unknown; members?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '요청 본문이 JSON이 아니에요.' }, { status: 400 });
  }
  try {
    const file = typeof body.file === 'string' ? body.file : '';
    if (!file || file !== path.basename(file) || !videoExtOk(file)) throw new UploadError(400, '코퍼스 폴더 안의 영상 파일 이름이 필요해요.');
    const stem = path.basename(file, path.extname(file));
    const clipId = typeof body.clipId === 'string' && body.clipId.trim() ? body.clipId.trim() : isValidClipId(stem) ? stem : uniqueId(clipIdFromFileName(file), clipTaken);
    await refreshTypical();
    const job = await enqueueVideo({
      videoPath: path.join(corpusDir(), file),
      clipId,
      title: typeof body.title === 'string' ? body.title : null,
      members: parseMembers(body.members),
    });
    return NextResponse.json({ job }, { status: 202 });
  } catch (error) {
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : '분석을 시작하지 못했어요.' }, { status: 500 });
  }
}
