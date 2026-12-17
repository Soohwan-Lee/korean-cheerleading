import path from 'node:path';
import { isValidGenJobId, isValidRefSpec } from '../create/gen-params.ts';
import type { CreateGenInput } from './create-gen-queue.ts';

export type GenResultArtifact = 'preview.mp4' | 'routine.json' | 'sheet.txt';

export interface RefOption {
  spec: string;
  window: string;
  member: number | null;
  style: string | null;
}

export interface RefConfig {
  defaultRef: string | null;
  refs: RefOption[];
}

export interface Generate4SpawnSpec {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/** Resolves `<genRoot>/<jobId>` with strict ID validation and directory-containment check. */
export function resolveGenOutputDir(genRoot: string, jobId: string): string {
  if (!isValidGenJobId(jobId)) throw new Error('invalid generation job id');
  const root = path.resolve(genRoot);
  const dir = path.resolve(root, jobId);
  if (path.dirname(dir) !== root) throw new Error('invalid generation job id');
  return dir;
}

/** Resolves one of the allowed output artifacts inside `<genRoot>/<jobId>/`. */
export function resolveGenResultFile(genRoot: string, jobId: string, name: GenResultArtifact): string {
  const dir = resolveGenOutputDir(genRoot, jobId);
  const file = path.resolve(dir, name);
  if (path.dirname(file) !== dir) throw new Error('invalid generation result file');
  return file;
}

const QUEUE_JOB_ID_RE = /^gen-[0-9a-z]{7,12}-[0-9a-z]{1,8}$/;
const OUT_FLAG_RE = /(?:^|[\s"'])--out(?:\s+|=)["']?([A-Za-z0-9][A-Za-z0-9_-]{0,80})(?:["']|\s|$)/;

/** Extracts the `--out` argument from a process command line containing `generate4.py`, or `null`. */
export function extractGenerate4OutArg(commandLine: string): string | null {
  if (!/generate4\.py(?:["'\s]|$)/i.test(commandLine)) return null;
  const m = OUT_FLAG_RE.exec(commandLine);
  return m ? m[1] : null;
}

/** True iff `commandLine` is a `generate4.py` invocation whose `--out` equals `jobId`. */
export function commandMatchesGenJob(commandLine: string, jobId: string): boolean {
  if (!isValidGenJobId(jobId)) return false;
  return extractGenerate4OutArg(commandLine) === jobId;
}

/**
 * True iff `commandLine` is a `generate4.py` process belonging to this queue: either its `--out` matches a known
 * job ID in the queue or follows the queue's generated `gen-<timestamp36>-<seq36>` naming format.
 * External manual CLI runs (e.g. `--out gen75`, `--out gen4-s1`) return `false`.
 */
export function isQueueGenerate4Command(commandLine: string, knownJobIds: Iterable<string> = []): boolean {
  const outName = extractGenerate4OutArg(commandLine);
  if (!outName) return false;
  for (const id of knownJobIds) {
    if (id === outName) return true;
  }
  return QUEUE_JOB_ID_RE.test(outName);
}

/** Parses `posebench/moves/sources.tsv` text into available reference options and default ref (`style === "base"` with ref member). */
export function parseSourcesTsv(raw: string, envDefaultRef?: string): RefConfig {
  const refs: RefOption[] = [];
  let tsvDefault: string | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cols = line.replace(/\r$/, '').split('\t');
    const win = (cols[0] ?? '').trim();
    if (!win || !isValidRefSpec(win)) continue;
    const style = (cols[4] ?? '').trim() || null;
    const refNum = Number.parseInt((cols[5] ?? '').trim(), 10);
    const member = Number.isInteger(refNum) && refNum > 0 ? refNum : null;
    const spec = member ? `${win}:${member}` : win;
    if (!isValidRefSpec(spec)) continue;
    refs.push({ spec, window: win, member, style });
    if (!tsvDefault && style === 'base' && member !== null) {
      tsvDefault = spec;
    }
  }
  const envRef = envDefaultRef?.trim() ?? '';
  const defaultRef = envRef && isValidRefSpec(envRef) ? envRef : tsvDefault;
  return { defaultRef, refs };
}

/**
 * Builds the `uv run --group sam3d python generate4.py ...` spawn spec as an argument array (never a shell string).
 * Output directory name is strictly derived from `jobId`.
 */
export function buildGenerate4Spawn(
  input: CreateGenInput,
  jobId: string,
  opts: {
    posebenchDir: string;
    mediaRootDir: string;
    sam3dDir: string;
    uvCmd: string;
    baseEnv?: NodeJS.ProcessEnv;
  },
): Generate4SpawnSpec {
  if (!isValidGenJobId(jobId)) throw new Error('invalid generation job id');
  if (input.ref !== null && !isValidRefSpec(input.ref)) throw new Error('invalid ref');

  const scriptPath = path.join(opts.posebenchDir, 'generate4.py');
  const args: string[] = [
    'run',
    '--project',
    opts.posebenchDir,
    '--group',
    'sam3d',
    'python',
    scriptPath,
    input.audioJsonPath,
    '--writer',
    'learned',
    '--start-bar',
    String(input.startBar),
    '--bars',
    String(input.bars),
    '--members',
    String(input.members),
    '--seed',
    String(input.seed),
  ];
  if (input.ref) {
    args.push(`--ref=${input.ref}`);
  }
  if (input.style === 'phrase') {
    args.push('--phrase-first');
  }
  if (input.audioFilePath) {
    args.push('--video', input.audioFilePath);
  }
  args.push('--out', jobId);

  const baseEnv = opts.baseEnv ?? process.env;
  const existingPythonPath = baseEnv.PYTHONPATH;
  const pythonPath = existingPythonPath
    ? `${opts.sam3dDir}${path.delimiter}${existingPythonPath}`
    : opts.sam3dDir;

  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    KC_MEDIA_ROOT: opts.mediaRootDir,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUNBUFFERED: '1',
    PYTHONPATH: pythonPath,
  };

  if (input.ref) {
    const windowPart = input.ref.split(':')[0] ?? '';
    const fpsMatch = /_f(\d+(?:\.\d+)?)$/.exec(windowPart);
    if (fpsMatch) env.KC_FPS = fpsMatch[1];
  }

  return {
    cmd: opts.uvCmd,
    args,
    cwd: opts.posebenchDir,
    env,
  };
}
