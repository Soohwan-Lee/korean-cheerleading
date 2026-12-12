import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { MotionLibParseError, parseMotionLib } from '@kc/shared-domain';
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
 */
export async function GET() {
  const root = mediaRoot();
  try {
    const text = (await tryRead(path.join(root, 'motion-library.json'))) ?? (await tryRead(path.join(root, 'motion-library.provisional.json')));
    if (text === null) {
      return NextResponse.json(
        { error: '모션 라이브러리가 아직 없어요. 분석된 영상에서 실제 동작을 모아 만들어야 해요.', command: BUILD_COMMAND },
        { status: 404 },
      );
    }
    const library = parseMotionLib(JSON.parse(text));
    return NextResponse.json({ provisional: library.provisional === true, library }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    const message = error instanceof MotionLibParseError ? `모션 라이브러리 형식이 맞지 않아요: ${error.message}` : error instanceof Error ? error.message : '모션 라이브러리를 읽지 못했어요.';
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
