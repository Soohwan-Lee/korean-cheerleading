import { BAR_COUNTS, type MotionFrame, type MotionLibrary, type Routine, type RoutinePose, type SectionType } from '@kc/shared-domain';
import {
  ROUTINE_POSE_LABELS,
  alternativesForBar,
  barEnergy,
  barPickKey,
  flipBarPick,
  phraseLibOf,
  planPhrases,
  snippetFrameAt,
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

/** `direct`: 8-counts converted to "직접 편집" (a count was edited in a real-phrase bar). */
export function barInfos(routine: Routine, energy: readonly number[] | null | undefined, locks: LockMap, direct: ReadonlySet<number> = new Set()): PhraseBarInfo[] {
  return routine.bars.map((bar, i): PhraseBarInfo => ({
    section: bar.section as SectionType,
    energy: barEnergy(bar.section, energy?.[i]),
    motifId: bar.motifId,
    // a hand-edited pose would be overwritten by the phrase: those 8-counts stay with the routine
    blocked: direct.has(i) || locksOf(locks, i).upper.length > 0,
  }));
}

/**
 * One count of a real-phrase bar as the editor shows it: the silhouette frame the person was in when the beat landed
 * (weak-beat repaired, mirrored when the card is flipped), the pose label and the lower-body class of that beat.
 */
export interface CountView {
  frame: MotionFrame;
  pose: RoutinePose;
  /** lower-body class of the beat as mined (`stand`, `wide`, `step-L/R`, ...), swapped left/right when mirrored */
  legs: string | null;
  /** the beat's pose was unreadable and is filled from the neighbouring beat */
  weak: boolean;
  slotKey: string;
}

const SWAP_LR: Record<string, string> = { 'step-L': 'step-R', 'step-R': 'step-L', 'lift-L': 'lift-R', 'lift-R': 'lift-L' };

export const LEGS_TEXT: Record<string, string> = {
  stand: '서기',
  wide: '넓게',
  'step-L': '좌스텝',
  'step-R': '우스텝',
  kneel: '무릎',
  crouch: '웅크림',
  'lift-L': '좌들기',
  'lift-R': '우들기',
  mixed: '혼합',
};
export const legsText = (legs: string | null | undefined) => (legs ? (LEGS_TEXT[legs] ?? legs) : '—');

/** `[bar][count 0..7]`, null where the bar has no real phrase (hold casting or hand-edited). */
export function countViews(plan: PhrasePlan | null, library: MotionLibrary | null): ((CountView | null)[] | null)[] | null {
  if (!plan || !library) return null;
  const lib = phraseLibOf(library);
  const steps = library.stepsPerBeat;
  return plan.bars.map((bp) => {
    if (!bp) return null;
    const row: (CountView | null)[] = Array.from({ length: BAR_COUNTS }, () => null);
    for (const slot of bp.slots) {
      const cand = lib.get(slot.pick.snippetId);
      if (!cand) continue;
      const resolved = lib.resolve(cand, slot.pick.flipped);
      const snap = resolved.snippet.snapAt ?? 0.25;
      for (let beat = 0; beat < slot.beats; beat++) {
        const raw = cand.source.legsByBeat?.[beat] ?? cand.source.legs ?? null;
        const legs = raw && slot.pick.flipped ? (SWAP_LR[raw] ?? raw) : raw;
        row[slot.offset + beat] = {
          frame: snippetFrameAt(resolved.snippet, (beat + snap) * steps),
          pose: slot.labels[beat],
          legs,
          weak: slot.weak.includes(beat),
          slotKey: slot.key,
        };
      }
    }
    return row;
  });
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
