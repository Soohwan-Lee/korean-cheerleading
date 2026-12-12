import type { AnalysisV3, CountEntry, Grade, JudgementWindow, Member } from '@kc/shared-domain';
import { computeBars, findBestBar, type BarInfo } from './bars.ts';
import { floorIndex } from './search.ts';

/** Rolling window (in half-beats) for the "live" percentages shown on the overlay and HUD. */
export const LIVE_WINDOW = 4;

export interface AnalysisModel {
  analysis: AnalysisV3;
  frameTimes: Float64Array;
  windows: JudgementWindow[];
  windowStarts: Float64Array;
  bars: BarInfo[];
  bestBar: number | null;
  members: Member[];
  memberById: Map<string, Member>;
  /** Rolling mean of member totals ending at window i (NaN when nothing scored yet). */
  liveMember: Map<string, Float32Array>;
  liveTeam: Float32Array;
  /** Consecutive PERFECT team windows ending at window i. */
  combo: Uint16Array;
  countTimes: Float64Array;
  /** True if any armErrDeg is negative: the producer emits signed errors (negative = arm too low). */
  signedArmErr: boolean;
  /** Lower bound (0..60, multiple of 10) of the score axis so low-scoring clips still show structure. */
  scoreFloor: number;
}

export function buildModel(analysis: AnalysisV3): AnalysisModel {
  const windows = analysis.judgements.windows;
  const windowStarts = Float64Array.from(windows, (w) => w.t0);
  const bars = computeBars(windows);
  const bestBar = analysis.summary.bestBar ?? findBestBar(bars);

  const rolling = (values: (number | null)[]): Float32Array => {
    const out = new Float32Array(values.length);
    for (let i = 0; i < values.length; i++) {
      let sum = 0;
      let n = 0;
      for (let j = Math.max(0, i - LIVE_WINDOW + 1); j <= i; j++) {
        const v = values[j];
        if (v !== null) {
          sum += v;
          n++;
        }
      }
      out[i] = n ? sum / n : Number.NaN;
    }
    return out;
  };

  const liveMember = new Map<string, Float32Array>();
  for (const m of analysis.members) liveMember.set(m.id, rolling(windows.map((w) => w.members[m.id]?.total ?? null)));
  const liveTeam = rolling(windows.map((w) => w.team.total));

  const combo = new Uint16Array(windows.length);
  let run = 0;
  windows.forEach((w, i) => {
    run = w.team.grade === 'PERFECT' ? run + 1 : 0;
    combo[i] = Math.min(run, 65535);
  });

  let signedArmErr = false;
  for (const w of windows) {
    for (const mj of Object.values(w.members)) {
      if (mj.armErrDeg !== null && mj.armErrDeg < 0) signedArmErr = true;
    }
  }

  let minScore = 100;
  for (const w of windows) if (w.team.total !== null) minScore = Math.min(minScore, w.team.total);
  const scoreFloor = Math.max(0, Math.min(60, Math.floor((minScore - 5) / 10) * 10));

  return {
    analysis,
    frameTimes: Float64Array.from(analysis.frames, (f) => f.t),
    windows,
    windowStarts,
    bars,
    bestBar,
    members: analysis.members,
    memberById: new Map(analysis.members.map((m) => [m.id, m])),
    liveMember,
    liveTeam,
    combo,
    countTimes: Float64Array.from(analysis.audio.counts, (c) => c.t),
    signedArmErr,
    scoreFloor,
  };
}

/** Index of the half-beat window containing `t`, or -1. */
export function windowAt(model: AnalysisModel, t: number): number {
  const i = floorIndex(model.windowStarts, t);
  if (i < 0) return -1;
  return t < model.windows[i].t1 ? i : -1;
}

/** Most recent count at or before `t` (null before the first beat). */
export function countAt(model: AnalysisModel, t: number): CountEntry | null {
  const i = floorIndex(model.countTimes, t);
  return i >= 0 ? model.analysis.audio.counts[i] : null;
}

export function barRange(model: AnalysisModel, bar: number): { t0: number; t1: number } | null {
  const b = model.bars.find((x) => x.bar === bar);
  return b ? { t0: b.t0, t1: b.t1 } : null;
}

/** First count time of the next/previous beat relative to `t` (for ←/→ navigation). */
export function neighbourCountTime(model: AnalysisModel, t: number, direction: 1 | -1): number | null {
  const times = model.countTimes;
  if (times.length === 0) return null;
  const eps = 0.02;
  if (direction === 1) {
    const i = floorIndex(times, t + eps);
    return i + 1 < times.length ? times[i + 1] : null;
  }
  const i = floorIndex(times, t - eps);
  return i >= 0 ? times[i] : null;
}

export interface MemberStats {
  total: number | null;
  arm: number | null;
  leg: number | null;
  timing: number | null;
  scored: number;
  grades: Record<Grade, number>;
}

export function memberStats(model: AnalysisModel, memberId: string): MemberStats {
  const sums = { total: 0, arm: 0, leg: 0, timing: 0 };
  const ns = { total: 0, arm: 0, leg: 0, timing: 0 };
  const grades: Record<Grade, number> = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
  for (const w of model.windows) {
    const m = w.members[memberId];
    if (!m) continue;
    for (const key of ['total', 'arm', 'leg', 'timing'] as const) {
      const v = m[key];
      if (v !== null) {
        sums[key] += v;
        ns[key]++;
      }
    }
    if (m.grade) grades[m.grade]++;
  }
  const avg = (k: keyof typeof sums) => (ns[k] ? sums[k] / ns[k] : null);
  return { total: avg('total'), arm: avg('arm'), leg: avg('leg'), timing: avg('timing'), scored: ns.total, grades };
}

/** Members ordered by live score at window `wi` (descending); unscored members last. */
export function liveRanking(model: AnalysisModel, wi: number): { member: Member; score: number | null }[] {
  const rows = model.members.map((member) => {
    const series = model.liveMember.get(member.id);
    const v = wi >= 0 && series ? series[Math.min(wi, series.length - 1)] : Number.NaN;
    return { member, score: Number.isNaN(v) ? null : v };
  });
  return rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
}
