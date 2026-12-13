import {
  BAR_COUNTS,
  type Routine,
  type RoutineBar,
  type RoutinePose,
  type RoutineStep,
} from '@kc/shared-domain';
import { regenerateRoutineBar, type Difficulty } from '@kc/gen';

/** Per-8-count locks. `upper`/`lower` hold 1-based counts that stay put when this bar is regenerated. */
export interface BarLocks {
  upper: number[];
  lower: number[];
  pattern: boolean;
  formation: boolean;
  /** the whole bar survives "전체 다시 만들기" */
  bar: boolean;
}

export type LockMap = Record<number, BarLocks>;

export const noLocks = (): BarLocks => ({ upper: [], lower: [], pattern: false, formation: false, bar: false });
export const locksOf = (map: LockMap, bar: number): BarLocks => map[bar] ?? noLocks();

const withCount = (list: number[], count: number, on: boolean) => {
  const set = new Set(list);
  if (on) set.add(count);
  else set.delete(count);
  return [...set].sort((a, b) => a - b);
};

export function toggleCountLock(map: LockMap, bar: number, track: 'upper' | 'lower', count: number): LockMap {
  const current = locksOf(map, bar);
  const on = !current[track].includes(count);
  return { ...map, [bar]: { ...current, [track]: withCount(current[track], count, on) } };
}

export function toggleFlag(map: LockMap, bar: number, flag: 'pattern' | 'formation' | 'bar'): LockMap {
  const current = locksOf(map, bar);
  return { ...map, [bar]: { ...current, [flag]: !current[flag] } };
}

/** Manual pose edit. Choruses that share a motif change together so repeats stay identical. The count becomes locked. */
export function setPose(
  routine: Routine,
  locks: LockMap,
  bar: number,
  count: number,
  pose: RoutinePose,
  syncMotif = true,
): { routine: Routine; locks: LockMap } {
  const target = routine.bars[bar];
  const shared = syncMotif && target.motifId ? target.motifId : null;
  let nextLocks = locks;
  const bars = routine.bars.map((b, i) => {
    if (i !== bar && !(shared && b.motifId === shared)) return b;
    const upper = [...b.upper];
    upper[count - 1] = pose;
    nextLocks = { ...nextLocks, [i]: { ...locksOf(nextLocks, i), upper: withCount(locksOf(nextLocks, i).upper, count, true) } };
    return { ...b, upper };
  });
  return { routine: { ...routine, bars }, locks: nextLocks };
}

export function setStep(
  routine: Routine,
  locks: LockMap,
  bar: number,
  count: number,
  step: RoutineStep,
): { routine: Routine; locks: LockMap } {
  const bars = routine.bars.map((b, i) => {
    if (i !== bar) return b;
    const lower = [...b.lower];
    lower[count - 1] = step;
    return { ...b, lower };
  });
  const current = locksOf(locks, bar);
  return {
    routine: { ...routine, bars },
    locks: { ...locks, [bar]: { ...current, lower: withCount(current.lower, count, true) } },
  };
}

export function setBarField<K extends 'pattern' | 'formation'>(routine: Routine, bar: number, key: K, value: RoutineBar[K]): Routine {
  return { ...routine, bars: routine.bars.map((b, i) => (i === bar ? { ...b, [key]: value } : b)) };
}

/**
 * "직접 편집": copies the poses and steps an 8-count is currently danced with (real-phrase labels included) into the
 * routine, so that editing one count of a phrase bar leaves the other seven exactly as they looked.
 */
export function bakeBar(routine: Routine, shown: Routine, bar: number): Routine {
  const from = shown.bars[bar];
  if (!from) return routine;
  return { ...routine, bars: routine.bars.map((b, i) => (i === bar ? { ...b, upper: [...from.upper], lower: [...from.lower] } : b)) };
}

/** 8-counts converted to "직접 편집" are kept like a whole-bar lock when the routine is regenerated. */
export function withDirectLocks(locks: LockMap, direct: Iterable<number>): LockMap {
  const next = { ...locks };
  for (const bar of direct) next[bar] = { ...locksOf(next, bar), bar: true };
  return next;
}

/** Back to the real phrase: the bar's per-count hand locks are dropped (pattern / formation / whole-bar locks stay). */
export function clearBarLocks(locks: LockMap, bar: number): LockMap {
  const current = locksOf(locks, bar);
  return { ...locks, [bar]: { ...current, upper: [], lower: [] } };
}

/** Regenerates one 8-count honouring its locks; a bar locked as a whole is returned untouched. */
export function regenerateBar(
  routine: Routine,
  locks: LockMap,
  bar: number,
  seed: string,
  difficulty: Difficulty,
): Routine {
  const l = locksOf(locks, bar);
  if (l.bar) return routine;
  return regenerateRoutineBar(routine, bar, {
    seed,
    difficulty,
    locks: {
      upper: l.upper.length ? l.upper : undefined,
      lower: l.lower.length ? l.lower : undefined,
      pattern: l.pattern,
      formation: l.formation,
    },
    motifSync: true,
  });
}

/** After a full regenerate, put every locked count / flag / whole bar back from the previous routine. */
export function restoreLocked(next: Routine, previous: Routine | null, locks: LockMap): Routine {
  if (!previous) return next;
  const sameCrowd = previous.members.length === next.members.length;
  const bars = next.bars.map((bar, i) => {
    const old = previous.bars[i];
    const l = locks[i];
    if (!old || !l) return bar;
    if (l.bar) return sameCrowd ? old : { ...old, transitionCounts: bar.transitionCounts };
    const upper = bar.upper.map((p, c) => (l.upper.includes(c + 1) ? old.upper[c] : p));
    const lower = bar.lower.map((s, c) => (l.lower.includes(c + 1) ? old.lower[c] : s));
    return {
      ...bar,
      upper,
      lower,
      ...(l.pattern ? { pattern: old.pattern, ...(old.waveDirection ? { waveDirection: old.waveDirection } : {}) } : {}),
      // a different head-count needs its own safe transition length
      ...(l.formation ? { formation: old.formation, transitionCounts: sameCrowd ? old.transitionCounts : bar.transitionCounts } : {}),
    };
  });
  return { ...next, bars };
}

export const lockedCountTotal = (locks: LockMap) =>
  Object.values(locks).reduce((n, l) => n + l.upper.length + l.lower.length + Number(l.pattern) + Number(l.formation) + Number(l.bar), 0);

export const COUNT_NUMBERS = Array.from({ length: BAR_COUNTS }, (_, i) => i + 1);
