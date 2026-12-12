import { NextResponse } from 'next/server';
import { beatsCommand, findSong, readBeats, songFilePath } from '@/lib/server/songs';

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
