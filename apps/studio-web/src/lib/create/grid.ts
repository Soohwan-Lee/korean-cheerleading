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
