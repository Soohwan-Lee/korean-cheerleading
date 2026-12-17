import { readFile } from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { GenRoutineParseError, parseGenRoutineV1 } from '@kc/shared-domain';
import { computePreviewCountTimes, isValidGenJobId } from '@/lib/create/gen-params';
import { createGenQueue, genResultFile } from '@/lib/server/create-gen-runtime';
import { readBeats } from '@/lib/server/songs';

export const dynamic = 'force-dynamic';

/** Serves validated `kc-gen-routine-v1` JSON from `<KC_MEDIA_ROOT>/posebench/gen/<jobId>/routine.json`. */
export async function GET(_req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  if (!isValidGenJobId(jobId)) {
    return NextResponse.json({ error: '올바르지 않은 jobId예요.' }, { status: 400 });
  }

  let file: string;
  try {
    file = genResultFile(jobId, 'routine.json');
  } catch {
    return NextResponse.json({ error: '올바르지 않은 jobId예요.' }, { status: 400 });
  }

  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return NextResponse.json({ error: 'routine.json을 찾지 못했어요.' }, { status: 404 });
    }
    return NextResponse.json({ error: 'routine.json을 읽지 못했어요.' }, { status: 500 });
  }

  try {
    const parsed = parseGenRoutineV1(JSON.parse(raw));
    if (!parsed.count_times) {
      try {
        const job = (await createGenQueue()).get(jobId);
        if (job?.params.songId) {
          const beats = await readBeats(job.params.songId);
          const timing = beats ? computePreviewCountTimes(beats.counts, parsed.bars) : null;
          if (timing) {
            parsed.count_times = timing.countTimes;
            parsed.count_end_time = timing.endTime;
          }
        }
      } catch {
        /* fallback: serve routine without count_times if song beats are unavailable */
      }
    }
    return NextResponse.json(parsed, { headers: { 'cache-control': 'private, max-age=3600' } });
  } catch (error) {
    const message =
      error instanceof GenRoutineParseError
        ? error.message
        : error instanceof Error
          ? error.message
          : 'routine.json 형식이 올바르지 않아요.';
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
