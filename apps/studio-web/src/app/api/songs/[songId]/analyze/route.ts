import { NextResponse } from 'next/server';
import { beatsJobStatus, startBeatsJob } from '@/lib/server/analyzer';
import { beatsCommand, findSong, readBeats, songFilePath } from '@/lib/server/songs';

export const dynamic = 'force-dynamic';

async function payload(songId: string) {
  const song = await findSong(songId);
  if (!song) return null;
  const job = beatsJobStatus(songId);
  const now = Date.now();
  return {
    songId,
    hasBeats: (await readBeats(songId).catch(() => null)) !== null,
    state: job?.state ?? 'idle',
    elapsedMs: job ? (job.finishedAt ?? now) - job.startedAt : 0,
    tail: job?.tail ?? [],
    error: job?.error ?? null,
    command: beatsCommand(songId, songFilePath(song)),
  };
}

/** Status of the background `kc-analyze audio` job for this song. */
export async function GET(_req: Request, { params }: { params: Promise<{ songId: string }> }) {
  const { songId } = await params;
  const body = await payload(songId);
  return body ? NextResponse.json(body) : NextResponse.json({ error: '노래를 찾지 못했어요.' }, { status: 404 });
}

/** Starts the job (no-op while one is already running for this song). */
export async function POST(_req: Request, { params }: { params: Promise<{ songId: string }> }) {
  const { songId } = await params;
  const song = await findSong(songId);
  if (!song) return NextResponse.json({ error: '노래를 찾지 못했어요.' }, { status: 404 });
  try {
    await startBeatsJob(song);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : '분석을 시작하지 못했어요.' }, { status: 500 });
  }
  return NextResponse.json(await payload(songId), { status: 202 });
}
