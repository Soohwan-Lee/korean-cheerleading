import type { GenFloorCoord, GenRoutineCount, GenRoutineV1 } from '@kc/shared-domain';
import { SHAPE_KO } from '../sheet/shapes.ts';

/** Formation names as a squad would say them. */
export const FORMATION_KO: Record<string, string> = {
  single_line: '한 줄',
  two_rows: '두 줄',
  three_rows: '세 줄',
  v_shape: 'V자',
  inv_v: '역V자',
};

export const formationKo = (f: string | null | undefined) => (f ? (FORMATION_KO[f] ?? f) : '');

const LEG_KO: Record<string, string> = {
  'heel kick': '차기',
  lunge: '런지',
  squat: '앉기',
  kneel: '무릎 꿇기',
};

const SIDE_KO: Record<string, string> = { L: '왼', R: '오른', both: '양' };

/** "양팔 T" when both arms agree, otherwise "왼 위 대각 · 오른 손허리". */
export function armsKo(pair: [string, string]): { both: boolean; text: string; left: string; right: string } {
  const left = SHAPE_KO[pair[0]] ?? pair[0];
  const right = SHAPE_KO[pair[1]] ?? pair[1];
  if (pair[0] === pair[1]) return { both: true, text: `양팔 ${left}`, left, right };
  return { both: false, text: `왼 ${left} · 오른 ${right}`, left, right };
}

/**
 * A travel step as a squad would call it: `step L (side)` -> "왼발 옆으로", `close R (side)` -> "오른발 모으기",
 * `step out (front/back)` -> "앞뒤로 딛기", `close (front/back)` -> "모으기". Unknown or missing -> "스텝 이동".
 */
export function travelStepKo(step: string | null | undefined): string {
  if (!step) return '스텝 이동';
  const m = step.match(/^(step|close)(?:\s+out)?(?:\s+([LR]))?\s*(?:\(([^)]+)\))?$/);
  if (!m) return '스텝 이동';
  const [, kind, side, dir] = m;
  const foot = side ? `${SIDE_KO[side]}발 ` : '';
  if (kind === 'close') return `${foot}모으기`;
  const where = dir === 'side' ? '옆으로' : dir === 'front' ? '앞으로' : dir === 'back' ? '뒤로' : dir ? '앞뒤로' : '';
  return `${foot}${where} 딛기`.replace(/\s+/g, ' ').trim();
}

/** What the legs do on this count, or '' for plain standing. Travel counts say they step. */
export function legsKo(c: GenRoutineCount): string {
  const parts: string[] = [];
  if (c.travel) parts.push(travelStepKo(c.travel_step));
  else if (c.leg && c.leg !== 'stand') {
    const side = c.leg_side ? (SIDE_KO[c.leg_side] ?? '') : '';
    const name = LEG_KO[c.leg] ?? c.leg;
    parts.push(side && c.leg !== 'squat' && c.leg !== 'kneel' ? `${side}${side === '양' ? '' : '발'} ${name}` : name);
  }
  if (c.jump) parts.push('점프');
  return parts.join(' + ');
}

/** Flat list of counts with their bar number and count-in-bar (1..8). */
export function flatCounts(r: GenRoutineV1): { bar: number; count: number; idx: number; c: GenRoutineCount }[] {
  const out: { bar: number; count: number; idx: number; c: GenRoutineCount }[] = [];
  r.notation.forEach((counts, bi) => counts.forEach((c, ci) => out.push({ bar: r.bars[bi], count: ci + 1, idx: out.length, c })));
  return out;
}

/**
 * Member floor positions (metres; +x to the viewer's right, +z towards the audience) at a fractional count index.
 * Uses per-count coordinates when the generator wrote them, otherwise the start formation and the travel events,
 * moving linearly through each event's counts.
 */
export function positionsAt(r: GenRoutineV1, at: number): { coords: GenFloorCoord[]; travelling: boolean; to: string | null } | null {
  const f = r.formation;
  if (!f) return null;
  if (f.per_count_coords?.length) {
    const i = Math.max(0, Math.min(f.per_count_coords.length - 1, Math.floor(at)));
    const ev = f.events.find((e) => at >= e.count_start && at < e.count_end);
    return { coords: f.per_count_coords[i], travelling: !!ev, to: ev ? ev.to_formation : null };
  }
  let coords = f.start_coords;
  for (const e of [...f.events].sort((a, b) => a.count_start - b.count_start)) {
    if (at < e.count_start) break;
    if (at >= e.count_end) {
      coords = e.to_coords;
      continue;
    }
    const k = (at - e.count_start) / Math.max(1, e.count_end - e.count_start);
    const lerp = e.from_coords.map(([x, z], m) => [x + (e.to_coords[m][0] - x) * k, z + (e.to_coords[m][1] - z) * k] as GenFloorCoord);
    return { coords: lerp, travelling: true, to: e.to_formation };
  }
  return { coords, travelling: false, to: null };
}

/** Formation the squad stands in at a whole count (the target while travelling). */
export function formationAt(r: GenRoutineV1, idx: number): string {
  const f = r.formation;
  if (!f) return '';
  let cur = f.start_formation;
  for (const e of [...f.events].sort((a, b) => a.count_start - b.count_start)) if (idx >= e.count_start) cur = e.to_formation;
  return cur;
}

/**
 * Count index playing at time `t` of the preview video. Uses real per-count preview times when provided (accounting
 * for `generate4.py`'s 0.3 s lead-in and tempo changes), falling back to an even split of `duration` otherwise.
 */
export function countAtTime(t: number, duration: number, total: number, countTimes?: readonly number[]): number {
  if (total <= 0) return 0;
  if (countTimes && countTimes.length === total) {
    const probe = t + 1e-6;
    if (probe < countTimes[0]) return 0;
    let lo = 0;
    let hi = total - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (countTimes[mid] <= probe) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  if (!(duration > 0)) return 0;
  return Math.max(0, Math.min(total - 1, Math.floor((t / duration) * total)));
}

/** Fractional count position in `[0, total)` for smooth floor-map interpolation, using real count times when available. */
export function fractionalCountAtTime(
  t: number,
  duration: number,
  total: number,
  countTimes?: readonly number[],
  endTime?: number,
): number {
  if (total <= 0) return 0;
  if (countTimes && countTimes.length === total) {
    if (t <= countTimes[0]) return 0;
    const i = countAtTime(t, duration, total, countTimes);
    const startT = countTimes[i];
    const nextT = i + 1 < total ? countTimes[i + 1] : Math.max(startT + 1e-3, endTime ?? duration);
    const frac = nextT > startT ? Math.max(0, Math.min(0.999, (t - startT) / (nextT - startT))) : 0;
    return Math.min(total - 0.001, i + frac);
  }
  if (!(duration > 0)) return 0;
  return Math.max(0, Math.min(total - 0.001, (t / duration) * total));
}

export function timeOfCount(idx: number, duration: number, total: number, countTimes?: readonly number[]): number {
  if (total <= 0) return 0;
  const clamped = Math.max(0, Math.min(total - 1, idx));
  if (countTimes && countTimes.length === total) return countTimes[clamped];
  return duration > 0 ? (clamped / total) * duration : 0;
}

/** Song bars that can be generated: 8 counts and followed by another bar (the generator needs the next downbeat). */
export function fullBars(counts: { t: number; bar: number; count: number }[]): { bar: number; t: number }[] {
  const by = new Map<number, number[]>();
  for (const c of counts) by.set(c.bar, [...(by.get(c.bar) ?? []), c.t]);
  return [...by.entries()]
    .filter(([b, ts]) => ts.length === 8 && (by.get(b + 1)?.length ?? 0) > 0)
    .map(([bar, ts]) => ({ bar, t: Math.min(...ts) }))
    .sort((a, b) => a.bar - b.bar);
}

/** Contiguous run of full bars starting at `start` up to `length`, stopping immediately at any bar gap. */
export function contiguousBarSpan<T extends { bar: number }>(
  bars: readonly T[],
  start: number | null,
  length: number,
): { bars: T[]; first: number; last: number; n: number; stoppedAtGap: boolean } | null {
  if (start === null || length <= 0) return null;
  const i = bars.findIndex((b) => b.bar === start);
  if (i < 0) return null;
  const sel: T[] = [];
  let stoppedAtGap = false;
  for (let k = 0; k < length && i + k < bars.length; k++) {
    const item = bars[i + k];
    if (item.bar !== start + k) {
      stoppedAtGap = true;
      break;
    }
    sel.push(item);
  }
  if (!sel.length) return null;
  return {
    bars: sel,
    first: sel[0].bar,
    last: sel[sel.length - 1].bar,
    n: sel.length,
    stoppedAtGap,
  };
}

/** Poll delay with capped exponential backoff after consecutive poll failures. */
export function nextPollDelayMs(failures: number): number {
  if (failures <= 0) return 1500;
  return Math.min(15_000, 1500 * 2 ** Math.min(failures, 4));
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
