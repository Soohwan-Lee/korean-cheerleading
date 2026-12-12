import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseAnalysisV3 } from '@kc/shared-domain';
import type { CorpusFile } from '../analysis/job-types';
import { analyzerProject, uvBinary } from './analyzer';
import { AnalysisQueue, type JobInput, type Runner } from './analysis-queue';
import { lineSplitter } from './lines';
import { killTree, spawnTree } from './proc';
import { clipDir, isValidClipId, libraryDir, mediaRoot } from './media';

export const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv']);
export const corpusDir = () => path.join(mediaRoot(), 'corpus');

function shellQuote(value: string): string {
  return `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
}

/** The same analysis as a terminal command (run from the repo root); `--flag=value` so ids starting with `-` are safe. */
export function analysisCommand(input: JobInput): string {
  const parts = ['uv run --project services/analyzer kc-analyze video', shellQuote(input.videoPath), `--clip-id=${shellQuote(input.clipId)}`, `--title=${shellQuote(input.title)}`];
  if (input.members) parts.push(`--members=${input.members}`);
  return parts.join(' ');
}

const processRunner: Runner = {
  run(input, { onLine, onExit }) {
    const project = analyzerProject();
    if (!project) {
      queueMicrotask(() => onExit({ code: null, error: 'services/analyzer 폴더를 찾지 못했어요. KC_ANALYZER_DIR 환경 변수로 위치를 알려 주세요.' }));
      return { kill() {} };
    }
    const args = ['run', '--project', project, 'kc-analyze', 'video', input.videoPath, `--clip-id=${input.clipId}`, `--title=${input.title}`];
    if (input.members) args.push(`--members=${input.members}`);
    const child = spawnTree(uvBinary(), args, { cwd: path.dirname(project), env: { ...process.env, PYTHONUNBUFFERED: '1' } });
    const out = lineSplitter(onLine);
    const err = lineSplitter(onLine);
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    let ended = false;
    child.on('error', (e: NodeJS.ErrnoException) => {
      if (ended) return;
      ended = true;
      onExit({ code: null, error: e.code === 'ENOENT' ? `실행 파일을 찾지 못했어요: ${uvBinary()}` : e.message });
    });
    child.on('close', (code) => {
      out.flush();
      err.flush();
      if (ended) return;
      ended = true;
      onExit({ code });
    });
    return { kill: () => killTree(child) };
  },
};

/** analysis.json of the clip exists, parses as `kc-analysis-v3`, and has frames. */
export async function verifyAnalysis(input: JobInput): Promise<void> {
  const file = path.join(clipDir(input.clipId), 'analysis.json');
  let analysis;
  try {
    analysis = parseAnalysisV3(JSON.parse(await readFile(file, 'utf8')));
  } catch (e) {
    throw new Error(`분석은 끝났지만 결과 파일을 읽지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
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

const globalQueue = globalThis as unknown as { __kcAnalysisQueue?: AnalysisQueue };
/** One queue per server process (survives dev hot reloads). */
export function analysisQueue(): AnalysisQueue {
  return (globalQueue.__kcAnalysisQueue ??= new AnalysisQueue({ runner: processRunner, verify: verifyAnalysis, command: analysisCommand, typicalPoseFps: () => typicalNow }));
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
