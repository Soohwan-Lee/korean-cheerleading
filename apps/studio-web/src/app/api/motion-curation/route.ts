import { NextResponse } from 'next/server';
import { MotionCurationParseError, parseMotionCuration } from '@kc/shared-domain';
import { readCuration, writeCuration } from '@/lib/server/curation';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' };

/** The saved review of the motion-library snippets (`kc-motion-curation-v1`); empty when nothing was reviewed yet. */
export async function GET() {
  try {
    return NextResponse.json({ curation: await readCuration() }, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof MotionCurationParseError ? `검수 파일 형식이 맞지 않아요: ${error.message}` : '검수 파일을 읽지 못했어요.';
    return NextResponse.json({ error: message }, { status: 422 });
  }
}

/** Replaces the review with the posted document (the client sends the whole thing; last write wins). */
export async function PUT(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '요청 본문이 JSON이 아니에요.' }, { status: 400 });
  }
  try {
    const curation = parseMotionCuration((body as { curation?: unknown } | null)?.curation ?? body);
    return NextResponse.json({ curation: await writeCuration(curation) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof MotionCurationParseError) return NextResponse.json({ error: `검수 내용이 올바르지 않아요: ${error.message}` }, { status: 422 });
    return NextResponse.json({ error: '검수 내용을 저장하지 못했어요.' }, { status: 500 });
  }
}
