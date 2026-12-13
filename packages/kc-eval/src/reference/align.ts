import type { AnalysisV3 } from '../../../shared-domain/src/index.ts';
import { CONF, adiff, angleAt, buildSeries, nearestFrame, type MemberSeries, type Series } from './series.ts';

/**
 * Beat-grid alignment of a clip with a reference. Both analyses carry a list of counts (time of every beat with its
 * bar and count number); the clip's count k is danced against the reference's count k + `delta`. Time between two
 * counts is mapped linearly, so a different tempo needs no resampling and each clip beat meets exactly one reference
 * beat. `delta` is a whole number of counts: 8 = one 8-count later in the reference.
 */
export class CountMap {
  readonly clipT: number[];
  readonly refT: number[];
  readonly delta: number;

  constructor(clip: AnalysisV3 | number[], ref: AnalysisV3 | number[], delta: number) {
    this.clipT = Array.isArray(clip) ? clip : clip.audio.counts.map((c) => c.t);
    this.refT = Array.isArray(ref) ? ref : ref.audio.counts.map((c) => c.t);
    this.delta = delta;
  }

  /** index of the last count at or before t, -1 before the first */
  clipIndex(t: number): number {
    return lastAtOrBefore(this.clipT, t);
  }

  /** reference time of the clip time t, or null when the reference has no beat there */
  map(t: number): number | null {
    const k = this.clipIndex(t);
    if (k < 0 || k + 1 >= this.clipT.length) return null;
    const kr = k + this.delta;
    if (kr < 0 || kr + 1 >= this.refT.length) return null;
    const f = (t - this.clipT[k]) / Math.max(1e-9, this.clipT[k + 1] - this.clipT[k]);
    return this.refT[kr] + f * (this.refT[kr + 1] - this.refT[kr]);
  }

  /** clip time of the reference time tr (inverse of `map`), or null outside the overlap */
  invert(tr: number): number | null {
    const kr = lastAtOrBefore(this.refT, tr);
    const k = kr - this.delta;
    if (kr < 0 || kr + 1 >= this.refT.length || k < 0 || k + 1 >= this.clipT.length) return null;
    const f = (tr - this.refT[kr]) / Math.max(1e-9, this.refT[kr + 1] - this.refT[kr]);
    return this.clipT[k] + f * (this.clipT[k + 1] - this.clipT[k]);
  }

  /** reference count period (s) at the reference time that clip time t maps to */
  refPeriod(t: number): number | null {
    const k = this.clipIndex(t);
    const kr = k + this.delta;
    if (k < 0 || kr < 0 || kr + 1 >= this.refT.length) return null;
    return this.refT[kr + 1] - this.refT[kr];
  }

  /** the same mapping with `extra` more counts of offset */
  withExtra(extra: number): CountMap {
    return new CountMap(this.clipT, this.refT, this.delta + extra);
  }
}

function lastAtOrBefore(a: number[], t: number): number {
  let lo = 0;
  let hi = a.length - 1;
  if (!a.length || t < a[0]) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface ReferenceAlignment {
  /** counts: the clip's count k is compared with the reference's count k + delta (auto estimate + manual shift) */
  delta: number;
  /** the automatic estimate alone */
  auto: number;
  /** manual shift added by the user (counts) */
  manual: number;
  /** clip counts that have a partner in the reference at the automatic delta */
  overlap: number;
  /** share of those counts whose poses agree (median member distance < MATCH_DEG) */
  matchFrac: number;
  /** share of aligned 8-count blocks in which at least 6 of 8 counts agree: a real shared routine has many, unrelated clips almost none */
  blockHit: number;
  /** number of 8-count blocks that were checked */
  blocks: number;
  /** blockHit of the 90th-percentile delta (what unrelated shifts reach by chance) */
  chance: number;
  /** the same delta expressed as 8-counts and leftover counts, e.g. {bars: 2, counts: -3} */
  bars: number;
  counts: number;
  /** true when the best shift clearly stands out from chance: the two clips really share a routine */
  confident: boolean;
}

/** a pose pair "agrees" when the arms of the clip's median member are within this many degrees of the closest reference member */
export const MATCH_DEG = 25;
export const MIN_OVERLAP = 16;
/** a block of 8 counts "matches" when at least this many counts agree */
export const BLOCK_MATCHES = 6;

/**
 * poses of every member at the end of each count (80 % of the way to the next beat): after a snap the pose is held
 * there, so it is the settled pose of that count rather than a frame in the middle of the move
 */
function countPoses(analysis: AnalysisV3, series: Series): Float64Array[][] {
  const counts = analysis.audio.counts;
  const ids = series.order;
  const rows: Float64Array[][] = [];
  for (let k = 0; k < counts.length; k++) {
    const period = k + 1 < counts.length ? counts[k + 1].t - counts[k].t : k ? counts[k].t - counts[k - 1].t : 0.4;
    const t = counts[k].t + 0.8 * period;
    const row: Float64Array[] = [];
    for (const id of ids) {
      const m = series.members.get(id)!;
      const a = angleAt(series, m, t, new Float64Array(8));
      // a held arm only: a wrist still moving fast at this instant says nothing about the pose
      const i = nearestFrame(series, t);
      for (let side = 0; side < 2; side++) {
        const v = m.wrist[i * 2 + side];
        if (!(Number.isFinite(v) && v < 2.5)) {
          a[side * 2] = Number.NaN;
          a[side * 2 + 1] = Number.NaN;
        }
      }
      row.push(a);
    }
    rows.push(row);
  }
  return rows;
}

function armDistance(a: Float64Array, b: Float64Array): number {
  let s = 0;
  let n = 0;
  for (let c = 0; c < 4; c++) {
    if (Number.isFinite(a[c]) && Number.isFinite(b[c])) {
      s += adiff(a[c], b[c]);
      n++;
    }
  }
  return n >= 2 ? s / n : Number.NaN;
}

/**
 * Distance between a clip count and a reference count: the median over the clip's members of the distance to the
 * closest reference member. Deliberately lenient about WHICH member (roles may differ) because it only has to find
 * where the two routines line up; the comparison itself is strict.
 */
function countDistance(clipRow: Float64Array[], refRow: Float64Array[]): number {
  const ds: number[] = [];
  for (const a of clipRow) {
    let best = Number.POSITIVE_INFINITY;
    for (const b of refRow) {
      const d = armDistance(a, b);
      if (Number.isFinite(d) && d < best) best = d;
    }
    if (Number.isFinite(best)) ds.push(best);
  }
  if (!ds.length) return Number.NaN;
  ds.sort((x, y) => x - y);
  return ds[ds.length >> 1];
}

/**
 * Finds the whole-count shift that lines the clip up with the reference. For every candidate shift the clip is cut
 * into 8-count blocks and a block "matches" when at least 6 of its 8 counts agree with the reference's counts at
 * that shift (median member within 25 degrees of its closest reference member). A genuinely shared routine matches
 * in many blocks at exactly one shift; unrelated clips reach 6 of 8 only by accident (a few percent of blocks).
 * `blockHit` of the winner and of the 90th-percentile shift are reported so a bad match is flagged, not trusted.
 * `manual` (counts) is added to the result. `minAbsDelta` skips the trivial shifts, e.g. to find where a clip repeats
 * itself (reference = the same clip).
 */
export function alignByCounts(clip: AnalysisV3, ref: AnalysisV3, manual = 0, minAbsDelta = 0): ReferenceAlignment {
  const cs = buildSeries(clip);
  const rs = buildSeries(ref);
  const cp = countPoses(clip, cs);
  const rp = countPoses(ref, rs);
  const nc = cp.length;
  const nr = rp.length;
  // 8-count blocks of the clip: start at each count 1 (the analyzer's downbeat), plus a leading partial block is skipped
  const starts: number[] = [];
  clip.audio.counts.forEach((c, k) => {
    if (c.count === 1 && k + 8 <= nc) starts.push(k);
  });
  const results: { delta: number; hit: number; blocks: number; frac: number; counted: number; mean: number }[] = [];
  const dcache = new Map<number, number>();
  const dist = (k: number, kr: number) => {
    const key = k * 100003 + kr;
    let d = dcache.get(key);
    if (d === undefined) {
      d = countDistance(cp[k], rp[kr]);
      dcache.set(key, d);
    }
    return d;
  };
  for (let delta = -(nc - MIN_OVERLAP); delta <= nr - MIN_OVERLAP; delta++) {
    if (Math.abs(delta) < minAbsDelta) continue;
    let hit = 0;
    let blocks = 0;
    let match = 0;
    let counted = 0;
    let sum = 0;
    for (const k0 of starts) {
      if (k0 + delta < 0 || k0 + delta + 8 > nr) continue;
      let m = 0;
      let v = 0;
      for (let q = 0; q < 8; q++) {
        const d = dist(k0 + q, k0 + delta + q);
        if (!Number.isFinite(d)) continue;
        v++;
        sum += d;
        if (d < MATCH_DEG) m++;
      }
      if (v < 5) continue;
      blocks++;
      counted += v;
      match += m;
      if (m >= BLOCK_MATCHES) hit++;
    }
    if (blocks >= 2) results.push({ delta, hit, blocks, frac: counted ? match / counted : 0, counted, mean: counted ? sum / counted : 99 });
  }
  if (!results.length) {
    return { delta: manual, auto: 0, manual, overlap: 0, matchFrac: 0, blockHit: 0, blocks: 0, chance: 0, bars: Math.trunc(manual / 8), counts: manual % 8, confident: false };
  }
  // rank by block hits (not the share, so a 2-block fluke cannot beat a 30-block fit), then by per-count agreement
  const best = results.reduce((a, b) => (b.hit > a.hit || (b.hit === a.hit && b.frac > a.frac) ? b : a));
  const shares = results.map((r) => r.hit / r.blocks).sort((x, y) => x - y);
  const chance = shares[Math.floor(shares.length * 0.9)];
  const blockHit = best.hit / best.blocks;
  const delta = best.delta + manual;
  return {
    delta,
    auto: best.delta,
    manual,
    overlap: best.counted,
    matchFrac: best.frac,
    blockHit,
    blocks: best.blocks,
    chance,
    bars: Math.trunc(delta / 8),
    counts: delta - Math.trunc(delta / 8) * 8,
    confident: best.blocks >= 3 && blockHit >= 0.4 && blockHit >= chance + 0.25,
  };
}

/** re-export for tests */
export { CONF };
export type { MemberSeries };

/** The same automatic estimate with another manual shift (counts), without re-running the search. */
export function withManual(a: ReferenceAlignment, manual: number): ReferenceAlignment {
  const delta = a.auto + manual;
  const bars = Math.trunc(delta / 8);
  return { ...a, delta, manual, bars, counts: delta - bars * 8 };
}
