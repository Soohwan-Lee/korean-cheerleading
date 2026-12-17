import { NextResponse } from 'next/server';
import {
  GenParamError,
  checkBeatsBarRange,
  parseCreateJobParams,
} from '@/lib/create/gen-params';
import { DuplicateCreateGenJobError } from '@/lib/server/create-gen-queue';
import { createGenQueue, readRefConfig } from '@/lib/server/create-gen-runtime';
import { beatsPath, findSong, readBeats, songFilePath } from '@/lib/server/songs';

export const dynamic = 'force-dynamic';

/** Lists queued, running, and recent learned-generator jobs plus runtime reference options. */
export async function GET() {
  const [queue, refConfig] = await Promise.all([createGenQueue(), readRefConfig()]);
  return NextResponse.json(
    { jobs: queue.list(), defaultRef: refConfig.defaultRef, refs: refConfig.refs },
    { headers: { 'cache-control': 'no-store' } },
  );
}

/**
 * Queues one `services/posebench/generate4.py --writer learned` run (serialised one at a time on GPU).
 * Body: `{ songId, startBar?, bars?, members?, seed?, ref?, style? }` (`style`: `classic` | `phrase`).
 */
export async function POST(req: Request) {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json({ error: '요청 본문이 JSON이 아니에요.' }, { status: 400 });
  }

  try {
    const params = parseCreateJobParams(rawBody);
    const song = await findSong(params.songId);
    if (!song) {
      return NextResponse.json({ error: '노래를 찾지 못했어요.' }, { status: 404 });
    }

    const beats = await readBeats(params.songId);
    if (!beats) {
      return NextResponse.json(
        { error: '박자 분석 결과가 없어요. 먼저 노래의 박자를 분석해 주세요.' },
        { status: 400 },
      );
    }

    const { matchedBars, firstBeatSec } = checkBeatsBarRange(beats.counts, params.startBar, params.bars);

    const refConfig = await readRefConfig();
    const resolvedRef = params.ref ?? refConfig.defaultRef;
    if (params.ref && refConfig.refs.length > 0) {
      const requestedWindow = params.ref.split(':')[0];
      if (!refConfig.refs.some((r) => r.window === requestedWindow)) {
        return NextResponse.json(
          { error: `알 수 없는 ref 윈도우예요: ${requestedWindow}` },
          { status: 400 },
        );
      }
    }

    const queue = await createGenQueue();
    const job = queue.enqueue({
      songId: song.songId,
      songTitle: song.title,
      audioJsonPath: beatsPath(song.songId),
      // generate4.py runs `ffmpeg -ss (firstBeat - 0.3) -i <video>`; omit audio mux only if t0 would be negative.
      audioFilePath: firstBeatSec >= 0.3 ? songFilePath(song) : null,
      startBar: matchedBars[0],
      bars: matchedBars.length,
      members: params.members,
      seed: params.seed,
      ref: resolvedRef,
      style: params.style,
    });

    return NextResponse.json(
      { jobId: job.jobId, job },
      { status: 202, headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    if (error instanceof GenParamError) {
      return NextResponse.json({ error: error.message, field: error.field }, { status: error.status });
    }
    if (error instanceof DuplicateCreateGenJobError) {
      return NextResponse.json({ error: error.message, jobId: error.jobId }, { status: 409 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '생성 작업을 시작하지 못했어요.' },
      { status: 500 },
    );
  }
}
