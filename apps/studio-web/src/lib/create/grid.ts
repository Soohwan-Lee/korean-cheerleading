import type { AnalysisAudio, CountEntry } from '@kc/shared-domain';

/**
 * Rebuilds the 8-count grid when the beat that is "count 1" changes. Same rule as the analyzer
 * (`build_counts`): `phase` = beat index of the first count-1 beat (0..7); beats before it form a
 * pickup 8-count with bar 0 and bar 1 starts at `phase`; with phase 0, bar 0 starts at the first beat.
 */
export function withCountOffset(audio: AnalysisAudio, phase: number): AnalysisAudio {
  if (!Number.isInteger(phase) || phase < 0 || phase > 7) throw new RangeError('countOffset must be an integer 0..7');
  const pickup = phase > 0 ? 1 : 0;
  const counts: CountEntry[] = audio.beats.map((t, i) => {
    const shifted = i - phase;
    const mod = ((shifted % 8) + 8) % 8;
    return { t: Math.round(t * 1000) / 1000, bar: Math.floor(shifted / 8) + pickup, count: mod + 1 };
  });
  return { ...audio, countOffset: phase, counts };
}

/** Index of the last count whose time is <= t (binary search), -1 before the first. */
export function countIndexAt(counts: readonly CountEntry[], t: number): number {
  let lo = 0;
  let hi = counts.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (counts[mid].t <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** "도입" for the pickup 8-count, otherwise the 1-based position of the 8-count. */
export function barLabel(audio: Pick<AnalysisAudio, 'countOffset'>, bar: number): string {
  if (audio.countOffset > 0) return bar === 0 ? '도입 박' : `${bar}번째 8카운트`;
  return `${bar + 1}번째 8카운트`;
}

/**
 * Tempo from the beat times themselves: least-squares slope of time vs beat index (beats are consecutive slots).
 * Older `beats.json` files carry a `bpm` that was quantised to 20 ms periods (e.g. 158.16); the beat times are right.
 * Returns null when there are too few beats or the beats are not evenly spaced enough for a single tempo.
 */
export function fitBpm(beats: readonly number[]): number | null {
  const n = beats.length;
  if (n < 16) return null;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  beats.forEach((t, i) => {
    sx += i;
    sy += t;
    sxx += i * i;
    sxy += i * t;
  });
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  if (!(slope > 0.2 && slope < 1.5)) return null;
  const t0 = (sy - slope * sx) / n;
  const worst = Math.max(...beats.map((t, i) => Math.abs(t - (t0 + slope * i))));
  if (worst > 0.25 * slope) return null; // drifting or missing beats: keep the stored value
  return Math.round((60 / slope) * 100) / 100;
}
