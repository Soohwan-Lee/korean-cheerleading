import { isValidSongId } from '../server/songs-core.ts';

export const GEN_START_BAR_MIN = 0;
export const GEN_START_BAR_MAX = 500;
export const GEN_START_BAR_DEFAULT = 2;

export const GEN_BARS_MIN = 1;
export const GEN_BARS_MAX = 16;
export const GEN_BARS_DEFAULT = 8;

export const GEN_MEMBERS_MIN = 2;
export const GEN_MEMBERS_MAX = 12;
export const GEN_MEMBERS_DEFAULT = 5;

export const GEN_SEED_MIN = 0;
export const GEN_SEED_MAX = 2_147_483_647;
export const GEN_SEED_DEFAULT = 1;

/**
 * How the generator builds the routine: `classic` (count-by-count, the default) or `phrase`
 * (`generate4.py --phrase-first`: whole real 4-count phrases; experimental until a human check).
 */
export type GenStyle = 'classic' | 'phrase';
export const GEN_STYLES: readonly GenStyle[] = ['classic', 'phrase'];
export const GEN_STYLE_DEFAULT: GenStyle = 'classic';

const GEN_JOB_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
const REF_SPEC_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}(?::[1-9]\d{0,2})?$/;

export function isValidGenJobId(id: string): boolean {
  return typeof id === 'string' && GEN_JOB_ID_RE.test(id) && !id.includes('..');
}

export function isValidRefSpec(ref: string): boolean {
  return typeof ref === 'string' && REF_SPEC_RE.test(ref) && !ref.includes('..');
}

export class GenParamError extends Error {
  readonly field: string;
  readonly status: number;

  constructor(field: string, message: string, status = 400) {
    super(message);
    this.name = 'GenParamError';
    this.field = field;
    this.status = status;
  }
}

export interface CreateJobParams {
  songId: string;
  startBar: number;
  bars: number;
  members: number;
  seed: number;
  ref: string | null;
  style: GenStyle;
}

function parseIntField(
  value: unknown,
  field: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new GenParamError(field, `${field}는 정수여야 해요.`);
  }
  if (value < min || value > max) {
    throw new GenParamError(field, `${field}는 ${min}~${max} 범위여야 해요.`);
  }
  return value;
}

/** Validates the JSON body of `POST /api/create/jobs`. Rejects path traversal, floats, NaN, and out-of-range values. */
export function parseCreateJobParams(body: unknown): CreateJobParams {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new GenParamError('', '요청 본문은 JSON 객체여야 해요.');
  }
  const o = body as Record<string, unknown>;
  if (typeof o.songId !== 'string') {
    throw new GenParamError('songId', 'songId가 필요해요.');
  }
  const songId = o.songId.trim();
  if (!songId || !isValidSongId(songId)) {
    throw new GenParamError('songId', '올바르지 않은 songId예요.');
  }

  const startBar = parseIntField(o.startBar, 'startBar', GEN_START_BAR_MIN, GEN_START_BAR_MAX, GEN_START_BAR_DEFAULT);
  const bars = parseIntField(o.bars, 'bars', GEN_BARS_MIN, GEN_BARS_MAX, GEN_BARS_DEFAULT);
  const members = parseIntField(o.members, 'members', GEN_MEMBERS_MIN, GEN_MEMBERS_MAX, GEN_MEMBERS_DEFAULT);
  const seed = parseIntField(o.seed, 'seed', GEN_SEED_MIN, GEN_SEED_MAX, GEN_SEED_DEFAULT);

  let ref: string | null = null;
  if (o.ref !== undefined && o.ref !== null && o.ref !== '') {
    if (typeof o.ref !== 'string') {
      throw new GenParamError('ref', 'ref는 문자열이어야 해요.');
    }
    const trimmed = o.ref.trim();
    if (!isValidRefSpec(trimmed)) {
      throw new GenParamError('ref', '올바르지 않은 ref 형식이에요 (<window> 또는 <window>:<member>).');
    }
    ref = trimmed;
  }

  let style: GenStyle = GEN_STYLE_DEFAULT;
  if (o.style !== undefined && o.style !== null) {
    if (typeof o.style !== 'string' || !(GEN_STYLES as readonly string[]).includes(o.style)) {
      throw new GenParamError('style', `style은 ${GEN_STYLES.join(' 또는 ')}여야 해요.`);
    }
    style = o.style as GenStyle;
  }

  return { songId, startBar, bars, members, seed, ref, style };
}

export interface BeatCountPoint {
  t: number;
  bar: number;
  count: number;
}

/** Preview videos rendered by `generate4.py` start 0.3 s before the first count of the first bar. */
export const PREVIEW_LEAD_IN_SEC = 0.3;

/**
 * Mirrors `services/posebench/generate.py:regularise_counts`: puts the beat grid on one metrical level inside
 * `[loBpm, hiBpm]` and renumbers bars/counts from the first count 1.
 */
export function regulariseCounts(counts: readonly BeatCountPoint[], loBpm = 110, hiBpm = 190): BeatCountPoint[] {
  if (counts.length < 2) return counts.map((c) => ({ ...c }));
  const loDt = 60 / hiBpm;
  const hiDt = 60 / loBpm;
  const ok: number[] = [];
  for (let i = 1; i < counts.length; i++) {
    const dt = counts[i].t - counts[i - 1].t;
    if (dt >= loDt && dt <= hiDt) ok.push(dt);
  }
  if (ok.length < 8) return counts.map((c) => ({ ...c }));
  ok.sort((a, b) => a - b);
  const mid = ok.length >> 1;
  const p = ok.length % 2 === 1 ? ok[mid] : 0.5 * (ok[mid - 1] + ok[mid]);

  const out: number[] = [counts[0].t];
  for (let i = 1; i < counts.length; i++) {
    const a = counts[i - 1].t;
    const b = counts[i].t;
    const k = Math.max(1, Math.round((b - a) / p));
    for (let j = 1; j <= k; j++) {
      out.push(a + ((b - a) * j) / k);
    }
  }
  const first1 = counts.find((c) => c.count === 1) ?? counts[0];
  const bar0 = Math.trunc(first1.bar ?? 0);
  let i1 = 0;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < out.length; i++) {
    const diff = Math.abs(out[i] - first1.t);
    if (diff < best) {
      best = diff;
      i1 = i;
    }
  }
  return out.map((x, i) => ({
    t: Math.round(x * 1000) / 1000,
    bar: bar0 + Math.floor((i - i1) / 8),
    count: ((((i - i1) % 8) + 8) % 8) + 1,
  }));
}

/**
 * Computes each generated count's start time (and final end time) within `preview.mp4` from the song's `beats.json`,
 * matching `generate4.py` (`t0 = firstBeat - 0.3`). Returns `null` when any routine bar or following downbeat is missing.
 */
export function computePreviewCountTimes(
  counts: readonly BeatCountPoint[],
  routineBars: readonly number[],
): { countTimes: number[]; endTime: number; previewStartSec: number } | null {
  if (routineBars.length === 0 || counts.length === 0) return null;
  const reg = regulariseCounts(counts);
  const byBar = new Map<number, number[]>();
  for (const c of reg) {
    const list = byBar.get(c.bar) ?? [];
    list.push(c.t);
    byBar.set(c.bar, list);
  }
  const rawTimes: number[] = [];
  for (const b of routineBars) {
    const ts = byBar.get(b);
    if (!ts || ts.length !== 8) return null;
    rawTimes.push(...ts);
  }
  const nextBar = byBar.get(routineBars[routineBars.length - 1] + 1);
  if (!nextBar || nextBar.length === 0) return null;

  const previewStartSec = rawTimes[0] - PREVIEW_LEAD_IN_SEC;
  const roundMs = (x: number) => Math.max(0, Math.round(x * 1000) / 1000);
  const countTimes = rawTimes.map((t) => roundMs(t - previewStartSec));
  const endTime = roundMs(nextBar[0] - previewStartSec);
  return { countTimes, endTime, previewStartSec };
}

/**
 * Validates a contiguous span of usable 8-count bars starting at `startBar` (stopping at the first gap so UI and
 * generator always agree on the exact contiguous run). Fails fast with 400 when `startBar` itself is unusable.
 */
export function checkBeatsBarRange(
  counts: readonly BeatCountPoint[],
  startBar: number,
  bars: number,
): { matchedBars: number[]; firstBeatSec: number } {
  const byBar = new Map<number, number[]>();
  for (const c of counts) {
    const list = byBar.get(c.bar) ?? [];
    list.push(c.t);
    byBar.set(c.bar, list);
  }
  const allFull = [...byBar.entries()]
    .filter(([b, ts]) => ts.length === 8 && (byBar.get(b + 1)?.length ?? 0) > 0)
    .map(([b]) => b)
    .sort((a, b) => a - b);

  const matchedBars: number[] = [];
  for (let b = startBar; b < startBar + bars; b++) {
    if ((byBar.get(b)?.length ?? 0) === 8 && (byBar.get(b + 1)?.length ?? 0) > 0) {
      matchedBars.push(b);
    } else {
      break;
    }
  }
  if (matchedBars.length === 0) {
    const rangeHint = allFull.length ? ` (사용 가능한 마디: ${allFull[0]}~${allFull[allFull.length - 1]})` : '';
    throw new GenParamError('startBar', `요청한 마디 범위(${startBar}~${startBar + bars - 1})에 생성 가능한 8카운트가 없어요${rangeHint}.`);
  }
  const firstBarTimes = byBar.get(matchedBars[0])!;
  return { matchedBars, firstBeatSec: firstBarTimes[0] ?? 0 };
}

// ---------------------------------------------------------------------------
// Stage & progress tracking parsed from `generate4.py` stdout
// ---------------------------------------------------------------------------

export const GEN_WORK_STAGES = ['prepare', 'write', 'library', 'fit', 'render'] as const;
export type GenWorkStageId = (typeof GEN_WORK_STAGES)[number];
export type GenStageState = 'pending' | 'running' | 'done' | 'skipped';
export type CreateGenJobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';
export type GenStageId = 'queued' | GenWorkStageId | 'done' | 'failed' | 'cancelled' | 'interrupted';

export const GEN_STAGE_LABEL: Record<GenStageId, string> = {
  queued: '대기 중',
  prepare: '준비 중',
  write: '안무 작성',
  library: '하체 동작 탐색',
  fit: '3D 바디 피팅',
  render: '영상 렌더링',
  done: '완료',
  failed: '실패',
  cancelled: '취소됨',
  interrupted: '중단됨',
};

export interface CreateGenProgress {
  stage: GenWorkStageId;
  fraction: number;
  stages: Record<GenWorkStageId, GenStageState>;
  detail: string | null;
}

export function initialGenProgress(): CreateGenProgress {
  return {
    stage: 'prepare',
    fraction: 0.05,
    stages: { prepare: 'running', write: 'pending', library: 'pending', fit: 'pending', render: 'pending' },
    detail: null,
  };
}

function enterStage(p: CreateGenProgress, stage: GenWorkStageId) {
  const at = GEN_WORK_STAGES.indexOf(stage);
  GEN_WORK_STAGES.forEach((s, i) => {
    if (i < at && (p.stages[s] === 'pending' || p.stages[s] === 'running')) {
      p.stages[s] = p.stages[s] === 'running' ? 'done' : 'skipped';
    }
  });
  if (p.stages[stage] !== 'done') p.stages[stage] = 'running';
  p.stage = stage;
}

function finishStage(p: CreateGenProgress, stage: GenWorkStageId) {
  enterStage(p, stage);
  p.stages[stage] = 'done';
  const next = GEN_WORK_STAGES[GEN_WORK_STAGES.indexOf(stage) + 1];
  if (next && p.stages[next] === 'pending') {
    p.stages[next] = 'running';
    p.stage = next;
  }
}

/** Updates progress from a single stdout/stderr line printed by `generate4.py`. */
export function applyGenLine(p: CreateGenProgress, raw: string): CreateGenProgress {
  const line = raw.trim();
  if (!line) return p;
  if (/^shapes:\s+/.test(line)) {
    finishStage(p, 'prepare');
    p.fraction = Math.max(p.fraction, 0.15);
    p.detail = line;
    return p;
  }
  if (/^learned writer:/.test(line)) {
    enterStage(p, 'write');
    p.fraction = Math.max(p.fraction, 0.22);
    p.detail = line;
    return p;
  }
  if (/^formation track:/.test(line)) {
    finishStage(p, 'write');
    p.fraction = Math.max(p.fraction, 0.30);
    p.detail = line;
    return p;
  }
  if (/^lower-body library:/.test(line)) {
    finishStage(p, 'library');
    p.fraction = Math.max(p.fraction, 0.45);
    p.detail = line;
    return p;
  }
  if (/^travel planted-foot slip:/.test(line)) {
    finishStage(p, 'fit');
    p.fraction = Math.max(p.fraction, 0.78);
    p.detail = line;
    return p;
  }
  if (/^bar\s+\d+\s+\(/.test(line) || /preview\.mp4\s*$/.test(line)) {
    finishStage(p, 'render');
    p.fraction = Math.max(p.fraction, 0.98);
    p.detail = line;
    return p;
  }
  return p;
}

export interface CreateGenJobResults {
  previewUrl: string;
  routineUrl: string;
  sheetUrl: string;
}

export interface CreateGenJobView {
  jobId: string;
  id: string;
  state: CreateGenJobState;
  queuePosition: number;
  outputName: string;
  params: {
    songId: string;
    songTitle: string;
    startBar: number;
    bars: number;
    members: number;
    seed: number;
    ref: string | null;
    style: GenStyle;
  };
  stage: GenStageId;
  stageLabel: string;
  progress: number;
  stages: Record<GenWorkStageId, GenStageState>;
  detail: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  elapsedMs: number;
  tail: string[];
  error: string | null;
  results: CreateGenJobResults | null;
}
