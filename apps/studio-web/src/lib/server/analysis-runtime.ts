import { execFile } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseAnalysisV3 } from '@kc/shared-domain';
import { floorCliArgs } from '../analysis/floor-calib.ts';
import type { CorpusFile } from '../analysis/job-types.ts';
import { analyzerProject, uvBinary } from './analyzer';
import { AnalysisQueue, type JobInput, type PersistedJob, type Runner } from './analysis-queue.ts';
import { createJobsWriter, readJobsFile } from './job-store.ts';
import { LogTail } from './log-tail.ts';
import { killPid, killTree, pidExists, pidIsOurs, spawnTree } from './proc.ts';
import { clipDir, isValidClipId, libraryDir, mediaRoot } from './media';

export const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv']);
export const corpusDir = () => path.join(mediaRoot(), 'corpus');

function shellQuote(value: string): string {
  return `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
}

/** The same job as a terminal command (run from the repo root); `--flag=value` / `--` so ids starting with `-` are safe. */
export function analysisCommand(input: JobInput): string {
  if (input.kind === 'reapply') return ['uv run --project services/analyzer kc-analyze reapply', ...reapplyFlags(input).map(shellQuote), '--', shellQuote(input.clipId)].join(' ');
  const parts = ['uv run --project services/analyzer kc-analyze video', shellQuote(input.videoPath), `--clip-id=${shellQuote(input.clipId)}`, `--title=${shellQuote(input.title)}`];
  if (input.members) parts.push(`--members=${input.members}`);
  return parts.join(' ');
}

/** `--floor=…` flags of a reapply job (validated again here: a persisted job file is not trusted). */
function reapplyFlags(input: JobInput): string[] {
  return input.floor ? floorCliArgs(input.floor) : [];
}

export const jobsDir = () => path.join(mediaRoot(), 'jobs');
export const jobsFile = () => path.join(jobsDir(), 'jobs.json');

/** Arguments after `uv run --project <analyzer>` for a job. */
export function analyzerArgs(input: JobInput): string[] {
  if (input.kind === 'reapply') return ['kc-analyze', 'reapply', ...reapplyFlags(input), '--', input.clipId];
  const args = ['kc-analyze', 'video', input.videoPath, `--clip-id=${input.clipId}`, `--title=${input.title}`];
  if (input.members) args.push(`--members=${input.members}`);
  return args;
}

const NO_ANALYZER = 'services/analyzer 폴더를 찾지 못했어요. KC_ANALYZER_DIR 환경 변수로 위치를 알려 주세요.';

/**
 * Runs the analyzer with its output going to a log file (`jobs/<jobId>.log`) instead of a pipe: a pipe would break when
 * the server restarts and kill the analysis at its next print, a file keeps working and can be read again.
 */
const processRunner: Runner = {
  run(input, jobId, { onLine, onExit }) {
    const project = analyzerProject();
    const logFile = path.join(jobsDir(), `${jobId}.log`);
    if (!project) {
      queueMicrotask(() => onExit({ code: null, error: NO_ANALYZER }));
      return { pid: null, logFile: null, kill() {} };
    }
    mkdirSync(jobsDir(), { recursive: true });
    const fd = openSync(logFile, 'a');
    let child;
    try {
      child = spawnTree(uvBinary(), ['run', '--project', project, ...analyzerArgs(input)], {
        cwd: path.dirname(project),
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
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
      void tail.stop().then(() => onExit({ code: null, error: e.code === 'ENOENT' ? `실행 파일을 찾지 못했어요: ${uvBinary()}` : e.message }));
    });
    child.on('exit', (code) => {
      if (ended) return;
      ended = true;
      void tail.stop().then(() => onExit({ code }));
    });
    child.unref();
    return { pid: child.pid ?? null, logFile, kill: () => killTree(child) };
  },

  attach({ input, pid, logFile }, { onLine, onExit }) {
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
    const ours = pid ? pidIsOurs(pid, ['kc-analyze', input.clipId]) : Promise.resolve(false);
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

/** analysis.json of the clip parses as `kc-analysis-v3`, has frames, and was written after the job started. */
export async function verifyAnalysis(input: JobInput, since: number): Promise<void> {
  const file = path.join(clipDir(input.clipId), 'analysis.json');
  let analysis;
  try {
    const info = await stat(file);
    if (info.mtimeMs < since - 2000) throw new Error('분석 결과 파일이 이번 작업보다 오래됐어요');
    analysis = parseAnalysisV3(JSON.parse(await readFile(file, 'utf8')));
  } catch (e) {
    throw new Error(`분석은 끝났지만 결과 파일을 읽지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (input.kind === 'reapply' && input.floor) {
    const calibrated = analysis.floor?.method === 'manual-4pt';
    if (input.floor === 'auto' ? calibrated : !calibrated) throw new Error('다시 계산은 끝났지만 바닥 보정이 결과에 반영되지 않았어요.');
  }
  if (analysis.frames.length === 0) throw new Error('분석 결과에 프레임이 없어요. 영상에서 사람을 찾지 못했을 수 있어요.');
}

let typicalCache: { at: number; value: number } | null = null;
/** Median pose speed (frames/s) of earlier standard-quality runs on this machine (from `run.json`), else a conservative default. */
export async function typicalPoseFps(): Promise<number> {
  if (typicalCache && Date.now() - typicalCache.at < 60_000) return typicalCache.value;
  const speeds: number[] = [];
  try {
    for (const name of await readdir(libraryDir())) {
      if (!isValidClipId(name)) continue;
      try {
        const run = JSON.parse(await readFile(path.join(libraryDir(), name, 'run.json'), 'utf8')) as { params?: { quality?: string; tiles?: number; fps?: number }; timing?: { pipelineFps?: number } };
        const fps = run.timing?.pipelineFps;
        if (typeof fps === 'number' && fps > 0 && (run.params?.quality ?? 'standard') === 'standard' && (run.params?.tiles ?? 1) === 1) speeds.push(fps);
      } catch {
        /* no run.json */
      }
    }
  } catch {
    /* no library yet */
  }
  speeds.sort((a, b) => a - b);
  const value = speeds.length ? speeds[speeds.length >> 1] : 5;
  typicalCache = { at: Date.now(), value };
  return value;
}

// the queue needs the number synchronously; it is refreshed whenever the API lists jobs
let typicalNow = 5;
export async function refreshTypical(): Promise<void> {
  typicalNow = await typicalPoseFps();
}

const globalQueue = globalThis as unknown as { __kcAnalysisQueue?: Promise<AnalysisQueue> };

/**
 * The one queue of this server process (survives dev hot reloads). The first call reads `jobs/jobs.json`, re-attaches
 * to a job an earlier server run left running, and deletes logs nobody refers to.
 */
export function analysisQueue(): Promise<AnalysisQueue> {
  return (globalQueue.__kcAnalysisQueue ??= (async () => {
    const writer = createJobsWriter(jobsFile());
    const queue = new AnalysisQueue({
      runner: processRunner,
      verify: verifyAnalysis,
      command: analysisCommand,
      typicalPoseFps: () => typicalNow,
      save: (jobs) => writer.save(jobs),
      onDrop: (job) => {
        if (job.logFile) void rm(/*turbopackIgnore: true*/ job.logFile, { force: true });
      },
    });
    const persisted = await readJobsFile(jobsFile());
    queue.restore(persisted);
    await removeStaleLogs(persisted);
    return queue;
  })());
}

async function removeStaleLogs(kept: PersistedJob[]): Promise<void> {
  const used = new Set(kept.map((j) => (j.logFile ? path.basename(j.logFile) : '')));
  try {
    for (const name of await readdir(jobsDir())) if (name.endsWith('.log') && !used.has(name)) await rm(path.join(/*turbopackIgnore: true*/ jobsDir(), name), { force: true });
  } catch {
    /* no jobs folder yet */
  }
}

function ffprobeBinary(): string {
  return process.env.KC_FFPROBE || 'ffprobe';
}

export interface ProbeResult {
  durationSec: number;
  width: number;
  height: number;
}

/** Reads length and size of the first video stream; null when the file is not a video ffprobe understands. */
export function probeVideo(file: string): Promise<ProbeResult | null> {
  return new Promise((resolve) => {
    execFile(
      /*turbopackIgnore: true*/ ffprobeBinary(),
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file],
      { timeout: 20_000 },
      (error, stdout) => {
        if (error) return resolve(null);
        try {
          const data = JSON.parse(stdout) as { streams?: { width?: number; height?: number }[]; format?: { duration?: string } };
          const duration = Number(data.format?.duration);
          const s = data.streams?.[0];
          if (!s?.width || !s.height || !(duration > 0)) return resolve(null);
          resolve({ durationSec: duration, width: s.width, height: s.height });
        } catch {
          resolve(null);
        }
      },
    );
  });
}

export function ffprobeMissing(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(/*turbopackIgnore: true*/ ffprobeBinary(), ['-version'], { timeout: 10_000 }, (error) => resolve(Boolean(error)));
  });
}

async function readInfoTitle(stem: string): Promise<string | null> {
  try {
    const info = JSON.parse(await readFile(path.join(corpusDir(), `${stem}.info.json`), 'utf8')) as { title?: unknown };
    return typeof info.title === 'string' && info.title.trim() ? info.title.trim() : null;
  } catch {
    return null;
  }
}

/** Videos already sitting in `$KC_MEDIA_ROOT/corpus`, with whether a finished analysis exists for them. */
export async function listCorpus(): Promise<CorpusFile[]> {
  let names: string[];
  try {
    names = await readdir(corpusDir());
  } catch {
    return [];
  }
  const out: CorpusFile[] = [];
  for (const file of names.sort()) {
    const ext = path.extname(file).toLowerCase();
    if (!VIDEO_EXT.has(ext)) continue;
    const clipId = path.basename(file, path.extname(file));
    const full = path.join(corpusDir(), file);
    let bytes = 0;
    try {
      bytes = (await stat(full)).size;
    } catch {
      continue;
    }
    out.push({
      file,
      clipId,
      title: await readInfoTitle(clipId),
      bytes,
      analysed: isValidClipId(clipId) && existsSync(path.join(libraryDir(), clipId, 'analysis.json')),
    });
  }
  return out;
}
