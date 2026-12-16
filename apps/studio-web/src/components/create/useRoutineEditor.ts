'use client';

/**
 * Routine generation, phrase planning, realization, and edit-state hook for `/create`.
 *
 * Bridges the loaded beat grid + motion library with the user's locks, phrase overrides,
 * and direct-edited 8-count bars so regeneration preserves pinned work.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BAR_COUNTS,
  type AnalysisAudio,
  type FormationTemplate,
  type Routine,
  type RoutinePattern,
  type RoutinePose,
  type RoutineStep,
} from '@kc/shared-domain';
import {
  applyPhraseLabels,
  auditRoutine,
  blockEnergy,
  buildPlayback,
  defaultMemberNames,
  fallbackBlockEnergy,
  generateSongRoutine,
  planPhrases,
  realizeRoutine,
  songBlocks,
  songCountTimes,
  type Difficulty,
  type PhrasePlan,
} from '@kc/gen';
import type { DecodedSong } from '@/lib/create/decode';
import {
  bakeBar,
  clearBarLocks,
  locksOf,
  regenerateBar,
  restoreLocked,
  setBarField,
  setPose,
  setStep,
  toggleCountLock,
  toggleFlag,
  withDirectLocks,
  type LockMap,
} from '@/lib/create/edit';
import {
  barInfos,
  countViews,
  flipOverride,
  keepFixed,
  nextCandidate,
  pinnedOf,
  toggleFixed,
  type PhraseOverrides,
} from '@/lib/create/phrases';
import {
  SPREAD,
  computeFinePeaks,
  type CountSelection,
  type Looseness,
  type MotionLibState,
} from '@/lib/create/studio';

interface UseRoutineEditorOptions {
  audioGrid: AnalysisAudio | null;
  songTitle: string | undefined;
  decoded: DecodedSong | null;
  decodeFailed: boolean;
  motion: MotionLibState;
  looseness: Looseness;
  flash: (message: string) => void;
}

/** Manages routine parameters, phrase overrides, per-count edits, and derived playback data. */
export function useRoutineEditor({
  audioGrid,
  songTitle,
  decoded,
  decodeFailed,
  motion,
  looseness,
  flash,
}: UseRoutineEditorOptions) {
  const [memberCount, setMemberCount] = useState(8);
  const [seedInput, setSeedInput] = useState('kc-2026');
  const [seed, setSeed] = useState('kc-2026');
  const [difficulty, setDifficulty] = useState<Difficulty>('beginner');
  const [allowLevel, setAllowLevel] = useState(false);

  const [routine, setRoutine] = useState<Routine | null>(null);
  const [locks, setLocks] = useState<LockMap>({});
  const [selection, setSelection] = useState<CountSelection | null>(null);
  const [phraseOverrides, setPhraseOverrides] = useState<PhraseOverrides>({});
  // 8-counts of real phrases in which a count was edited: they keep the poses they showed, not the phrase.
  const [directBars, setDirectBars] = useState<number[]>([]);

  const routineRef = useRef<Routine | null>(null);
  const locksRef = useRef<LockMap>({});
  const directRef = useRef<number[]>([]);
  const shownRef = useRef<Routine | null>(null);
  const planRef = useRef<PhrasePlan | null>(null);

  routineRef.current = routine;
  locksRef.current = locks;
  directRef.current = directBars;

  const resetForSong = useCallback(() => {
    setRoutine(null);
    setLocks({});
    setDirectBars([]);
    setPhraseOverrides({});
    setSelection(null);
  }, []);

  const blocks = useMemo(() => (audioGrid ? songBlocks(audioGrid) : []), [audioGrid]);
  const energy = useMemo(
    () => (decoded && blocks.length ? blockEnergy(decoded.samples, decoded.sampleRate, blocks) : null),
    [decoded, blocks],
  );
  const ready = audioGrid !== null && blocks.length > 0 && (energy !== null || decodeFailed);
  // Without decoded audio, read the analyzer's structural sections instead of a flat loudness curve.
  const songEnergy = useMemo(
    () => energy ?? (audioGrid && blocks.length ? fallbackBlockEnergy(blocks, audioGrid.sections) : null),
    [energy, audioGrid, blocks],
  );

  useEffect(() => {
    if (!ready || !audioGrid) return;
    const members = defaultMemberNames(memberCount);
    const result = generateSongRoutine(audioGrid, {
      seed,
      members,
      difficulty,
      title: `${songTitle ?? '노래'} 응원단 안무`,
      energy: songEnergy ?? undefined,
    });
    setRoutine(restoreLocked(result.routine, routineRef.current, withDirectLocks(locksRef.current, directRef.current)));
    // Generation inputs only; manual edits live in `routine` and are preserved via refs above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, audioGrid, songEnergy, memberCount, seed, difficulty]);

  const countTimes = useMemo(() => songCountTimes(blocks), [blocks]);
  const directSet = useMemo(() => new Set(directBars), [directBars]);
  const phraseInfos = useMemo(
    () => (routine ? barInfos(routine, songEnergy, locks, directSet) : null),
    [routine, songEnergy, locks, directSet],
  );

  const plan = useMemo(() => {
    if (!routine || !phraseInfos || motion.status !== 'ready') return null;
    try {
      return planPhrases(motion.library, phraseInfos, { seed, allowLevel, pinned: pinnedOf(phraseOverrides) });
    } catch (error) {
      console.warn('planPhrases failed', error);
      return null;
    }
  }, [routine, phraseInfos, motion, seed, allowLevel, phraseOverrides]);

  const shownRoutine = useMemo(
    () => (routine && plan ? applyPhraseLabels(routine, plan, (bar, count) => locksOf(locks, bar).lower.includes(count)) : routine),
    [routine, plan, locks],
  );
  planRef.current = plan;
  shownRef.current = shownRoutine;

  const views = useMemo(
    () => countViews(plan, motion.status === 'ready' ? motion.library : null),
    [plan, motion],
  );
  const model = useMemo(
    () => (shownRoutine && countTimes.length >= shownRoutine.bars.length * BAR_COUNTS ? buildPlayback(shownRoutine, countTimes) : null),
    [shownRoutine, countTimes],
  );
  const realization = useMemo(() => {
    if (!model || motion.status !== 'ready') return null;
    try {
      return realizeRoutine(model, motion.library, { seed, spread: SPREAD[looseness], phrases: plan });
    } catch (error) {
      console.warn('realizeRoutine failed', error);
      return null;
    }
  }, [model, motion, seed, looseness, plan]);

  const audit = useMemo(() => (shownRoutine ? auditRoutine(shownRoutine) : null), [shownRoutine]);
  const blockedBars = useMemo(() => new Set((phraseInfos ?? []).flatMap((b, i) => (b.blocked ? [i] : []))), [phraseInfos]);
  const warnings = useMemo(
    () => (audit ? [...audit.transitionWarnings, ...audit.staminaWarnings, ...audit.crossBarTransitionWarnings, ...audit.sightlineWarnings] : []),
    [audit],
  );
  const peaks = useMemo(() => computeFinePeaks(decoded, blocks, countTimes), [decoded, blocks, countTimes]);

  /**
   * Editing a count of a real-phrase 8-count turns that 8-count into "직접 편집": the poses it
   * showed are copied into the routine first so only the edited count changes.
   */
  const toDirect = useCallback(
    (r: Routine, bars: number[]): Routine => {
      const fresh = bars.filter((b) => planRef.current?.bars[b] && !directRef.current.includes(b));
      if (!fresh.length || !shownRef.current) return r;
      const shown = shownRef.current;
      const baked = fresh.reduce((acc, b) => bakeBar(acc, shown, b), r);
      setDirectBars((d) => [...new Set([...d, ...fresh])].sort((a, b) => a - b));
      flash(`${fresh.map((b) => b + 1).join(', ')}번째 8카운트를 직접 편집으로 바꿨어요. ‘실제 구절로’를 누르면 되돌려요.`);
      return baked;
    },
    [flash],
  );

  const applyPose = useCallback(
    (bar: number, count: number, pose: RoutinePose) => {
      const r = routineRef.current;
      if (!r) return;
      const phraseBar = !!planRef.current?.bars[bar] || directRef.current.includes(bar);
      // Motif repeats change together only for ordinary bars; a real phrase is its own 8-count.
      const motif = r.bars[bar].motifId;
      const synced = !phraseBar && motif ? r.bars.flatMap((b, i) => (b.motifId === motif ? [i] : [])) : [bar];
      const next = setPose(toDirect(r, [bar, ...synced]), locksRef.current, bar, count, pose, !phraseBar);
      setRoutine(next.routine);
      setLocks(next.locks);
    },
    [toDirect],
  );

  const applyStep = useCallback(
    (bar: number, count: number, step: RoutineStep) => {
      const r = routineRef.current;
      if (!r) return;
      const next = setStep(toDirect(r, [bar]), locksRef.current, bar, count, step);
      setRoutine(next.routine);
      setLocks(next.locks);
    },
    [toDirect],
  );

  const revertDirect = useCallback(
    (bar: number) => {
      setDirectBars((d) => d.filter((b) => b !== bar));
      setLocks((l) => clearBarLocks(l, bar));
      flash(`${bar + 1}번째 8카운트를 실제 구절로 되돌렸어요.`);
    },
    [flash],
  );

  const applyPattern = useCallback((bar: number, pattern: RoutinePattern) => {
    setRoutine((r) => (r ? setBarField(r, bar, 'pattern', pattern) : r));
  }, []);

  const applyFormation = useCallback((bar: number, formation: FormationTemplate) => {
    setRoutine((r) => (r ? setBarField(r, bar, 'formation', formation) : r));
  }, []);

  const toggleCountLockAt = useCallback(
    (bar: number, track: 'upper' | 'lower', count: number) => {
      // A locked upper pose blocks the real phrase: bake first so the other 7 counts keep their look.
      if (track === 'upper' && !locksRef.current[bar]?.upper.includes(count) && routineRef.current) {
        setRoutine(toDirect(routineRef.current, [bar]));
      }
      setLocks((l) => toggleCountLock(l, bar, track, count));
    },
    [toDirect],
  );

  const toggleFlagAt = useCallback((bar: number, flag: 'pattern' | 'formation' | 'bar') => {
    setLocks((l) => toggleFlag(l, bar, flag));
  }, []);

  const regenerateOne = useCallback(
    (bar: number) => {
      const r = routineRef.current;
      if (!r) return;
      try {
        const nextSeed = `${seed}:${bar}:${Math.floor(Math.random() * 1e6)}`;
        setRoutine(regenerateBar(r, locksRef.current, bar, nextSeed, difficulty));
        if (motion.status === 'ready' && phraseInfos) {
          setPhraseOverrides((o) => (o[bar]?.locked ? o : nextCandidate(motion.library, phraseInfos, o, bar, seed, allowLevel)));
        }
        flash(`${bar + 1}번째 8카운트를 다시 만들었어요.`);
      } catch (error) {
        flash(error instanceof Error ? error.message : '다시 만들지 못했어요.');
      }
    },
    [seed, difficulty, flash, motion, phraseInfos, allowLevel],
  );

  const nextPhrase = useCallback(
    (bar: number) => {
      if (motion.status !== 'ready' || !phraseInfos) return;
      setPhraseOverrides((o) => nextCandidate(motion.library, phraseInfos, o, bar, seed, allowLevel));
    },
    [motion, phraseInfos, seed, allowLevel],
  );

  const flipPhrase = useCallback(
    (bar: number) => {
      const pick = plan?.bars[bar]?.pick;
      if (pick) setPhraseOverrides((o) => flipOverride(o, bar, pick));
    },
    [plan],
  );

  const fixPhrase = useCallback(
    (bar: number) => {
      const pick = plan?.bars[bar]?.pick;
      if (pick) setPhraseOverrides((o) => toggleFixed(o, bar, pick));
    },
    [plan],
  );

  /** Generates a new variation for the same song/settings while keeping fixed bars and locks. */
  const newSeed = useCallback(() => {
    const next = `kc-${Math.floor(Math.random() * 9000 + 1000)}`;
    setSeedInput(next);
    setSeed(next);
    setPhraseOverrides((o) => keepFixed(o));
  }, []);

  const applySeedInput = useCallback(() => {
    setSeed(seedInput.trim() || 'kc');
    setPhraseOverrides((o) => keepFixed(o));
  }, [seedInput]);

  return {
    memberCount,
    setMemberCount,
    seedInput,
    setSeedInput,
    seed,
    difficulty,
    setDifficulty,
    allowLevel,
    setAllowLevel,
    routine,
    shownRoutine,
    locks,
    selection,
    setSelection,
    phraseOverrides,
    directSet,
    ready,
    countTimes,
    plan,
    views,
    model,
    realization,
    blockedBars,
    warnings,
    peaks,
    resetForSong,
    applyPose,
    applyStep,
    revertDirect,
    applyPattern,
    applyFormation,
    toggleCountLockAt,
    toggleFlagAt,
    regenerateOne,
    nextPhrase,
    flipPhrase,
    fixPhrase,
    newSeed,
    applySeedInput,
  };
}
