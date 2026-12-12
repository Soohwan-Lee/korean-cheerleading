import type { JudgementWindow } from '@kc/shared-domain';

export interface BarInfo {
  bar: number;
  t0: number;
  t1: number;
  /** Mean team total over scored windows, or null if nothing was scored. */
  mean: number | null;
  scored: number;
  windows: number;
}

export function computeBars(windows: readonly JudgementWindow[]): BarInfo[] {
  const map = new Map<number, { t0: number; t1: number; sum: number; scored: number; windows: number }>();
  for (const w of windows) {
    const b = map.get(w.bar) ?? { t0: Infinity, t1: -Infinity, sum: 0, scored: 0, windows: 0 };
    b.t0 = Math.min(b.t0, w.t0);
    b.t1 = Math.max(b.t1, w.t1);
    b.windows++;
    if (w.team.total !== null) {
      b.sum += w.team.total;
      b.scored++;
    }
    map.set(w.bar, b);
  }
  return [...map.entries()]
    .sort((x, y) => x[0] - y[0])
    .map(([bar, b]) => ({ bar, t0: b.t0, t1: b.t1, mean: b.scored ? b.sum / b.scored : null, scored: b.scored, windows: b.windows }));
}

/**
 * Best 8-count: highest mean team total among bars that are (nearly) complete.
 * A bar needs at least `minWindows` scored half-beats (default 12 of 16) so a lucky stub never wins.
 * Ties go to the earliest bar. Returns null if no bar qualifies.
 */
export function findBestBar(bars: readonly BarInfo[], minWindows = 12): number | null {
  let best: BarInfo | null = null;
  for (const b of bars) {
    if (b.mean === null || b.scored < minWindows) continue;
    if (!best || b.mean > (best.mean as number) + 1e-9) best = b;
  }
  return best ? best.bar : null;
}
