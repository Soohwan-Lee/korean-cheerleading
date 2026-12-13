import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { analyzerProject } from '@/lib/server/analyzer';
import { mediaRoot } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

const SCRIPT = path.join('packages', 'kc-gen', 'scripts', 'build-provisional-motionlib.ts');

/**
 * "Make the real-motion library" without a terminal: runs the same script as the documented command
 * (`build-provisional-motionlib.ts`) over the analysed clips of this computer. Refuses to overwrite an existing library
 * (the script would replace it, curation included) and removes an empty result so the page keeps saying "missing".
 */
export async function POST() {
  const root = mediaRoot();
  const provisional = path.join(root, 'motion-library.provisional.json');
  if (existsSync(path.join(root, 'motion-library.json')) || existsSync(provisional)) {
    return NextResponse.json({ error: '모션 라이브러리가 이미 있어요. 새로고침해 주세요.' }, { status: 409 });
  }
  const project = analyzerProject();
  const repo = project ? path.resolve(project, '..', '..') : null;
  if (!repo || !existsSync(path.join(repo, SCRIPT))) {
    return NextResponse.json({ error: '저장소 폴더를 찾지 못했어요. KC_ANALYZER_DIR 환경 변수로 services/analyzer 위치를 알려 주세요.' }, { status: 500 });
  }
  const run = await new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, ['--experimental-strip-types', SCRIPT], { cwd: repo, env: { ...process.env, KC_MEDIA_ROOT: root }, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: !error, stdout, stderr });
    });
  });
  if (!run.ok) return NextResponse.json({ error: '동작 라이브러리를 만들지 못했어요. 터미널 명령으로 다시 시도해 보세요.', detail: run.stderr.slice(-600) }, { status: 500 });
  const summary = run.stdout.split('\n').find((l) => l.startsWith('{"clips"'));
  let windows = 0;
  let clips = 0;
  try {
    const parsed = JSON.parse(summary ?? '{}') as { clips?: number; windows?: number };
    windows = parsed.windows ?? 0;
    clips = parsed.clips ?? 0;
  } catch {
    /* keep zeros */
  }
  if (windows === 0) {
    await rm(provisional, { force: true });
    return NextResponse.json(
      { error: '쓸 수 있는 동작을 찾지 못했어요. 박자가 잘 측정된 영상(노래 소리가 들어 있고 사람이 잘 보이는 영상)을 분석한 뒤 다시 해 주세요.' },
      { status: 422 },
    );
  }
  return NextResponse.json({ ok: true, clips, windows });
}
