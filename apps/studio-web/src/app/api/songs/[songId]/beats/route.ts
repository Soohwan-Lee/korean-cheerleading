import { NextResponse } from 'next/server';
import { withCountOffset } from '@/lib/create/grid';
import { beatsCommand, findSong, readBeats, songFilePath, writeBeats } from '@/lib/server/songs';

export const dynamic = 'force-dynamic';

/** Beat grid produced by `kc-analyze audio` (same fields as `kc-analysis-v3.audio`); 404 + the command to run when missing. */
export async function GET(_req: Request, { params }: { params: Promise<{ songId: string }> }) {
  const { songId } = await params;
  const song = await findSong(songId);
  if (!song) return NextResponse.json({ error: '노래를 찾지 못했어요.' }, { status: 404 });
  try {
    const audio = await readBeats(songId);
    if (!audio) {
      return NextResponse.json(
        { error: '아직 박자 분석 결과가 없어요.', command: beatsCommand(songId, songFilePath(song)) },
        { status: 404 },
      );
    }
    return NextResponse.json({ songId, title: song.title, audio });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'beats.json을 읽지 못했어요.' }, { status: 422 });
  }
}

/** Moves which beat is count 1: body `{ "countOffset": 0..7 }`; the 8-count grid is rebuilt and saved. */
export async function PUT(req: Request, { params }: { params: Promise<{ songId: string }> }) {
  const { songId } = await params;
  const song = await findSong(songId);
  if (!song) return NextResponse.json({ error: '노래를 찾지 못했어요.' }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { countOffset?: unknown } | null;
  const offset = body?.countOffset;
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > 7) {
    return NextResponse.json({ error: 'countOffset은 0~7 정수여야 해요.' }, { status: 400 });
  }
  try {
    const current = await readBeats(songId);
    if (!current) return NextResponse.json({ error: '박자 분석 결과가 없어요.' }, { status: 404 });
    const next = withCountOffset(current, offset);
    await writeBeats(songId, next);
    return NextResponse.json({ songId, title: song.title, audio: next });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : '저장하지 못했어요.' }, { status: 500 });
  }
}
