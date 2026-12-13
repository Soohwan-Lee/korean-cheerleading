import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { MotionLibParseError, MotionCurationParseError, applyCuration, parseMotionLib } from '@kc/shared-domain';
import { readCuration } from '@/lib/server/curation';
import { mediaRoot } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

const BUILD_COMMAND = 'node --experimental-strip-types packages/kc-gen/scripts/build-provisional-motionlib.ts';

async function tryRead(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Real-keypoint motion library (`kc-motion-lib-v1`): `$KC_MEDIA_ROOT/motion-library.json` from the analyzer when it
 * exists, otherwise the locally built `motion-library.provisional.json`. Both are derived from club videos and stay local.
 *
 * The human review (`motion-curation.json`) is applied before the library is served: rejected snippets are gone,
 * approved ones are flagged and relabelled ones sit under their new pose. `?curated=0` returns the library as built
 * (the review page needs every snippet, including the rejected ones, to be able to undo a decision).
 */
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get('curated') === '0';
  const root = mediaRoot();
  try {
    const text = (await tryRead(path.join(root, 'motion-library.json'))) ?? (await tryRead(path.join(root, 'motion-library.provisional.json')));
    if (text === null) {
      // "not built yet" is a normal state of a fresh install, not an error: 200, so the browser console stays quiet
      return NextResponse.json(
        { status: 'missing', reason: '모션 라이브러리가 아직 없어요. 분석된 영상에서 실제 동작을 모아 만들어야 해요.', command: BUILD_COMMAND },
        { headers: { 'cache-control': 'no-store' } },
      );
    }
    const built = parseMotionLib(JSON.parse(text));
    const curation = await readCuration();
    const library = raw ? built : applyCuration(built, curation);
    const reviewed = Object.keys(curation.snippets).length + curation.rules.length > 0;
    return NextResponse.json(
      { provisional: built.provisional === true, curated: !raw && reviewed, library },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    const message =
      error instanceof MotionCurationParseError
        ? `검수 파일(motion-curation.json) 형식이 맞지 않아요: ${error.message}`
        : error instanceof MotionLibParseError ? `모션 라이브러리 형식이 맞지 않아요: ${error.message}` : error instanceof Error ? error.message : '모션 라이브러리를 읽지 못했어요.';
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
