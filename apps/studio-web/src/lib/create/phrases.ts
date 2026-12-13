import type { MotionLibrary, Routine, RoutinePose, SectionType } from '@kc/shared-domain';
import {
  ROUTINE_POSE_LABELS,
  alternativesForBar,
  barEnergy,
  barPickKey,
  flipBarPick,
  planPhrases,
  type BarPick,
  type PhraseBarInfo,
  type PhrasePlan,
  type PhraseSlot,
} from '@kc/gen';
import { locksOf, type LockMap } from './edit.ts';

/**
 * UI state for the per-8-count phrase cards: a card the user changed ("다른 후보", "좌우 반전") or fixed ("고정")
 * is an override on top of the automatic plan. Unfixed overrides are dropped when the whole routine is regenerated;
 * fixed ones survive it.
 */
export interface PhraseOverride {
  pick: BarPick;
  locked: boolean;
  /** position in the ranked candidate list the pick came from (0 = the automatic choice) */
  alt: number;
}
export type PhraseOverrides = Record<number, PhraseOverride>;

export function barInfos(routine: Routine, energy: readonly number[] | null | undefined, locks: LockMap): PhraseBarInfo[] {
  return routine.bars.map((bar, i): PhraseBarInfo => ({
    section: bar.section as SectionType,
    energy: barEnergy(bar.section, energy?.[i]),
    motifId: bar.motifId,
    // a hand-edited pose would be overwritten by the phrase: those 8-counts stay with the routine
    blocked: locksOf(locks, i).upper.length > 0,
  }));
}

export const pinnedOf = (overrides: PhraseOverrides): Record<number, BarPick> =>
  Object.fromEntries(Object.entries(overrides).map(([bar, o]) => [Number(bar), o.pick]));

/** After "전체 다시 만들기": only fixed cards stay. */
export function keepFixed(overrides: PhraseOverrides): PhraseOverrides {
  return Object.fromEntries(Object.entries(overrides).filter(([, o]) => o.locked));
}

export function toggleFixed(overrides: PhraseOverrides, bar: number, current: BarPick): PhraseOverrides {
  const o = overrides[bar];
  if (!o) return { ...overrides, [bar]: { pick: current, locked: true, alt: 0 } };
  return { ...overrides, [bar]: { ...o, locked: !o.locked } };
}

export function flipOverride(overrides: PhraseOverrides, bar: number, current: BarPick): PhraseOverrides {
  const o = overrides[bar] ?? { pick: current, locked: false, alt: 0 };
  return { ...overrides, [bar]: { ...o, pick: flipBarPick(o.pick) } };
}

/**
 * The next-best candidate for one 8-count. The list is ranked without this bar's own override so that repeated
 * clicks walk through it (best, 2nd, 3rd ...) instead of ping-ponging between two picks.
 */
export function nextCandidate(
  library: MotionLibrary,
  infos: readonly PhraseBarInfo[],
  overrides: PhraseOverrides,
  bar: number,
  seed: string,
  allowLevel: boolean,
): PhraseOverrides {
  const others = pinnedOf(overrides);
  delete others[bar];
  const base = planPhrases(library, infos, { seed, allowLevel, pinned: others });
  const auto = base.bars[bar]?.pick;
  if (!auto) return overrides;
  const ranked = [auto, ...alternativesForBar(library, infos, base, bar, { seed, allowLevel, pinned: others }, 14)];
  const o = overrides[bar];
  const i = ((o?.alt ?? 0) + 1) % ranked.length;
  // a flipped card keeps its flip when walking the list
  const flipped = o ? barPickKey(o.pick) !== barPickKey(ranked[o.alt] ?? o.pick) && barPickKey(o.pick) === barPickKey(flipBarPick(ranked[o.alt] ?? o.pick)) : false;
  const pick = flipped ? flipBarPick(ranked[i]) : ranked[i];
  return { ...overrides, [bar]: { pick, locked: o?.locked ?? false, alt: i } };
}

/** "하이 V×2 → T 자세 → 하이 V": consecutive equal poses are folded. */
export function runLengthLabel(labels: readonly RoutinePose[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < labels.length) {
    let j = i;
    while (j + 1 < labels.length && labels[j + 1] === labels[i]) j++;
    const name = ROUTINE_POSE_LABELS[labels[i]];
    parts.push(j > i ? `${name}×${j - i + 1}` : name);
    i = j + 1;
  }
  return parts.join(' → ');
}

/** "<영상> · m11 · 55.9초" where the video is the local library's clip id. */
export function sourceText(slot: Pick<PhraseSlot, 'clipId' | 'member' | 't0'>): string {
  return `${slot.clipId} · ${slot.member} · ${slot.t0.toFixed(1)}초`;
}

export function coverage(plan: PhrasePlan | null): { phraseBars: number; bars: number } {
  return plan ? { phraseBars: plan.stats.phrase8Bars + plan.stats.phrase4Bars, bars: plan.stats.bars } : { phraseBars: 0, bars: 0 };
}
