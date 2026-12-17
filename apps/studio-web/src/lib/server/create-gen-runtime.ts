import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseGenRoutineV1 } from '@kc/shared-domain';
import { isValidGenJobId, type CreateGenJobState } from '../create/gen-params.ts';
import { uvBinary } from './analyzer';
import {
  CreateGenQueue,
  type CreateGenRunner,
  type PersistedCreateGenJob,
} from './create-gen-queue.ts';
import {
  buildGenerate4Spawn,
  parseSourcesTsv,
  resolveGenOutputDir,
  resolveGenResultFile,
  type GenResultArtifact,
  type RefConfig,
} from './create-gen-spawn.ts';
import { LogTail } from './log-tail.ts';
import { mediaRoot } from './media';
import { killPid, killTree, pidExists, pidIsOurs, spawnTree } from './proc.ts';

export { buildGenerate4Spawn, parseSourcesTsv, resolveGenOutputDir, resolveGenResultFile };
export type { GenResultArtifact, RefConfig };

const CREATE_JOBS_SCHEMA = 'kc-create-jobs-v1';

export const createJobsDir = () => path.join(mediaRoot(), 'jobs');
export const createJobsFile = () => path.join(createJobsDir(), 'create-jobs.json');
export const genRootDir = () => path.join(mediaRoot(), 'posebench', 'gen');
export const sourcesTsvPath = () => path.join(mediaRoot(), 'posebench', 'moves', 'sources.tsv');

/** `services/posebench` of this checkout: `KC_POSEBENCH_DIR`, else searched upwards from `process.cwd()`. */
export function posebenchProject(): string | null {
  const fromEnv = process.env.KC_POSEBENCH_DIR;
  if (fromEnv) return existsSync(path.join(fromEnv, 'pyproject.toml')) ? path.resolve(fromEnv) : null;
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'services', 'posebench');
    if (existsSync(path.join(candidate, 'pyproject.toml'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export function sam3dRepoDir(): string {
  return process.env.KC_SAM3D_DIR || path.join(mediaRoot(), 'third_party', 'sam-3d-body');
}

export function genOutputDir(jobId: string): string {
  return resolveGenOutputDir(genRootDir(), jobId);
}

export function genResultFile(jobId: string, name: GenResultArtifact): string {
  return resolveGenResultFile(genRootDir(), jobId, name);
}

/** Reads available reference windows and default reference from `KC_GEN_DEFAULT_REF` or runtime `sources.tsv`. */
export async function readRefConfig(): Promise<RefConfig> {
  let raw = '';
  try {
    raw = await readFile(sourcesTsvPath(), 'utf8');
  } catch {
    /* sources.tsv missing or unreadable */
  }
  return parseSourcesTsv(raw, process.env.KC_GEN_DEFAULT_REF);
}

const NO_POSEBENCH = 'services/posebench 폴더를 찾지 못했어요. KC_POSEBENCH_DIR 환경 변수로 위치를 알려 주세요.';

const processRunner: CreateGenRunner = {
  run(input, jobId, { onLine, onExit }) {
    const posebenchDir = posebenchProject();
    if (!posebenchDir) {
      queueMicrotask(() => onExit({ code: null, error: NO_POSEBENCH }));
      return { pid: null, logFile: null, kill() {} };
    }
    const sam3dDir = sam3dRepoDir();
    if (!existsSync(/*turbopackIgnore: true*/ sam3dDir)) {
      queueMicrotask(() => onExit({ code: null, error: `sam-3d-body 폴더를 찾지 못했어요: ${sam3dDir}` }));
      return { pid: null, logFile: null, kill() {} };
    }
    const spec = buildGenerate4Spawn(input, jobId, {
      posebenchDir,
      mediaRootDir: mediaRoot(),
      sam3dDir,
      uvCmd: uvBinary(),
    });
    const logFile = path.join(createJobsDir(), `create-${jobId}.log`);
    mkdirSync(createJobsDir(), { recursive: true });
    const fd = openSync(logFile, 'a');
    let child;
    try {
      child = spawnTree(spec.cmd, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        stdio: ['ignore', fd, fd],
      });
    } finally {
      closeSync(fd);
    }
    const tail = new LogTail(logFile, onLine);
    tail.start();
    let ended = false;
    child.on('error', (e: NodeJS.ErrnoException) => {
      if (ended) return;
      ended = true;
      void tail
        .stop()
        .then(() =>
          onExit({ code: null, error: e.code === 'ENOENT' ? `실행 파일을 찾지 못했어요: ${spec.cmd}` : e.message }),
        );
    });
    child.on('exit', (code) => {
      if (ended) return;
      ended = true;
      void tail.stop().then(() => onExit({ code }));
    });
    child.unref();
    return { pid: child.pid ?? null, logFile, kill: () => killTree(child) };
  },

  attach({ jobId, pid, logFile }, { onLine, onExit }) {
    const tail = logFile ? new LogTail(logFile, onLine) : null;
    tail?.start();
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const finish = () => {
      if (stopped) return;
      stopped = true;
      if (timer) clearInterval(timer);
      void (tail?.stop() ?? Promise.resolve()).then(() => onExit({ code: null, unknown: true }));
    };
    const ours = pid ? pidIsOurs(pid, ['generate4.py', jobId]) : Promise.resolve(false);
    let verified = false;
    void ours.then((yes) => {
      if (!yes || !pid) return finish();
      verified = true;
      timer = setInterval(() => {
        if (!pidExists(pid)) finish();
      }, 1000);
      timer.unref?.();
    });
    return {
      pid,
      logFile,
      kill() {
        if (pid && verified && !stopped) killPid(pid, () => pidExists(pid));
      },
    };
  },
};

/** Verifies `preview.mp4`, `routine.json` (via `parseGenRoutineV1`), and `sheet.txt` exist and are fresh. */
export async function verifyGenOutput(jobId: string, since: number): Promise<void> {
  const previewPath = genResultFile(jobId, 'preview.mp4');
  const routinePath = genResultFile(jobId, 'routine.json');
  const sheetPath = genResultFile(jobId, 'sheet.txt');

  try {
    const pStat = await stat(previewPath);
    if (!pStat.isFile() || pStat.size <= 0) throw new Error('preview.mp4가 비어 있어요');
    if (pStat.mtimeMs < since - 2000) throw new Error('preview.mp4가 이번 작업보다 오래됐어요');
  } catch (e) {
    throw new Error(`미리보기 영상을 확인하지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    const sStat = await stat(sheetPath);
    if (!sStat.isFile()) throw new Error('sheet.txt가 없어요');
  } catch (e) {
    throw new Error(`안무 시트를 확인하지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    const rStat = await stat(routinePath);
    if (rStat.mtimeMs < since - 2000) throw new Error('routine.json이 이번 작업보다 오래됐어요');
    parseGenRoutineV1(JSON.parse(await readFile(routinePath, 'utf8')));
  } catch (e) {
    throw new Error(`routine.json 검증에 실패했어요: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const VALID_STATES: CreateGenJobState[] = ['queued', 'running', 'done', 'failed', 'cancelled', 'interrupted'];

function isPersistedCreateJob(value: unknown): value is PersistedCreateGenJob {
  if (!value || typeof value !== 'object') return false;
  const j = value as Record<string, unknown>;
  const input = j.input as Record<string, unknown> | undefined;
  return (
    typeof j.id === 'string' &&
    isValidGenJobId(j.id) &&
    typeof j.state === 'string' &&
    VALID_STATES.includes(j.state as CreateGenJobState) &&
    typeof j.createdAt === 'number' &&
    !!input &&
    typeof input.songId === 'string' &&
    typeof input.audioJsonPath === 'string' &&
    !!j.progress &&
    typeof j.progress === 'object' &&
    Array.isArray(j.tail)
  );
}

async function readCreateJobsFile(file: string): Promise<PersistedCreateGenJob[]> {
  try {
    const data = JSON.parse(await readFile(file, 'utf8')) as { schema?: unknown; jobs?: unknown };
    if (data.schema !== CREATE_JOBS_SCHEMA || !Array.isArray(data.jobs)) return [];
    return data.jobs.filter(isPersistedCreateJob);
  } catch {
    return [];
  }
}

function createPersister(file: string) {
  let pending: PersistedCreateGenJob[] | null = null;
  let running: Promise<void> | null = null;
  const drain = async () => {
    while (pending) {
      const jobs = pending;
      pending = null;
      try {
        await mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify({ schema: CREATE_JOBS_SCHEMA, jobs }, null, 1) + '\n');
        await rename(tmp, file);
      } catch {
        /* ignore persistence failure */
      }
    }
    running = null;
  };
  return {
    save(jobs: PersistedCreateGenJob[]) {
      pending = jobs;
      running ??= drain();
    },
  };
}

async function removeStaleCreateLogs(kept: PersistedCreateGenJob[]): Promise<void> {
  const used = new Set(kept.map((j) => (j.logFile ? path.basename(j.logFile) : '')));
  try {
    for (const name of await readdir(createJobsDir())) {
      if (name.startsWith('create-') && name.endsWith('.log') && !used.has(name)) {
        await rm(path.join(/*turbopackIgnore: true*/ createJobsDir(), name), { force: true });
      }
    }
  } catch {
    /* ignore */
  }
}

const globalCreateQueue = globalThis as unknown as { __kcCreateGenQueue?: Promise<CreateGenQueue> };

/** Singleton serial GPU queue for `generate4.py` runs (survives Next.js dev hot reload). */
export function createGenQueue(): Promise<CreateGenQueue> {
  return (globalCreateQueue.__kcCreateGenQueue ??= (async () => {
    const writer = createPersister(createJobsFile());
    const queue = new CreateGenQueue({
      runner: processRunner,
      verify: verifyGenOutput,
      save: (jobs) => writer.save(jobs),
      onDrop: (job) => {
        if (job.logFile) void rm(/*turbopackIgnore: true*/ job.logFile, { force: true });
      },
    });
    const persisted = await readCreateJobsFile(createJobsFile());
    queue.restore(persisted);
    await removeStaleCreateLogs(persisted);
    return queue;
  })());
}
