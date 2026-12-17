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
