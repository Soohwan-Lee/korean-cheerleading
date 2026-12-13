import type { Routine } from "../../shared-domain/src/index.ts";
import { sampleMember, type Realization } from "./realize.ts";

/**
 * Numbers that say how a realization behaves, measured on the OUTPUT keypoints (what the stage draws), not on
 * the plan: how much of the dance is real mined phrases, where the snaps land relative to the song's counts, how
 * much planted feet slide, and how often phrases repeat. Pure; used by the tests, the evidence script and the UI badge.
 */

export interface SnapError {
  /** counts that contain a real snap (peak wrist speed above the threshold) */
  n: number;
  /** median of |landing time - count time| in ms */
  medianAbsMs: number;
  p90AbsMs: number;
  /** median signed error (positive = lands after the count) */
  medianMs: number;
}

export interface FootSlide {
  samples: number;
  /** mean world speed of a planted ankle (m/s) */
  meanMps: number;
  p95Mps: number;
  /** share of contact samples faster than 0.25 m/s */
  slidingShare: number;
}

export interface RealizationMetrics {
  counts: number;
  phraseCounts: number;
  /** 0..1, share of (member x count) cells that come from a real 4-/8-count phrase */
  phraseShare: number;
  holdShare: number;
  bars: number;
  phrase8Bars: number;
  phrase4Bars: number;
  holdBars: number;
  distinctMoves: number;
  distinctSnippets: number;
  backToBackRepeats: number;
  motifReuse: number;
  snap: SnapError;
  footSlide: FootSlide;
}

const quantile = (sorted: number[], q: number) => {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

function countIndexAt(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const ARM_JOINTS = [7, 8, 9, 10] as const;

/**
 * Where does each snap land? For every count the wrist/elbow speed is sampled around the count; if the arms really
 * move (peak above `minPeak` m/s) the landing is the first time after the peak at which the speed has dropped under
 * 15 % of the peak. The error is that time minus the count time.
 */
export function measureSnapError(r: Realization, members: number[], options: { hz?: number; minPeak?: number; landFrac?: number; bars?: readonly number[] } = {}): SnapError {
  const hz = options.hz ?? 200;
  const landFrac = options.landFrac ?? 0.15;
  const minPeak = options.minPeak ?? 1.5;
  const times = r.model.countTimes;
  const errors: number[] = [];
  const barSet = options.bars ? new Set(options.bars) : null;
  for (const m of members) {
    for (let k = 1; k < times.length - 1; k++) {
      if (barSet && !barSet.has(Math.floor(k / 8))) continue;
      const period = times[k + 1] - times[k];
      const from = times[k] - 0.9 * period;
      const to = times[k] + 0.45 * period;
      const dt = 1 / hz;
      const n = Math.floor((to - from) / dt);
      const speeds: number[] = [];
      let prev = sampleMember(r, m, from).joints;
      for (let i = 1; i <= n; i++) {
        const cur = sampleMember(r, m, from + i * dt).joints;
        let v = 0;
        for (const j of ARM_JOINTS) v += Math.hypot(cur[j][0] - prev[j][0], cur[j][1] - prev[j][1]) / dt;
        speeds.push(v / ARM_JOINTS.length);
        prev = cur;
      }
      // the snap into this count: the strongest movement before the count (a change that finishes at this count)
      let peak = 0;
      let peakAt = -1;
      const lastSearch = Math.floor((times[k] + 0.2 * period - from) / dt);
      for (let i = 0; i < Math.min(speeds.length, lastSearch); i++) {
        if (speeds[i] > peak) {
          peak = speeds[i];
          peakAt = i;
        }
      }
      if (peak < minPeak) continue;
      let land = -1;
      for (let i = peakAt; i < speeds.length; i++) {
        if (speeds[i] < landFrac * peak) {
          land = i;
          break;
        }
      }
      if (land < 0) continue;
      errors.push((from + (land + 0.5) * dt - times[k]) * 1000);
    }
  }
  const abs = errors.map(Math.abs).sort((a, b) => a - b);
  const signed = [...errors].sort((a, b) => a - b);
  return { n: errors.length, medianAbsMs: quantile(abs, 0.5), p90AbsMs: quantile(abs, 0.9), medianMs: quantile(signed, 0.5) };
}

/** World speed of the ankles while they are on the floor (height < 4 cm), outside formation walking. */
export function measureFootSlide(r: Realization, members: number[], options: { hz?: number; bars?: readonly number[] } = {}): FootSlide {
  const hz = options.hz ?? 60;
  const dt = 1 / hz;
  const times = r.model.countTimes;
  const t0 = times[0];
  const t1 = times[times.length - 1];
  const speeds: number[] = [];
  const barSet = options.bars ? new Set(options.bars) : null;
  for (const m of members) {
    let prev = sampleMember(r, m, t0);
    for (let t = t0 + dt; t <= t1; t += dt) {
      const cur = sampleMember(r, m, t);
      const inBars = !barSet || barSet.has(Math.max(0, Math.min(r.model.routine.bars.length - 1, countIndexAt(times, t) >> 3)));
      if (inBars && !cur.moving && !prev.moving) {
        for (const a of [15, 16]) {
          if (cur.joints[a][1] < 0.04 && prev.joints[a][1] < 0.04) {
            const dx = cur.x + cur.joints[a][0] - (prev.x + prev.joints[a][0]);
            const dz = cur.depth - prev.depth;
            speeds.push(Math.hypot(dx, dz) / dt);
          }
        }
      }
      prev = cur;
    }
  }
  const sorted = speeds.sort((a, b) => a - b);
  const mean = sorted.reduce((a, v) => a + v, 0) / Math.max(1, sorted.length);
  return { samples: sorted.length, meanMps: mean, p95Mps: quantile(sorted, 0.95), slidingShare: sorted.filter((v) => v > 0.25).length / Math.max(1, sorted.length) };
}

/** `bars` restricts snap/slide/coverage to those 8-counts (e.g. the chorus). */
export function measureRealization(r: Realization, options: { members?: number[]; snapHz?: number; slideHz?: number; bars?: readonly number[] } = {}): RealizationMetrics {
  const memberCount = r.choices.length;
  const inBars = (k: number) => !options.bars || options.bars.includes(Math.floor(k / 8));
  let total = 0;
  let phraseCells = 0;
  for (const row of r.choices) {
    row.forEach((c, k) => {
      if (!inBars(k)) return;
      total++;
      if (c.phrase) phraseCells++;
    });
  }
  const members = options.members ?? [0, Math.floor(memberCount / 2), memberCount - 1].filter((m, i, a) => a.indexOf(m) === i);
  const s = r.plan?.stats;
  return {
    counts: total,
    phraseCounts: phraseCells,
    phraseShare: total ? phraseCells / total : 0,
    holdShare: total ? 1 - phraseCells / total : 0,
    bars: s?.bars ?? r.model.routine.bars.length,
    phrase8Bars: s?.phrase8Bars ?? 0,
    phrase4Bars: s?.phrase4Bars ?? 0,
    holdBars: s?.holdBars ?? r.model.routine.bars.length,
    distinctMoves: s?.distinctMoves ?? 0,
    distinctSnippets: s?.distinctSnippets ?? 0,
    backToBackRepeats: s?.backToBackRepeats ?? 0,
    motifReuse: s?.motifReuse ?? 0,
    snap: measureSnapError(r, members, { hz: options.snapHz, bars: options.bars }),
    footSlide: measureFootSlide(r, members, { hz: options.slideHz, bars: options.bars }),
  };
}

// ---------------------------------------------------------------------------------------------
// Variety of the 8-count sheet (what the dancers are told to show, per 8-count)
// ---------------------------------------------------------------------------------------------

export interface VarietyMetrics {
  bars: number;
  /** mean number of distinct arm poses within one 8-count (1 = one pose held all eight counts, 8 = a new pose every count) */
  meanDistinctPoses: number;
  /** 8-counts in which one pose is shown on at least `monotonousBeats` of the 8 counts */
  monotonousBars: number;
  monotonousShare: number;
  /** distinct 8-count pose sequences in the song */
  distinctSequences: number;
  /** an 8-count whose pose sequence equals the previous 8-count's */
  adjacentSameSequence: number;
}

/** Default threshold of "monotonous": one pose on 6 or more of the 8 counts (e.g. "T 자세×7 -> 기본 자세"). */
export const MONOTONOUS_BEATS = 6;

/**
 * Variety measured on the routine AS SHOWN (the plan's phrase labels already written into `upper`, see
 * `applyPhraseLabels`), i.e. what the 8-count sheet prints. Role variants (mirror / canon) are not looked at: this is the base pose line.
 * `bars` restricts to those 8-counts (e.g. the chorus).
 */
export function measureVariety(routine: Routine, options: { bars?: readonly number[]; monotonousBeats?: number } = {}): VarietyMetrics {
  const limit = options.monotonousBeats ?? MONOTONOUS_BEATS;
  const picked = options.bars ?? routine.bars.map((_, i) => i);
  let distinctSum = 0;
  let monotonous = 0;
  let adjacent = 0;
  const sequences = new Set<string>();
  let prev: string | null = null;
  for (const b of picked) {
    const upper = routine.bars[b]?.upper ?? [];
    if (upper.length === 0) continue;
    const counts = new Map<string, number>();
    for (const pose of upper) counts.set(pose, (counts.get(pose) ?? 0) + 1);
    distinctSum += counts.size;
    if (Math.max(...counts.values()) >= limit) monotonous++;
    const seq = upper.join(">");
    sequences.add(seq);
    if (prev !== null && seq === prev) adjacent++;
    prev = seq;
  }
  const bars = picked.filter((b) => (routine.bars[b]?.upper.length ?? 0) > 0).length;
  return {
    bars,
    meanDistinctPoses: bars ? distinctSum / bars : 0,
    monotonousBars: monotonous,
    monotonousShare: bars ? monotonous / bars : 0,
    distinctSequences: sequences.size,
    adjacentSameSequence: adjacent,
  };
}
