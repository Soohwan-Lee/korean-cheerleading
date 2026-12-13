'use client';

import { BuildMotionLibrary } from './BuildMotionLibrary';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BAR_COUNTS,
  type AnalysisAudio,
  type FormationTemplate,
  type MotionLibrary,
  type Routine,
  type RoutinePattern,
  type RoutinePose,
  type RoutineStep,
} from '@kc/shared-domain';
import {
  MAX_MEMBERS,
  MIN_MEMBERS,
  auditRoutine,
  blockEnergy,
  buildPlayback,
  defaultMemberNames,
  exportSongSheet,
  generateSongRoutine,
  realizeRoutine,
  routineToReferenceAnalysis,
  songBlocks,
  songCountTimes,
  FORMATION_LABELS,
  ROUTINE_PATTERN_LABELS,
  ROUTINE_POSE_LABELS,
  SECTION_LABELS,
  applyPhraseLabels,
  fallbackBlockEnergy,
  planPhrases,
  type Difficulty,
  type PhrasePlan,
} from '@kc/gen';
import { useMetronome } from '@/components/player/useMetronome';
import { decodeSong, peaksPerSlice, type DecodedSong } from '@/lib/create/decode';
import {
  regenerateBar,
  restoreLocked,
  bakeBar,
  clearBarLocks,
  withDirectLocks,
  setBarField,
  setPose,
  setStep,
  toggleCountLock,
  toggleFlag,
  lockedCountTotal,
  locksOf,
  type LockMap,
} from '@/lib/create/edit';
import { estimateBeats } from '@/lib/create/estimate';
import { barInfos, countViews, flipOverride, keepFixed, nextCandidate, pinnedOf, sourceText, toggleFixed, type PhraseOverrides } from '@/lib/create/phrases';
import { barLabel } from '@/lib/create/grid';
import { useAudioClock } from '@/lib/create/useAudioClock';
import { BeatsJob } from './BeatsJob';
import { Inspector } from './Inspector';
import { PhraseStrip } from './PhraseStrip';
import { SilhouetteStage } from './SilhouetteStage';
import { Timeline } from './Timeline';
import { SECTION_COLORS, clock } from './labels';
import { useCurrentCount } from './useCurrentCount';

interface SongInfo {
  songId: string;
  title: string;
  hasBeats: boolean;
  command: string;
}

type Grid =
  | { status: 'loading' }
  | { status: 'ready'; audio: AnalysisAudio; source: 'analyzer' | 'estimate' }
  | { status: 'missing' }
  | { status: 'error'; message: string };

type MotionLib =
  | { status: 'loading' }
  | { status: 'ready'; library: MotionLibrary; provisional: boolean; curated: boolean }
  | { status: 'missing'; command: string; message: string }
  | { status: 'error'; message: string };

const SPREAD = { tight: 0.1, mid: 0.5, loose: 1 } as const;
const LOOSENESS_LABEL = { tight: '칼군무', mid: '보통', loose: '느슨' } as const;

interface Selection {
  bar: number;
  count: number;
  track: 'upper' | 'lower';
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Stepper({ value, min, max, onChange, suffix }: { value: number; min: number; max: number; onChange: (v: number) => void; suffix: string }) {
  return (
    <div className="flex h-9 items-center rounded-[10px] border border-line2 bg-white/4">
      <button type="button" aria-label="줄이기" disabled={value <= min} onClick={() => onChange(value - 1)} className="grid size-9 place-items-center text-[16px] text-muted hover:text-fg disabled:opacity-30">
        −
      </button>
      <span className="min-w-[46px] text-center text-[13.5px] font-bold tabular-nums">
        {value}
        <span className="ml-0.5 text-[12px] font-medium text-muted">{suffix}</span>
      </span>
      <button type="button" aria-label="늘리기" disabled={value >= max} onClick={() => onChange(value + 1)} className="grid size-9 place-items-center text-[16px] text-muted hover:text-fg disabled:opacity-30">
        +
      </button>
    </div>
  );
}

export function CreateClient() {
  const clockApi = useAudioClock();
  const { audioRef, timeRef, subscribe, time, playing, duration, rate } = clockApi;

  const [songs, setSongs] = useState<SongInfo[] | null>(null);
  const songsRef = useRef<SongInfo[] | null>(null);
  songsRef.current = songs;
  const [songId, setSongId] = useState<string | null>(null);
  const [grid, setGrid] = useState<Grid>({ status: 'loading' });
  const [decoded, setDecoded] = useState<DecodedSong | null>(null);
  const [decodeFailed, setDecodeFailed] = useState(false);
  const [motion, setMotion] = useState<MotionLib>({ status: 'loading' });

  const [memberCount, setMemberCount] = useState(8);
  const [seedInput, setSeedInput] = useState('kc-2026');
  const [seed, setSeed] = useState('kc-2026');
  const [difficulty, setDifficulty] = useState<Difficulty>('beginner');
  const [routine, setRoutine] = useState<Routine | null>(null);
  const routineRef = useRef<Routine | null>(null);
  const [locks, setLocks] = useState<LockMap>({});
  const locksRef = useRef<LockMap>({});
  const [selection, setSelection] = useState<Selection | null>(null);
  const [allowLevel, setAllowLevel] = useState(false);
  const [phraseOverrides, setPhraseOverrides] = useState<PhraseOverrides>({});
  // 8-counts of real phrases in which a count was edited: they keep the poses they showed, not the phrase
  const [directBars, setDirectBars] = useState<number[]>([]);
  const directRef = useRef<number[]>([]);
  const shownRef = useRef<Routine | null>(null);
  const planRef = useRef<PhrasePlan | null>(null);
  const [compare, setCompare] = useState(false);

  const [looseness, setLooseness] = useState<'tight' | 'mid' | 'loose'>('tight');
  const [skeleton, setSkeleton] = useState(false);
  const [numbers, setNumbers] = useState(false);
  const [topView, setTopView] = useState(true);
  const [metronome, setMetronome] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // phones get a view-only mode: play, the 8-count cards and the exports; editing lives on a big screen
  const [viewOnly, setViewOnly] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const apply = () => setViewOnly(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  const [savingOffset, setSavingOffset] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingSeek = useRef<number | null>(null);

  routineRef.current = routine;
  locksRef.current = locks;
  directRef.current = directBars;

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((m) => (m === message ? null : m)), 2800);
  }, []);

  // ---- motion library (real keypoints) -------------------------------------------------------
  const loadMotion = useCallback(async () => {
    setMotion({ status: 'loading' });
    try {
      const response = await fetch('/api/motion-library', { cache: 'no-store' });
      const data = (await response.json()) as { library?: MotionLibrary; provisional?: boolean; curated?: boolean; error?: string; command?: string; status?: string; reason?: string };
      if (response.ok && data.library) setMotion({ status: 'ready', library: data.library, provisional: data.provisional === true, curated: data.curated === true });
      else if (response.ok && data.status === 'missing') setMotion({ status: 'missing', command: data.command ?? '', message: data.reason ?? '' });
      else setMotion({ status: 'error', message: data.error ?? '모션 라이브러리를 읽지 못했어요.' });
    } catch (error) {
      setMotion({ status: 'error', message: error instanceof Error ? error.message : '모션 라이브러리를 읽지 못했어요.' });
    }
  }, []);

  useEffect(() => {
    void loadMotion();
  }, [loadMotion]);

  // ---- songs -------------------------------------------------------------------------------
  const loadSongs = useCallback(async (select?: string) => {
    const response = await fetch('/api/songs', { cache: 'no-store' });
    const data = (await response.json()) as { songs: SongInfo[] };
    setSongs(data.songs);
    const wanted = select ?? new URLSearchParams(window.location.search).get('song');
    setSongId((current) => {
      if (select) return select;
      if (current) return current;
      return data.songs.find((s) => s.songId === wanted)?.songId ?? (data.songs.find((s) => s.hasBeats) ?? data.songs[0])?.songId ?? null;
    });
  }, []);

  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('t');
    if (raw !== null && Number.isFinite(Number(raw))) pendingSeek.current = Number(raw);
    void loadSongs();
  }, [loadSongs]);

  const song = useMemo(() => songs?.find((s) => s.songId === songId) ?? null, [songs, songId]);

  const loadBeats = useCallback(async (id: string) => {
    try {
      const response = await fetch(`/api/songs/${encodeURIComponent(id)}/beats`, { cache: 'no-store' });
      const data = (await response.json()) as { audio?: AnalysisAudio; error?: string };
      if (response.ok && data.audio) setGrid({ status: 'ready', audio: data.audio, source: 'analyzer' });
      else if (response.status === 404) setGrid({ status: 'missing' });
      else setGrid({ status: 'error', message: data.error ?? '박자 파일을 읽지 못했어요.' });
    } catch (error) {
      setGrid({ status: 'error', message: error instanceof Error ? error.message : '박자 파일을 읽지 못했어요.' });
    }
  }, []);

  useEffect(() => {
    if (!songId) return;
    clockApi.pause();
    clockApi.setRate(1);
    setRoutine(null);
    setLocks({});
    setDirectBars([]);
    setPhraseOverrides({});
    setSelection(null);
    setDecoded(null);
    setDecodeFailed(false);
    setGrid({ status: 'loading' });
    if (songsRef.current?.find((s) => s.songId === songId)?.hasBeats === false) setGrid({ status: 'missing' });
    else void loadBeats(songId);
    const controller = new AbortController();
    decodeSong(`/api/songs/${encodeURIComponent(songId)}/audio`, controller.signal)
      .then(setDecoded)
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.warn('audio decode failed', error);
          setDecodeFailed(true);
        }
      });
    const audio = audioRef.current;
    if (audio) {
      audio.src = `/api/songs/${encodeURIComponent(songId)}/audio`;
      audio.load();
      const seek = pendingSeek.current;
      if (seek !== null) {
        pendingSeek.current = null;
        audio.addEventListener('loadedmetadata', () => clockApi.seek(seek), { once: true });
      }
    }
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId, loadBeats]);

  const reloadBeats = useCallback(() => {
    if (!songId) return;
    void loadBeats(songId);
    void loadSongs(); // clears the "needs analysis" dot
  }, [songId, loadBeats, loadSongs]);

  // ---- grid / generation ---------------------------------------------------------------------
  const audioGrid = grid.status === 'ready' ? grid.audio : null;
  const blocks = useMemo(() => (audioGrid ? songBlocks(audioGrid) : []), [audioGrid]);
  const energy = useMemo(
    () => (decoded && blocks.length ? blockEnergy(decoded.samples, decoded.sampleRate, blocks) : null),
    [decoded, blocks],
  );
  const ready = audioGrid !== null && blocks.length > 0 && (energy !== null || decodeFailed);
  // no decoded audio (file missing or undecodable): read the analyzer's structural sections instead of a flat loudness
  const songEnergy = useMemo(() => energy ?? (audioGrid && blocks.length ? fallbackBlockEnergy(blocks, audioGrid.sections) : null), [energy, audioGrid, blocks]);

  useEffect(() => {
    if (!ready || !audioGrid) return;
    const members = defaultMemberNames(memberCount);
    const result = generateSongRoutine(audioGrid, {
      seed,
      members,
      difficulty,
      title: `${song?.title ?? '노래'} 응원단 안무`,
      energy: songEnergy ?? undefined,
    });
    setRoutine(restoreLocked(result.routine, routineRef.current, withDirectLocks(locksRef.current, directRef.current)));
    // generation inputs only; edits live in `routine`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, audioGrid, songEnergy, memberCount, seed, difficulty]);

  const countTimes = useMemo(() => songCountTimes(blocks), [blocks]);
  // real mined 8-/4-count phrases chosen per 8-count; the routine as danced takes their pose labels
  const directSet = useMemo(() => new Set(directBars), [directBars]);
  const phraseInfos = useMemo(() => (routine ? barInfos(routine, songEnergy, locks, directSet) : null), [routine, songEnergy, locks, directSet]);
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
  const views = useMemo(() => countViews(plan, motion.status === 'ready' ? motion.library : null), [plan, motion]);
  const model = useMemo(() => (shownRoutine && countTimes.length >= shownRoutine.bars.length * BAR_COUNTS ? buildPlayback(shownRoutine, countTimes) : null), [shownRoutine, countTimes]);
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
  const peaks = useMemo(() => {
    if (!decoded || !blocks.length) return null;
    // 4 slices per count so the lane reads as a waveform rather than one block per beat
    const end = blocks[blocks.length - 1].end;
    const fine = countTimes.flatMap((t, k) => {
      const next = countTimes[k + 1] ?? end;
      return [0, 1, 2, 3].map((j) => t + ((next - t) * j) / 4);
    });
    return peaksPerSlice(decoded.samples, decoded.sampleRate, fine, end);
  }, [decoded, blocks, countTimes]);

  const current = useCurrentCount(model, timeRef);
  // the pose label follows what the dancers are doing: they start the snap into a count ~0.17 s before its beat
  const lookAhead = model ? Math.min(0.17, 0.45 * model.period) : 0;
  const moving = useCurrentCount(model, timeRef, lookAhead);
  const poseBar = shownRoutine?.bars[Math.min(moving.bar, shownRoutine.bars.length - 1)];
  const activeBar = Math.min(selection?.bar ?? current.bar, (shownRoutine?.bars.length ?? 1) - 1);

  useMetronome({
    enabled: metronome,
    playing,
    rate,
    beats: audioGrid?.beats ?? [],
    downbeats: audioGrid ? audioGrid.counts.filter((c) => c.count === 1).map((c) => c.t) : [],
    timeRef,
  });

  // ---- edits ---------------------------------------------------------------------------------
  /**
   * Editing a count of a real-phrase 8-count turns that 8-count into "직접 편집": the poses it showed are copied into
   * the routine first, so only the edited count changes. Returns the routine to edit.
   */
  const toDirect = useCallback((r: Routine, bars: number[]): Routine => {
    const fresh = bars.filter((b) => planRef.current?.bars[b] && !directRef.current.includes(b));
    if (!fresh.length || !shownRef.current) return r;
    const shown = shownRef.current;
    const baked = fresh.reduce((acc, b) => bakeBar(acc, shown, b), r);
    setDirectBars((d) => [...new Set([...d, ...fresh])].sort((a, b) => a - b));
    flash(`${fresh.map((b) => b + 1).join(', ')}번째 8카운트를 직접 편집으로 바꿨어요. ‘실제 구절로’를 누르면 되돌려요.`);
    return baked;
  }, [flash]);
  const applyPose = useCallback((bar: number, count: number, pose: RoutinePose) => {
    const r = routineRef.current;
    if (!r) return;
    const phraseBar = !!planRef.current?.bars[bar] || directRef.current.includes(bar);
    // motif repeats change together only for ordinary bars; a real phrase is its own 8-count
    const motif = r.bars[bar].motifId;
    const synced = !phraseBar && motif ? r.bars.flatMap((b, i) => (b.motifId === motif ? [i] : [])) : [bar];
    const next = setPose(toDirect(r, [bar, ...synced]), locksRef.current, bar, count, pose, !phraseBar);
    setRoutine(next.routine);
    setLocks(next.locks);
  }, [toDirect]);
  const applyStep = useCallback((bar: number, count: number, step: RoutineStep) => {
    const r = routineRef.current;
    if (!r) return;
    const next = setStep(toDirect(r, [bar]), locksRef.current, bar, count, step);
    setRoutine(next.routine);
    setLocks(next.locks);
  }, [toDirect]);
  const revertDirect = useCallback((bar: number) => {
    setDirectBars((d) => d.filter((b) => b !== bar));
    setLocks((l) => clearBarLocks(l, bar));
    flash(`${bar + 1}번째 8카운트를 실제 구절로 되돌렸어요.`);
  }, [flash]);
  const applyPattern = useCallback((bar: number, pattern: RoutinePattern) => {
    setRoutine((r) => (r ? setBarField(r, bar, 'pattern', pattern) : r));
  }, []);
  const applyFormation = useCallback((bar: number, formation: FormationTemplate) => {
    setRoutine((r) => (r ? setBarField(r, bar, 'formation', formation) : r));
  }, []);
  const regenerateOne = useCallback(
    (bar: number) => {
      const r = routineRef.current;
      if (!r) return;
      try {
        const nextSeed = `${seed}:${bar}:${Math.floor(Math.random() * 1e6)}`;
        setRoutine(regenerateBar(r, locksRef.current, bar, nextSeed, difficulty));
        if (motion.status === 'ready' && phraseInfos) setPhraseOverrides((o) => (o[bar]?.locked ? o : nextCandidate(motion.library, phraseInfos, o, bar, seed, allowLevel)));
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

  const seekCount = useCallback(
    (bar: number, count: number) => {
      const t = countTimes[bar * BAR_COUNTS + count - 1];
      if (t !== undefined) clockApi.seek(t);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [countTimes],
  );

  // ---- keyboard --------------------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        clockApi.toggle();
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && model) {
        e.preventDefault();
        const k = Math.max(0, current.k) + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? BAR_COUNTS : 1);
        const t = countTimes[Math.min(Math.max(0, k), countTimes.length - 1)];
        clockApi.seek(t);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, current.k, countTimes]);

  // ---- export ----------------------------------------------------------------------------------
  const exportSheet = () => {
    if (!shownRoutine || !audioGrid) return;
    download(`${song?.title ?? 'routine'}-8count.md`, exportSongSheet(shownRoutine, countTimes, { songTitle: song?.title ?? '노래', seed }), 'text/markdown');
  };
  const exportReference = () => {
    if (!shownRoutine || !audioGrid) return;
    const doc = routineToReferenceAnalysis(shownRoutine, countTimes, audioGrid, { title: shownRoutine.title, seed, realization });
    download(`${song?.title ?? 'routine'}-reference.kc-analysis-v3.json`, JSON.stringify(doc), 'application/json');
  };

  const upload = async (file: File) => {
    const form = new FormData();
    form.set('file', file);
    const response = await fetch('/api/songs', { method: 'POST', body: form });
    const data = (await response.json()) as { song?: SongInfo; error?: string };
    if (!response.ok || !data.song) {
      flash(data.error ?? '업로드에 실패했어요.');
      return;
    }
    await loadSongs(data.song.songId);
    flash(`"${data.song.title}"을(를) 올렸어요.`);
  };

  const estimate = () => {
    if (!decoded) return;
    const audio = estimateBeats(decoded.samples, decoded.sampleRate);
    if (!audio) flash('박자를 추정하지 못했어요. 박자 분석을 실행해 주세요.');
    else setGrid({ status: 'ready', audio, source: 'estimate' });
  };

  const shiftCountOne = async (delta: number) => {
    if (!audioGrid || !songId || grid.status !== 'ready' || grid.source !== 'analyzer') return;
    const offset = (audioGrid.countOffset + delta + 8) % 8;
    setSavingOffset(true);
    try {
      const response = await fetch(`/api/songs/${encodeURIComponent(songId)}/beats`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ countOffset: offset }),
      });
      const data = (await response.json()) as { audio?: AnalysisAudio; error?: string };
      if (!response.ok || !data.audio) throw new Error(data.error ?? '저장하지 못했어요.');
      setGrid({ status: 'ready', audio: data.audio, source: 'analyzer' });
      flash(offset === 0 ? '1카운트 위치를 처음 박으로 되돌렸어요.' : `1카운트를 ${offset}박 옮겼어요. 안무가 새 박자에 맞춰 다시 만들어져요.`);
    } catch (error) {
      flash(error instanceof Error ? error.message : '저장하지 못했어요.');
    } finally {
      setSavingOffset(false);
    }
  };

  // ---- render ----------------------------------------------------------------------------------
  const curBarSpec = routine?.bars[Math.min(current.bar, routine.bars.length - 1)];
  const bpmText = audioGrid ? `${audioGrid.bpm.toFixed(1)} BPM` : '';
  const estimated = grid.status === 'ready' && grid.source === 'estimate';
  const stageMessage =
    motion.status === 'loading' || (audioGrid && !ready)
      ? '박자와 동작 데이터를 불러오는 중…'
      : !song
        ? '위에서 노래를 올리면 8카운트 안무가 만들어져요'
        : grid.status === 'loading'
          ? '박자를 불러오는 중…'
          : audioGrid && !realization
            ? motion.status === 'ready'
              ? '안무를 만드는 중…'
              : null
            : null;

  return (
    <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-3 px-5 pb-6 pt-4">
      <audio ref={audioRef} preload="auto" className="hidden" />

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(songs ?? []).map((s) => (
            <button key={s.songId} type="button" className="chip h-9 px-3.5 text-[13.5px]" data-on={s.songId === songId} onClick={() => setSongId(s.songId)}>
              {s.title}
              {!s.hasBeats && <span className="size-1.5 rounded-full bg-good" title="박자 분석 필요" />}
            </button>
          ))}
          <input
            ref={fileInput}
            type="file"
            accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = '';
            }}
          />
          {!viewOnly && (
            <button type="button" className="chip h-9 px-3.5 text-[13.5px]" onClick={() => fileInput.current?.click()}>
              + 노래 올리기
            </button>
          )}
        </div>
        {viewOnly && (
          <p className="w-full text-[12.5px] leading-relaxed text-faint" data-testid="view-only-note">
            폰에서는 보기 전용이에요. 재생하고, 8카운트별 동작을 보고, 표를 받을 수 있어요. 안무를 고치거나 새로 만드는 건 큰 화면에서 해 주세요.
          </p>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!viewOnly && (
            <>
          <Stepper value={memberCount} min={MIN_MEMBERS} max={MAX_MEMBERS} onChange={setMemberCount} suffix="명" />
          <div className="flex rounded-[10px] border border-line2 bg-white/4 p-0.5 text-[12.5px] font-semibold" title="동작 난이도">
            {(['beginner', 'advanced'] as const).map((d) => (
              <button key={d} type="button" onClick={() => setDifficulty(d)} className={`h-8 rounded-lg px-3 transition-colors ${difficulty === d ? 'bg-white/12 text-fg' : 'text-muted hover:text-fg'}`}>
                {d === 'beginner' ? '입문' : '숙련'}
              </button>
            ))}
          </div>
          <div className="flex rounded-[10px] border border-line2 bg-white/4 p-0.5 text-[12.5px] font-semibold" title="같은 동작을 하는 사람들이 얼마나 똑같이 움직이는지. 칼군무는 같은 실제 동작을 함께 쓰고, 느슨은 사람마다 자기 동작을 써요.">
            {(['tight', 'mid', 'loose'] as const).map((d) => (
              <button key={d} type="button" onClick={() => setLooseness(d)} className={`h-8 rounded-lg px-2.5 transition-colors ${looseness === d ? 'bg-white/12 text-fg' : 'text-muted hover:text-fg'}`}>
                {LOOSENESS_LABEL[d]}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="chip h-9 px-3 text-[12.5px]"
            data-on={allowLevel}
            aria-pressed={allowLevel}
            onClick={() => setAllowLevel((v) => !v)}
            title="무릎 꿇기·웅크리기·다리 들기가 들어간 실제 동작도 쓸 수 있게 해요. 쓰이면 해당 8카운트 카드에 ‘레벨’이라고 표시돼요."
          >
            레벨 동작 허용
          </button>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              setSeed(seedInput.trim() || 'kc');
            }}
          >
            <label className="flex h-9 items-center gap-2 rounded-[10px] border border-line2 bg-white/4 pl-3 pr-1 text-[12px] font-semibold text-faint" title="같은 번호와 설정이면 같은 안무가 나와요. 번호를 바꾸면 다른 안무가 나와요.">
              안무 번호
              <input value={seedInput} onChange={(e) => setSeedInput(e.target.value)} className="h-7 w-[104px] rounded-md bg-black/30 px-2 text-[13px] font-semibold text-fg outline-none focus:ring-1 focus:ring-accent" aria-label="안무 번호" />
            </label>
            <button
              type="submit"
              className="btn"
              onClick={() => setPhraseOverrides((o) => keepFixed(o))}
              title="같은 번호와 설정이면 같은 안무가 나와요. 잠근 칸과 ‘고정’한 8카운트는 그대로 둡니다."
            >
              전체 다시 만들기
            </button>
            <button
              type="button"
              className="btn"
              title="새 번호로 다시 만들기"
              aria-label="새 번호로 다시 만들기"
              onClick={() => {
                const next = `kc-${Math.floor(Math.random() * 9000 + 1000)}`;
                setSeedInput(next);
                setSeed(next);
                setPhraseOverrides((o) => keepFixed(o));
              }}
            >
              <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M16.5 10a6.5 6.5 0 1 1-2-4.7" />
                <path d="M16.5 3.5v3.3h-3.3" />
              </svg>
            </button>
          </form>
            </>
          )}
          <button type="button" className="btn" onClick={exportSheet} disabled={!routine} title="연습할 때 나눠 줄 8카운트별 동작표를 내려받아요">
            8카운트표 받기
          </button>
          <button type="button" className="btn" onClick={exportReference} disabled={!routine} title="만든 안무를 파일로 저장해요. 분석 화면의 “기준 안무와 비교”에서 이 파일을 불러오면, 같은 박자에 맞춰 단원별로 비교해요.">
            기준 안무 파일 받기
          </button>
        </div>
      </div>

      {song && grid.status === 'missing' && (
        <BeatsJob key={song.songId} songId={song.songId} title={song.title} onReady={reloadBeats} canEstimate={!!decoded} onEstimate={estimate} flash={flash} />
      )}
      {grid.status === 'error' && (
        <div className="panel mx-auto w-full max-w-[720px] p-8">
          <h2 className="text-[18px] font-extrabold">박자 파일을 읽지 못했어요</h2>
          <p className="mt-2 text-[13.5px] text-miss">{grid.message}</p>
          <button type="button" className="btn mt-4" onClick={() => songId && void loadBeats(songId)}>다시 시도</button>
        </div>
      )}
      {songs !== null && songs.length === 0 && (
        <div className="panel mx-auto w-full max-w-[720px] p-8 text-center">
          <h2 className="text-[20px] font-extrabold">아직 노래가 없어요</h2>
          <p className="mt-2 text-[14px] text-muted">{viewOnly ? '노래는 큰 화면에서 올릴 수 있어요. 올려 둔 노래가 생기면 여기서 볼 수 있어요.' : 'mp3 파일을 올리면 박자와 8카운트를 찾아 줘요.'}</p>
          {!viewOnly && <button type="button" className="btn btn-primary mt-4" onClick={() => fileInput.current?.click()}>노래 올리기</button>}
        </div>
      )}

      {grid.status !== 'missing' && grid.status !== 'error' && (
        <>
          <div className="grid min-h-0 gap-3 xl:grid-cols-[minmax(0,1fr)_372px]" style={{ height: 'clamp(430px, calc(100dvh - 408px), 760px)' }}>
            <div className="panel relative min-h-0 overflow-hidden">
              <SilhouetteStage
                real={realization}
                timeRef={timeRef}
                subscribe={subscribe}
                skeleton={skeleton}
                numbers={numbers}
                topView={topView}
                formationLabel={curBarSpec ? FORMATION_LABELS[curBarSpec.formation] : '-'}
              />
              {stageMessage && (
                <div className="absolute inset-0 grid place-items-center bg-bg/55 text-[13.5px] font-medium text-muted backdrop-blur-[2px]">{stageMessage}</div>
              )}
              {motion.status === 'missing' && <MotionMissing command={motion.command} onRetry={() => void loadMotion()} />}
              {motion.status === 'error' && (
                <div className="absolute inset-x-0 top-1/3 mx-auto w-[min(520px,90%)] rounded-xl border border-line2 bg-raised/95 p-5 text-[13.5px]">
                  <div className="font-bold text-miss">모션 라이브러리를 읽지 못했어요</div>
                  <p className="mt-1 text-muted">{motion.message}</p>
                  <button type="button" className="btn mt-3" onClick={() => void loadMotion()}>다시 시도</button>
                </div>
              )}

              {/* HUD: where we are */}
              {routine && curBarSpec && (
                <div className="pointer-events-none absolute bottom-4 left-4 flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg px-2.5 py-1 text-[12.5px] font-bold backdrop-blur" style={{ background: `${SECTION_COLORS[curBarSpec.section]}2e`, color: SECTION_COLORS[curBarSpec.section], boxShadow: `inset 0 0 0 1px ${SECTION_COLORS[curBarSpec.section]}66` }}>
                      {SECTION_LABELS[curBarSpec.section].replace(/\(.*\)/, '')}
                    </span>
                    <span className="rounded-lg bg-black/45 px-2.5 py-1 text-[12.5px] font-semibold text-muted backdrop-blur">
                      {audioGrid ? barLabel(audioGrid, current.bar) : `${current.bar + 1}번째 8카운트`}
                    </span>
                  </div>
                  <div className="flex items-end gap-3">
                    <div key={current.k} data-testid="count-digit" data-k={current.k} className="animate-pop text-[64px] font-black leading-[0.85] tracking-tight text-white drop-shadow-[0_2px_18px_rgba(124,131,255,0.55)]">
                      {current.k < 0 ? '–' : current.count}
                    </div>
                    <div className="mb-1 flex gap-1">
                      {Array.from({ length: BAR_COUNTS }, (_, i) => (
                        <span key={i} className="h-1.5 w-4 rounded-full" style={{ background: current.k >= 0 && i + 1 <= current.count ? '#fff' : 'rgba(255,255,255,0.2)', opacity: i + 1 === current.count ? 1 : 0.75 }} />
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-semibold">
                    <span className="rounded-md bg-black/45 px-2 py-0.5 text-muted backdrop-blur">{ROUTINE_PATTERN_LABELS[curBarSpec.pattern]}</span>
                    <span className="rounded-md bg-black/45 px-2 py-0.5 text-muted backdrop-blur">{FORMATION_LABELS[curBarSpec.formation]}</span>
                    {moving.k >= 0 && poseBar && <span className="rounded-md bg-black/45 px-2 py-0.5 text-fg backdrop-blur" title="춤추는 사람들이 지금 만들고 있는 동작이에요. 박 직전 0.17초부터 다음 동작으로 넘어가요.">{ROUTINE_POSE_LABELS[poseBar.upper[moving.count - 1]]}</span>}
                  </div>
                </div>
              )}

              {/* data provenance + overlays */}
              <div className="absolute right-4 top-3 flex max-w-[60%] flex-wrap items-center justify-end gap-1.5">
                {motion.status === 'ready' && (
                  <span
                    className="rounded-md bg-black/50 px-2 py-1 text-[11.5px] font-bold backdrop-blur"
                    style={{ color: motion.provisional ? '#ff9a3d' : '#3ccb7f' }}
                    title={
                      motion.provisional
                        ? `임시 모션 라이브러리: 분석된 영상 ${motion.library.sources.length}개에서 박자마다 잘라 모은 실제 사람 동작이에요. 자동 라벨이라 틀린 동작이 섞였을 수 있어요.`
                        : `분석기가 만든 모션 라이브러리(영상 ${motion.library.sources.length}개)`
                    }
                  >
                    {motion.provisional ? '임시 라이브러리' : '모션 라이브러리'} · 영상 {motion.library.sources.length}개
                  </span>
                )}
                {motion.status === 'ready' && (
                  <Link href="/create/library" className="rounded-md bg-black/50 px-2 py-1 text-[11.5px] font-bold text-accent backdrop-blur hover:text-fg" title="영상 속 동작 조각을 보고 틀린 것을 제외하거나 바로잡아요 (검수 결과는 이 컴퓨터에만 저장돼요)">
                    동작 검수{motion.curated ? ' ✓' : ''}
                  </Link>
                )}
                {plan && realization && (
                  <span
                    className="rounded-md bg-black/50 px-2 py-1 text-[11.5px] font-bold backdrop-blur"
                    style={{ color: plan.stats.phrase8Bars + plan.stats.phrase4Bars > 0 ? '#3ccb7f' : '#ff9a3d' }}
                    title={`영상 속 사람이 실제로 춘 8카운트/4카운트 구절을 그대로 이어 붙였어요. 칸 기준 ${Math.round((100 * realization.stats.phraseCounts) / Math.max(1, realization.stats.counts))}%가 실제 구절이고, 나머지는 자세별 동작이에요.`}
                  >
                    실제 구절 {plan.stats.phrase8Bars + plan.stats.phrase4Bars}/{plan.stats.bars}
                  </span>
                )}
                {realization && realization.stats.substituted > 0 && (
                  <span className="rounded-md bg-black/50 px-2 py-1 text-[11.5px] font-bold text-good backdrop-blur" title="라이브러리에 그 자세(또는 좌우 반전)가 없어 가장 가까운 동작으로 대신 보여준 칸이에요.">
                    대체 동작 {realization.stats.substituted}칸
                  </span>
                )}
              </div>
              <div className="absolute bottom-3 right-4 flex gap-1.5">
                <button type="button" className="chip bg-black/45 backdrop-blur" data-on={topView} onClick={() => setTopView((v) => !v)} title="위에서 본 대형">대형도</button>
                <button type="button" className="chip bg-black/45 backdrop-blur" data-on={skeleton} onClick={() => setSkeleton((v) => !v)} title="COCO-17 스켈레톤 겹쳐 보기">스켈레톤</button>
                <button type="button" className="chip bg-black/45 backdrop-blur" data-on={numbers} onClick={() => setNumbers((v) => !v)}>번호</button>
                <button type="button" className="chip bg-black/45 backdrop-blur" data-on={metronome} onClick={() => setMetronome((v) => !v)} title="분석된 박자에 맞춰 클릭음을 냅니다. 1카운트는 높은 소리예요.">메트로놈</button>
              </div>
              {toast && <div className="animate-pop absolute bottom-14 left-1/2 -translate-x-1/2 rounded-xl border border-line2 bg-raised px-4 py-2 text-[13px] font-medium shadow-[var(--shadow-pop)]">{toast}</div>}
            </div>

            {routine && audioGrid && !viewOnly ? (
              <Inspector
                routine={shownRoutine ?? routine}
                countTimes={countTimes}
                locks={locks}
                bar={activeBar}
                selection={selection}
                currentCount={current.bar === activeBar && current.k >= 0 ? current.count : null}
                warnings={warnings}
                onSelect={setSelection}
                following={selection === null}
                currentBar={current.bar}
                onFollow={() => setSelection(null)}
                onPose={applyPose}
                onStep={applyStep}
                onPattern={applyPattern}
                onFormation={applyFormation}
                onToggleCountLock={(bar, track, count) => {
                  // a locked pose would block the phrase: convert first so the other counts keep their look
                  if (track === 'upper' && !locksRef.current[bar]?.upper.includes(count) && routineRef.current) setRoutine(toDirect(routineRef.current, [bar]));
                  setLocks((l) => toggleCountLock(l, bar, track, count));
                }}
                onToggleFlag={(bar, flag) => setLocks((l) => toggleFlag(l, bar, flag))}
                onRegenerate={regenerateOne}
                onSeekCount={seekCount}
                views={views?.[activeBar] ?? null}
                kind={views?.[activeBar] ? 'real' : directSet.has(activeBar) ? 'direct' : 'holds'}
                source={plan?.bars[activeBar] ? plan.bars[activeBar]!.slots.map((sl) => sourceText(sl)).join(' + ') : null}
                onRevert={revertDirect}
              />
            ) : (
              <div className={`panel hidden ${viewOnly ? '' : 'xl:block'}`} />
            )}
          </div>

          {/* transport */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1">
            <button type="button" onClick={clockApi.toggle} disabled={!audioGrid} aria-label={playing ? '일시정지' : '재생'} title="재생 / 일시정지 (Space)" className="grid size-10 place-items-center rounded-full bg-fg text-bg transition-transform hover:scale-105 active:scale-95 disabled:opacity-40">
              {playing ? (
                <svg viewBox="0 0 20 20" className="size-[18px]" fill="currentColor"><rect x="4.5" y="3.5" width="4" height="13" rx="1.2" /><rect x="11.5" y="3.5" width="4" height="13" rx="1.2" /></svg>
              ) : (
                <svg viewBox="0 0 20 20" className="size-[18px]" fill="currentColor"><path d="M6 3.8v12.4a.8.8 0 0 0 1.2.7l10-6.2a.8.8 0 0 0 0-1.4l-10-6.2A.8.8 0 0 0 6 3.8Z" /></svg>
              )}
            </button>
            <div className="leading-tight">
              <div className="text-[15px] font-bold tabular-nums">
                {clock(time)} <span className="font-medium text-faint">/ {clock(duration)}</span>
              </div>
              <div className="text-[11.5px] font-medium text-muted">{current.k >= 0 ? `${audioGrid ? barLabel(audioGrid, current.bar) : ''} · ${current.count}카운트` : '카운트 시작 전'}</div>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(duration, 0.01)}
              step={0.01}
              value={Math.min(time, duration || 0)}
              onChange={(e) => clockApi.seek(Number(e.target.value))}
              aria-label="재생 위치"
              className="h-1 min-w-[220px] flex-1 accent-[var(--color-accent)]"
            />
            <div className="flex items-center gap-1.5">
              {[0.5, 0.75, 1].map((r) => (
                <button key={r} type="button" className="chip" data-on={rate === r} onClick={() => clockApi.setRate(r)}>
                  {r}×
                </button>
              ))}
            </div>
            {audioGrid && (
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                <span className="font-bold text-fg">{bpmText}</span>
                <span className="hidden 2xl:inline">· {blocks.length}개 8카운트 · {clock(blocks[0]?.start ?? 0)} 시작</span>
                {estimated ? (
                  <span className="rounded-md bg-good/15 px-2 py-0.5 text-[11.5px] font-bold text-good" title="브라우저에서 간단히 추정한 박자예요. 정확한 분석은 박자 분석을 실행하세요.">임시 추정</span>
                ) : (
                  <span className="rounded-md bg-perfect/15 px-2 py-0.5 text-[11.5px] font-bold text-perfect" title="beat-this 박자 분석 결과(beats.json)">분석 박자</span>
                )}
                {!viewOnly && <span className="flex items-center overflow-hidden rounded-lg border border-line2 text-[11.5px] font-semibold" title="들리는 “하나”가 화면의 1과 다르면 한 박씩 옮겨요. 저장되고 안무가 새 박자에 맞춰 다시 만들어져요.">
                  <button type="button" className="h-7 px-2 hover:bg-white/8 disabled:opacity-30" disabled={estimated || savingOffset} onClick={() => void shiftCountOne(-1)}>◀</button>
                  <span className="px-1 text-faint">1카운트 위치</span>
                  <button type="button" className="h-7 px-2 hover:bg-white/8 disabled:opacity-30" disabled={estimated || savingOffset} onClick={() => void shiftCountOne(1)}>▶</button>
                </span>}
              </div>
            )}
            <div className="hidden text-[11.5px] text-faint xl:block">
              <span className="kbd">Space</span> 재생 <span className="kbd ml-2">←</span>
              <span className="kbd">→</span> 카운트 이동 <span className="kbd ml-1">Shift</span> 8카운트
              {lockedCountTotal(locks) > 0 && <span className="ml-3 text-great">잠금 {lockedCountTotal(locks)}곳</span>}
            </div>
          </div>

          {shownRoutine && model && (
            <PhraseStrip
              plan={plan}
              routine={shownRoutine}
              library={motion.status === 'ready' ? motion.library : null}
              real={realization}
              overrides={phraseOverrides}
              blocked={blockedBars}
              countTimes={countTimes}
              currentBar={Math.min(Math.max(0, current.bar), shownRoutine.bars.length - 1)}
              compare={compare}
              onToggleCompare={() => setCompare((v) => !v)}
              onSeekBar={(bar) => {
                setSelection(null);
                clockApi.seek(countTimes[bar * BAR_COUNTS]);
              }}
              onNext={nextPhrase}
              onFlip={flipPhrase}
              onToggleFix={fixPhrase}
              onRevert={revertDirect}
              readOnly={viewOnly}
            />
          )}

          {routine && model && viewOnly ? null : routine && model ? (
            <Timeline
              routine={shownRoutine ?? routine}
              model={model}
              peaks={peaks}
              locks={locks}
              selection={selection}
              currentBar={current.bar}
              currentCount={current.k >= 0 ? current.count : 0}
              timeRef={timeRef}
              playing={playing}
              views={views}
              direct={directSet}
              onSelect={(s) => {
                setSelection(s);
                seekCount(s.bar, s.count);
              }}
              onSeekBar={(bar) => {
                setSelection(null);
                clockApi.seek(countTimes[bar * BAR_COUNTS]);
              }}
            />
          ) : (
            <div className="panel grid h-[200px] place-items-center px-4 text-center text-[13px] text-faint">{song ? '타임라인 준비 중…' : '노래를 올리면 8카운트별 타임라인이 여기에 나와요'}</div>
          )}
        </>
      )}
    </div>
  );
}

function MotionMissing({ command, onRetry }: { command: string; onRetry: () => void; flash?: (m: string) => void }) {
  return (
    <div className="absolute inset-x-0 top-[22%] z-10 mx-auto flex w-[min(620px,92%)] flex-col gap-3 rounded-2xl border border-line2 bg-raised/95 p-5 shadow-[var(--shadow-pop)] sm:p-6">
      <div>
        <div className="eyebrow mb-1.5">안무를 사람 모습으로 보려면</div>
        <h2 className="text-[18px] font-extrabold tracking-tight">먼저 실제 동작을 모아야 해요</h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">
          분석된 영상 속 실제 사람의 동작을 모아 두면, 만든 안무를 그 동작으로 보여줘요. 라이브러리에서 영상을 먼저 분석한 뒤 아래 버튼을 한 번 눌러 주세요. 만든 파일은 이 컴퓨터에만 저장돼요.
        </p>
      </div>
      <BuildMotionLibrary command={command} onDone={onRetry} />
    </div>
  );
}
