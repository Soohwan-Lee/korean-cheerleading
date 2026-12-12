'use client';

import dynamic from 'next/dynamic';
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
  MAX_MEMBERS,
  MIN_MEMBERS,
  auditRoutine,
  blockEnergy,
  buildPlayback,
  defaultMemberNames,
  exportSongSheet,
  generateSongRoutine,
  routineToReferenceAnalysis,
  songBlocks,
  songCountTimes,
  FORMATION_LABELS,
  ROUTINE_PATTERN_LABELS,
  ROUTINE_POSE_LABELS,
  SECTION_LABELS,
  type Difficulty,
} from '@kc/gen';
import { useMetronome } from '@/components/player/useMetronome';
import { decodeSong, peaksPerSlice, type DecodedSong } from '@/lib/create/decode';
import {
  regenerateBar,
  restoreLocked,
  setBarField,
  setPose,
  setStep,
  toggleCountLock,
  toggleFlag,
  lockedCountTotal,
  type LockMap,
} from '@/lib/create/edit';
import { estimateBeats } from '@/lib/create/estimate';
import { useAudioClock } from '@/lib/create/useAudioClock';
import { Inspector } from './Inspector';
import { Timeline } from './Timeline';
import { SECTION_COLORS, clock } from './labels';
import { useCurrentCount } from './useCurrentCount';
import type { CameraPreset } from './stage/Stage3D';

const Stage3D = dynamic(() => import('./stage/Stage3D'), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-[13px] text-faint">3D 무대를 불러오는 중…</div>,
});

interface SongInfo {
  songId: string;
  title: string;
  hasBeats: boolean;
  command: string;
}

type Grid =
  | { status: 'loading' }
  | { status: 'ready'; audio: AnalysisAudio; source: 'analyzer' | 'estimate' }
  | { status: 'missing'; command: string; message: string }
  | { status: 'error'; message: string };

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
  const { audioRef, timeRef, time, playing, duration, rate } = clockApi;

  const [songs, setSongs] = useState<SongInfo[] | null>(null);
  const [songId, setSongId] = useState<string | null>(null);
  const [grid, setGrid] = useState<Grid>({ status: 'loading' });
  const [decoded, setDecoded] = useState<DecodedSong | null>(null);
  const [decodeFailed, setDecodeFailed] = useState(false);

  const [memberCount, setMemberCount] = useState(8);
  const [seedInput, setSeedInput] = useState('kc-2026');
  const [seed, setSeed] = useState('kc-2026');
  const [difficulty, setDifficulty] = useState<Difficulty>('beginner');
  const [routine, setRoutine] = useState<Routine | null>(null);
  const routineRef = useRef<Routine | null>(null);
  const [locks, setLocks] = useState<LockMap>({});
  const locksRef = useRef<LockMap>({});
  const [selection, setSelection] = useState<Selection | null>(null);

  const [camera, setCamera] = useState<CameraPreset>('front');
  useEffect(() => {
    const cam = new URLSearchParams(window.location.search).get('cam');
    if (cam === 'front' || cam === 'top' || cam === 'close') setCamera(cam);
  }, []);
  const [skeleton, setSkeleton] = useState(false);
  const [labels, setLabels] = useState(false);
  const [metronome, setMetronome] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  routineRef.current = routine;
  locksRef.current = locks;

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((m) => (m === message ? null : m)), 2600);
  }, []);

  // ---- songs -------------------------------------------------------------------------------
  const loadSongs = useCallback(async (select?: string) => {
    const response = await fetch('/api/songs', { cache: 'no-store' });
    const data = (await response.json()) as { songs: SongInfo[] };
    setSongs(data.songs);
    setSongId((current) => select ?? current ?? (data.songs.find((s) => s.hasBeats) ?? data.songs[0])?.songId ?? null);
  }, []);

  useEffect(() => {
    void loadSongs();
  }, [loadSongs]);

  const song = useMemo(() => songs?.find((s) => s.songId === songId) ?? null, [songs, songId]);

  const loadBeats = useCallback(async (id: string) => {
    setGrid({ status: 'loading' });
    try {
      const response = await fetch(`/api/songs/${encodeURIComponent(id)}/beats`, { cache: 'no-store' });
      const data = (await response.json()) as { audio?: AnalysisAudio; command?: string; error?: string };
      if (response.ok && data.audio) setGrid({ status: 'ready', audio: data.audio, source: 'analyzer' });
      else if (response.status === 404 && data.command) setGrid({ status: 'missing', command: data.command, message: data.error ?? '' });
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
    setSelection(null);
    setDecoded(null);
    setDecodeFailed(false);
    void loadBeats(songId);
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
    }
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId, loadBeats]);

  // ---- grid / generation ---------------------------------------------------------------------
  const audioGrid = grid.status === 'ready' ? grid.audio : null;
  const blocks = useMemo(() => (audioGrid ? songBlocks(audioGrid) : []), [audioGrid]);
  const energy = useMemo(
    () => (decoded && blocks.length ? blockEnergy(decoded.samples, decoded.sampleRate, blocks) : null),
    [decoded, blocks],
  );
  const ready = audioGrid !== null && blocks.length > 0 && (energy !== null || decodeFailed);

  useEffect(() => {
    if (!ready || !audioGrid) return;
    const members = defaultMemberNames(memberCount);
    const result = generateSongRoutine(audioGrid, {
      seed,
      members,
      difficulty,
      title: `${song?.title ?? '노래'} 응원단 안무`,
      energy: energy ?? undefined,
    });
    setRoutine(restoreLocked(result.routine, routineRef.current, locksRef.current));
    // generation inputs only; edits live in `routine`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, audioGrid, energy, memberCount, seed, difficulty]);

  const countTimes = useMemo(() => songCountTimes(blocks), [blocks]);
  const model = useMemo(() => (routine && countTimes.length >= routine.bars.length * BAR_COUNTS ? buildPlayback(routine, countTimes) : null), [routine, countTimes]);
  const audit = useMemo(() => (routine ? auditRoutine(routine) : null), [routine]);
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
  const activeBar = Math.min(selection?.bar ?? current.bar, (routine?.bars.length ?? 1) - 1);

  useMetronome({
    enabled: metronome,
    playing,
    rate,
    beats: audioGrid?.beats ?? [],
    downbeats: audioGrid?.downbeats ?? [],
    timeRef,
  });

  // ---- edits ---------------------------------------------------------------------------------
  const applyPose = useCallback((bar: number, count: number, pose: RoutinePose) => {
    const r = routineRef.current;
    if (!r) return;
    const next = setPose(r, locksRef.current, bar, count, pose);
    setRoutine(next.routine);
    setLocks(next.locks);
  }, []);
  const applyStep = useCallback((bar: number, count: number, step: RoutineStep) => {
    const r = routineRef.current;
    if (!r) return;
    const next = setStep(r, locksRef.current, bar, count, step);
    setRoutine(next.routine);
    setLocks(next.locks);
  }, []);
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
        flash(`${bar + 1}번째 8카운트를 다시 만들었어요.`);
      } catch (error) {
        flash(error instanceof Error ? error.message : '다시 만들지 못했어요.');
      }
    },
    [seed, difficulty, flash],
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
        const k = Math.max(0, current.k) + (e.key === 'ArrowRight' ? 1 : -1);
        const t = countTimes[Math.min(Math.max(0, k), countTimes.length - 1)];
        clockApi.seek(t);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, current.k, countTimes]);

  // deep link (screenshots, sharing): ?t=<seconds> seeks once the routine and the audio metadata are ready
  const deepLinked = useRef<string | null>(null);
  useEffect(() => {
    if (!model || !songId || deepLinked.current === songId) return;
    deepLinked.current = songId;
    const raw = new URLSearchParams(window.location.search).get('t');
    const t = raw === null ? NaN : Number(raw);
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(t)) return;
    if (audio.readyState >= 1) clockApi.seek(t);
    else audio.addEventListener('loadedmetadata', () => clockApi.seek(t), { once: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, songId]);

  // ---- export ----------------------------------------------------------------------------------
  const exportSheet = () => {
    if (!routine || !audioGrid) return;
    download(`${song?.title ?? 'routine'}-8count.md`, exportSongSheet(routine, countTimes, { songTitle: song?.title ?? '노래', seed }), 'text/markdown');
  };
  const exportReference = () => {
    if (!routine || !audioGrid) return;
    const doc = routineToReferenceAnalysis(routine, countTimes, audioGrid, { title: routine.title, seed });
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
    flash(`"${data.song.title}"을(를) 올렸어요. 박자 분석 명령을 실행해 주세요.`);
  };

  const estimate = () => {
    if (!decoded) return;
    const audio = estimateBeats(decoded.samples, decoded.sampleRate);
    if (!audio) flash('박자를 추정하지 못했어요. 분석기를 실행해 주세요.');
    else setGrid({ status: 'ready', audio, source: 'estimate' });
  };

  // ---- render ----------------------------------------------------------------------------------
  const curBarSpec = routine?.bars[Math.min(current.bar, routine.bars.length - 1)];
  const bpmText = audioGrid ? `${audioGrid.bpm.toFixed(1)} BPM` : '';

  return (
    <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-3 px-5 pb-6 pt-4">
      <audio ref={audioRef} preload="auto" className="hidden" />

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-1.5">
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
          <button type="button" className="chip h-9 px-3.5 text-[13.5px]" onClick={() => fileInput.current?.click()}>
            + 노래 올리기
          </button>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Stepper value={memberCount} min={MIN_MEMBERS} max={MAX_MEMBERS} onChange={setMemberCount} suffix="명" />
          <div className="flex rounded-[10px] border border-line2 bg-white/4 p-0.5 text-[12.5px] font-semibold">
            {(['beginner', 'advanced'] as const).map((d) => (
              <button key={d} type="button" onClick={() => setDifficulty(d)} className={`h-8 rounded-lg px-3 transition-colors ${difficulty === d ? 'bg-white/12 text-fg' : 'text-muted hover:text-fg'}`}>
                {d === 'beginner' ? '입문' : '숙련'}
              </button>
            ))}
          </div>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              setSeed(seedInput.trim() || 'kc');
            }}
          >
            <label className="flex h-9 items-center gap-2 rounded-[10px] border border-line2 bg-white/4 pl-3 pr-1 text-[12px] font-semibold text-faint">
              시드
              <input value={seedInput} onChange={(e) => setSeedInput(e.target.value)} className="h-7 w-[104px] rounded-md bg-black/30 px-2 text-[13px] font-semibold text-fg outline-none focus:ring-1 focus:ring-accent" aria-label="시드" />
            </label>
            <button type="submit" className="btn" title="같은 시드와 설정이면 같은 안무가 나와요. 잠근 칸은 그대로 둡니다.">
              전체 다시 만들기
            </button>
            <button
              type="button"
              className="btn"
              title="새 시드로 다시 만들기"
              aria-label="새 시드"
              onClick={() => {
                const next = `kc-${Math.floor(Math.random() * 9000 + 1000)}`;
                setSeedInput(next);
                setSeed(next);
              }}
            >
              <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M16.5 10a6.5 6.5 0 1 1-2-4.7" />
                <path d="M16.5 3.5v3.3h-3.3" />
              </svg>
            </button>
          </form>
          <button type="button" className="btn" onClick={exportSheet} disabled={!routine}>
            8카운트표
          </button>
          <button type="button" className="btn" onClick={exportReference} disabled={!routine} title="kc-analysis-v3 형식의 기준 안무(합성 키포인트). 분석 화면의 비교 기준으로 쓸 수 있게 준비한 파일이에요.">
            기준 안무
          </button>
        </div>
      </div>

      {grid.status === 'missing' || grid.status === 'error' ? (
        <MissingBeats grid={grid} song={song} canEstimate={!!decoded} onEstimate={estimate} onRetry={() => songId && void loadBeats(songId)} flash={flash} />
      ) : (
        <>
          <div className="grid min-h-0 gap-3 xl:grid-cols-[minmax(0,1fr)_372px]" style={{ height: 'clamp(430px, calc(100dvh - 408px), 760px)' }}>
            <div className="panel relative min-h-0 overflow-hidden">
              <div className="absolute inset-0">
                <Stage3D model={model} timeRef={timeRef} camera={camera} onCameraFree={() => setCamera('free')} skeleton={skeleton} labels={labels} selectedMember={null} />
              </div>
              {!model && (
                <div className="absolute inset-0 grid place-items-center bg-bg/60 text-[13.5px] font-medium text-muted backdrop-blur-[2px]">
                  {grid.status === 'loading' || !ready ? '박자와 음원을 분석하는 중…' : '안무를 만드는 중…'}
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
                      {current.bar + 1}번째 8카운트
                    </span>
                  </div>
                  <div className="flex items-end gap-3">
                    <div key={current.k} className="animate-pop text-[64px] font-black leading-[0.85] tracking-tight text-white drop-shadow-[0_2px_18px_rgba(124,131,255,0.55)]">
                      {current.k < 0 ? '–' : current.count}
                    </div>
                    <div className="mb-1 flex gap-1">
                      {Array.from({ length: BAR_COUNTS }, (_, i) => (
                        <span key={i} className="h-1.5 w-4 rounded-full transition-colors" style={{ background: current.k >= 0 && i + 1 <= current.count ? '#fff' : 'rgba(255,255,255,0.2)', opacity: i + 1 === current.count ? 1 : 0.75 }} />
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-semibold">
                    <span className="rounded-md bg-black/45 px-2 py-0.5 text-muted backdrop-blur">{ROUTINE_PATTERN_LABELS[curBarSpec.pattern]}</span>
                    <span className="rounded-md bg-black/45 px-2 py-0.5 text-muted backdrop-blur">{FORMATION_LABELS[curBarSpec.formation]}</span>
                    {current.k >= 0 && <span className="rounded-md bg-black/45 px-2 py-0.5 text-fg backdrop-blur">{ROUTINE_POSE_LABELS[curBarSpec.upper[current.count - 1]]}</span>}
                  </div>
                </div>
              )}

              {/* camera + overlays */}
              <div className="absolute right-4 top-4 flex flex-col items-end gap-2">
                <div className="flex rounded-[10px] border border-line2 bg-black/45 p-0.5 text-[12px] font-semibold backdrop-blur">
                  {([['front', '관객석 정면'], ['top', '위에서'], ['free', '자유 회전']] as const).map(([key, label]) => (
                    <button key={key} type="button" onClick={() => setCamera(key)} className={`h-7 rounded-lg px-2.5 transition-colors ${camera === key ? 'bg-white/14 text-fg' : 'text-muted hover:text-fg'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="absolute bottom-3 right-4 flex gap-1.5">
                <button type="button" className="chip bg-black/45 backdrop-blur" data-on={skeleton} onClick={() => setSkeleton((v) => !v)} title="COCO-17 스켈레톤 겹쳐 보기">스켈레톤</button>
                <button type="button" className="chip bg-black/45 backdrop-blur" data-on={labels} onClick={() => setLabels((v) => !v)}>번호</button>
                <button type="button" className="chip bg-black/45 backdrop-blur" data-on={metronome} onClick={() => setMetronome((v) => !v)} title="분석된 박자에 맞춰 클릭음을 냅니다">메트로놈</button>
              </div>
              {toast && <div className="animate-pop absolute bottom-14 left-1/2 -translate-x-1/2 rounded-xl border border-line2 bg-raised px-4 py-2 text-[13px] font-medium shadow-[var(--shadow-pop)]">{toast}</div>}
            </div>

            {routine && audioGrid ? (
              <Inspector
                routine={routine}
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
                onToggleCountLock={(bar, track, count) => setLocks((l) => toggleCountLock(l, bar, track, count))}
                onToggleFlag={(bar, flag) => setLocks((l) => toggleFlag(l, bar, flag))}
                onRegenerate={regenerateOne}
                onSeekCount={seekCount}
              />
            ) : (
              <div className="panel hidden xl:block" />
            )}
          </div>

          {/* transport */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1">
            <button type="button" onClick={clockApi.toggle} disabled={!model} aria-label={playing ? '일시정지' : '재생'} title="재생 / 일시정지 (Space)" className="grid size-10 place-items-center rounded-full bg-fg text-bg transition-transform hover:scale-105 active:scale-95 disabled:opacity-40">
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
              <div className="text-[11.5px] font-medium text-muted">{current.k >= 0 ? `${current.bar + 1}번째 8카운트 · ${current.count}카운트` : '카운트 시작 전'}</div>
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
              <div className="flex items-center gap-2 text-[12.5px] text-muted">
                <span className="font-bold text-fg">{bpmText}</span>
                <span className="hidden 2xl:inline">· {blocks.length}개 8카운트 · {clock(blocks[0]?.start ?? 0)} 시작</span>
                {grid.status === 'ready' && grid.source === 'estimate' ? (
                  <span className="rounded-md bg-good/15 px-2 py-0.5 text-[11.5px] font-bold text-good" title="브라우저에서 간단히 추정한 박자예요. 정확한 분석은 kc-analyze audio로 만드세요.">임시 추정</span>
                ) : (
                  <span className="rounded-md bg-perfect/15 px-2 py-0.5 text-[11.5px] font-bold text-perfect" title="beat-this 박자 분석 결과(beats.json)">분석 박자</span>
                )}
              </div>
            )}
            <div className="hidden text-[11.5px] text-faint xl:block">
              <span className="kbd">Space</span> 재생 <span className="kbd ml-2">←</span>
              <span className="kbd">→</span> 카운트 이동
              {lockedCountTotal(locks) > 0 && <span className="ml-3 text-great">잠금 {lockedCountTotal(locks)}곳</span>}
            </div>
          </div>

          {routine && model ? (
            <Timeline
              routine={routine}
              model={model}
              peaks={peaks}
              locks={locks}
              selection={selection}
              currentBar={current.bar}
              currentCount={current.k >= 0 ? current.count : 0}
              timeRef={timeRef}
              playing={playing}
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
            <div className="panel grid h-[200px] place-items-center text-[13px] text-faint">타임라인 준비 중…</div>
          )}
        </>
      )}
    </div>
  );
}

function MissingBeats({
  grid,
  song,
  canEstimate,
  onEstimate,
  onRetry,
  flash,
}: {
  grid: Extract<Grid, { status: 'missing' | 'error' }>;
  song: SongInfo | null;
  canEstimate: boolean;
  onEstimate: () => void;
  onRetry: () => void;
  flash: (m: string) => void;
}) {
  const command = grid.status === 'missing' ? grid.command : null;
  return (
    <div className="panel mx-auto flex w-full max-w-[860px] flex-col gap-5 p-8">
      <div>
        <div className="eyebrow mb-2">박자 분석이 필요해요</div>
        <h2 className="text-[22px] font-extrabold tracking-tight">{song?.title ?? '노래'}의 박자 파일이 아직 없어요</h2>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">
          안무는 분석된 박자(beat-this) 위에 만들어요. 아래 명령을 한 번 실행하면 8카운트 위치가 정확하게 잡힙니다.
          {grid.status === 'error' && <span className="mt-1 block text-miss">{grid.message}</span>}
        </p>
      </div>
      {command && (
        <div className="rounded-xl border border-line2 bg-black/40 p-4">
          <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold text-faint">
            <span>터미널에서 실행</span>
            <button
              type="button"
              className="rounded-md px-2 py-0.5 text-muted hover:bg-white/8 hover:text-fg"
              onClick={() => void navigator.clipboard?.writeText(command).then(() => flash('명령을 복사했어요.'))}
            >
              복사
            </button>
          </div>
          <code className="block whitespace-pre-wrap break-all font-mono text-[12.5px] leading-relaxed text-[#cfd3ff]">{command}</code>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          실행했어요 · 다시 확인
        </button>
        <button type="button" className="btn" onClick={onEstimate} disabled={!canEstimate} title="브라우저에서 박자를 간단히 추정합니다. 정확하지 않을 수 있어요.">
          임시 추정으로 미리 보기
        </button>
        <span className="text-[12px] text-faint">임시 추정은 템포가 일정한 곡에서만 쓸 만하고, 화면에 “임시 추정”으로 표시돼요.</span>
      </div>
    </div>
  );
}
