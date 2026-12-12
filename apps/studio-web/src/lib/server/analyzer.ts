import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JobRegistry, type JobStatus } from './jobs-core';
import { beatsPath, songFilePath, songsDir, type SongEntry } from './songs';
import { parseBeats } from './songs-core';

const globalJobs = globalThis as unknown as { __kcJobs?: JobRegistry };
/** One registry per server process (survives dev hot reloads). */
export const jobs = (globalJobs.__kcJobs ??= new JobRegistry());

/** `services/analyzer` of this checkout: `KC_ANALYZER_DIR`, else searched upwards from the working directory. */
export function analyzerProject(): string | null {
  const fromEnv = process.env.KC_ANALYZER_DIR;
  if (fromEnv) return existsSync(path.join(fromEnv, 'pyproject.toml')) ? path.resolve(fromEnv) : null;
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'services', 'analyzer');
    if (existsSync(path.join(candidate, 'pyproject.toml'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** `uv` executable: `KC_UV`, else the default user install location, else whatever is on PATH. */
export function uvBinary(): string {
  if (process.env.KC_UV) return process.env.KC_UV;
  const local = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'uv.exe' : 'uv');
  return existsSync(local) ? local : 'uv';
}

export const jobKey = (songId: string) => `beats:${songId}`;

export function beatsJobStatus(songId: string): JobStatus | null {
  return jobs.get(jobKey(songId));
}

/** Starts `uv run --project services/analyzer kc-analyze audio <song> --out <tmp>`; the result is validated before it replaces beats.json. */
export async function startBeatsJob(song: SongEntry): Promise<JobStatus> {
  const project = analyzerProject();
  if (!project) {
    throw new Error('services/analyzer 폴더를 찾지 못했어요. KC_ANALYZER_DIR 환경 변수로 위치를 알려 주세요.');
  }
  const target = beatsPath(song.songId);
  const tmp = path.join(path.dirname(target), `beats.${process.pid}.tmp.json`);
  await mkdir(path.dirname(target), { recursive: true });
  return jobs.start(jobKey(song.songId), {
    cmd: uvBinary(),
    args: ['run', '--project', project, 'kc-analyze', 'audio', songFilePath(song), '--out', tmp],
    cwd: path.dirname(project),
    timeoutMs: 15 * 60 * 1000,
    onSuccess: async () => {
      try {
        const parsed = parseBeats(JSON.parse(await readFile(tmp, 'utf8')));
        if (parsed.counts.length < 8) throw new Error('박자를 거의 찾지 못했어요. 음원이 너무 짧거나 박자가 불분명해요.');
        await rename(tmp, target);
      } finally {
        await rm(tmp, { force: true });
      }
    },
  });
}
