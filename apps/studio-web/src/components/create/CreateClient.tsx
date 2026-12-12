'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AnalysisAudio } from '@kc/shared-domain';
import { useMetronome } from '@/components/player/useMetronome';
import { decodeSong, waveformColumns, type DecodedSong } from '@/lib/create/decode';
import { estimateBeats } from '@/lib/create/estimate';
import { countIndexAt } from '@/lib/create/grid';
import { useAudioClock } from '@/lib/create/useAudioClock';
import { BeatStrip, CELL_PX } from './BeatStrip';
import { BeatsJob } from './BeatsJob';
import { CountHud } from './CountHud';
import { clock } from './labels';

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

const RATES = [0.5, 0.75, 1] as const;

export function CreateClient() {
  const clockApi = useAudioClock();
  const { audioRef, timeRef, subscribe, time, playing, duration, rate } = clockApi;

  const [songs, setSongs] = useState<SongInfo[] | null>(null);
  const songsRef = useRef<SongInfo[] | null>(null);
  songsRef.current = songs;
  const [songId, setSongId] = useState<string | null>(null);
  const [grid, setGrid] = useState<Grid>({ status: 'loading' });
  const [decoded, setDecoded] = useState<DecodedSong | null>(null);
  const [metronome, setMetronome] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [savingOffset, setSavingOffset] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingSeek = useRef<number | null>(null);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((m) => (m === message ? null : m)), 2800);
  }, []);

  // ---- songs -----------------------------------------------------------------------------------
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
    setGrid({ status: 'loading' });
    setDecoded(null);
    if (songsRef.current?.find((s) => s.songId === songId)?.hasBeats === false) setGrid({ status: 'missing' });
    else void loadBeats(songId);
    const controller = new AbortController();
    decodeSong(`/api/songs/${encodeURIComponent(songId)}/audio`, controller.signal)
      .then(setDecoded)
      .catch((error) => {
        if (!controller.signal.aborted) console.warn('audio decode failed', error);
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

  const audioGrid = grid.status === 'ready' ? grid.audio : null;
  const reloadBeats = useCallback(() => {
    if (!songId) return;
    void loadBeats(songId);
    void loadSongs(); // clears the "needs analysis" dot
  }, [songId, loadBeats, loadSongs]);

  // ---- derived -----------------------------------------------------------------------------------
  const pxPerSec = audioGrid ? CELL_PX / (60 / audioGrid.bpm) : 70;
  const columns = useMemo(() => {
    if (!decoded) return null;
    return waveformColumns(decoded.samples, decoded.sampleRate, pxPerSec, Math.ceil(decoded.duration * pxPerSec));
  }, [decoded, pxPerSec]);

  const accentBeats = useMemo(() => (audioGrid ? audioGrid.counts.filter((c) => c.count === 1).map((c) => c.t) : []), [audioGrid]);
  useMetronome({ enabled: metronome, playing, rate, beats: audioGrid?.beats ?? [], downbeats: accentBeats, timeRef });

  const bars = useMemo(() => (audioGrid ? new Set(audioGrid.counts.map((c) => c.bar)).size : 0), [audioGrid]);

  // ---- transport helpers -----------------------------------------------------------------------
  const stepCount = useCallback(
    (delta: number) => {
      if (!audioGrid) return;
      const k = countIndexAt(audioGrid.counts, timeRef.current);
      const next = Math.min(Math.max(0, k + delta), audioGrid.counts.length - 1);
      clockApi.seek(audioGrid.counts[next].t);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [audioGrid],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        clockApi.toggle();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        stepCount((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 8 : 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepCount]);

  // ---- actions -----------------------------------------------------------------------------------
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
    } catch (error) {
      flash(error instanceof Error ? error.message : '저장하지 못했어요.');
    } finally {
      setSavingOffset(false);
    }
  };

  // ---- render --------------------------------------------------------------------------------------
  const firstCount = audioGrid?.counts[0]?.t ?? 0;
  const estimated = grid.status === 'ready' && grid.source === 'estimate';

  return (
    <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-3 px-5 pb-6 pt-4">
      <audio ref={audioRef} preload="auto" className="hidden" />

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
          <button type="button" className="chip h-9 px-3.5 text-[13.5px]" onClick={() => fileInput.current?.click()}>
            + 노래 올리기
          </button>
        </div>
        <div className="ml-auto text-[12.5px] text-faint">1단계 · 노래와 박자 확인 — 안무 만들기는 다음 단계에서 이어져요</div>
      </div>

      {songs !== null && songs.length === 0 && (
        <div className="panel mx-auto w-full max-w-[720px] p-8 text-center">
          <h2 className="text-[20px] font-extrabold">아직 노래가 없어요</h2>
          <p className="mt-2 text-[14px] text-muted">mp3 파일을 올리면 박자와 8카운트를 찾아 줘요.</p>
          <button type="button" className="btn btn-primary mt-4" onClick={() => fileInput.current?.click()}>
            노래 올리기
          </button>
        </div>
      )}

      {song && grid.status === 'missing' && (
        <BeatsJob
          key={song.songId}
          songId={song.songId}
          title={song.title}
          onReady={reloadBeats}
          canEstimate={!!decoded}
          onEstimate={estimate}
          flash={flash}
        />
      )}

      {grid.status === 'error' && (
        <div className="panel mx-auto w-full max-w-[720px] p-8">
          <h2 className="text-[18px] font-extrabold">박자 파일을 읽지 못했어요</h2>
          <p className="mt-2 text-[13.5px] text-miss">{grid.message}</p>
          <button type="button" className="btn mt-4" onClick={() => songId && void loadBeats(songId)}>다시 시도</button>
        </div>
      )}

      {audioGrid && (
        <>
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="panel flex min-h-[300px] items-center px-10 py-7">
              <CountHud audio={audioGrid} subscribe={subscribe} />
            </div>

            <div className="panel flex flex-col gap-4 p-5">
              <div>
                <div className="eyebrow mb-1">노래</div>
                <div className="text-[19px] font-extrabold tracking-tight">{song?.title}</div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="BPM" value={audioGrid.bpm.toFixed(1)} />
                <Stat label="8카운트" value={`${bars}개`} />
                <Stat label="첫 카운트" value={clock(firstCount)} />
              </div>
              <div className="flex items-center gap-2 text-[12.5px]">
                {estimated ? (
                  <span className="rounded-md bg-good/15 px-2 py-0.5 text-[11.5px] font-bold text-good" title="브라우저에서 간단히 추정한 박자예요. 정확한 분석은 박자 분석을 실행하세요.">임시 추정</span>
                ) : (
                  <span className="rounded-md bg-perfect/15 px-2 py-0.5 text-[11.5px] font-bold text-perfect" title="beat-this 박자 분석 결과(beats.json)">분석 박자</span>
                )}
                <span className="text-faint">{estimated ? '정확하지 않을 수 있어요' : '비트 위치는 분석기가 찾았어요'}</span>
              </div>

              <div className="rounded-xl border border-line bg-white/3 p-3.5">
                <div className="mb-2 text-[12.5px] font-bold">1카운트 위치 맞추기</div>
                <p className="mb-3 text-[12px] leading-relaxed text-muted">
                  들리는 “하나”가 화면의 1과 다르면 한 박씩 옮겨요. 저장돼서 다음에도 그대로 써요.
                </p>
                <div className="flex gap-2">
                  <button type="button" className="btn flex-1" disabled={estimated || savingOffset} onClick={() => void shiftCountOne(-1)}>
                    ◀ 한 박 앞으로
                  </button>
                  <button type="button" className="btn flex-1" disabled={estimated || savingOffset} onClick={() => void shiftCountOne(1)}>
                    한 박 뒤로 ▶
                  </button>
                </div>
              </div>

              <button type="button" className="chip h-9 justify-center text-[13px]" data-on={metronome} onClick={() => setMetronome((v) => !v)} title="분석된 박자에 맞춰 클릭음을 내요. 1카운트는 높은 소리예요.">
                메트로놈 {metronome ? '켜짐' : '꺼짐'}
              </button>
              {toast && <div className="animate-pop rounded-xl border border-line2 bg-raised px-3.5 py-2 text-[12.5px] font-medium">{toast}</div>}
            </div>
          </div>

          <BeatStrip audio={audioGrid} duration={duration || decoded?.duration || 0} columns={columns} pxPerSec={pxPerSec} subscribe={subscribe} onSeek={clockApi.seek} />

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1">
            <button type="button" onClick={clockApi.toggle} aria-label={playing ? '일시정지' : '재생'} title="재생 / 일시정지 (Space)" className="grid size-11 place-items-center rounded-full bg-fg text-bg transition-transform hover:scale-105 active:scale-95">
              {playing ? (
                <svg viewBox="0 0 20 20" className="size-[18px]" fill="currentColor"><rect x="4.5" y="3.5" width="4" height="13" rx="1.2" /><rect x="11.5" y="3.5" width="4" height="13" rx="1.2" /></svg>
              ) : (
                <svg viewBox="0 0 20 20" className="size-[18px]" fill="currentColor"><path d="M6 3.8v12.4a.8.8 0 0 0 1.2.7l10-6.2a.8.8 0 0 0 0-1.4l-10-6.2A.8.8 0 0 0 6 3.8Z" /></svg>
              )}
            </button>
            <div className="min-w-[96px] text-[15px] font-bold tabular-nums">
              {clock(time)} <span className="font-medium text-faint">/ {clock(duration)}</span>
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
              {RATES.map((r) => (
                <button key={r} type="button" className="chip" data-on={rate === r} onClick={() => clockApi.setRate(r)}>
                  {r}×
                </button>
              ))}
            </div>
            <div className="hidden text-[11.5px] text-faint lg:block">
              <span className="kbd">Space</span> 재생 <span className="kbd ml-2">←</span>
              <span className="kbd">→</span> 1카운트 <span className="kbd ml-2">Shift</span>+<span className="kbd">←→</span> 8카운트
            </div>
          </div>
        </>
      )}

      {grid.status === 'loading' && songId && (
        <div className="panel grid h-[300px] place-items-center text-[13.5px] text-muted">박자 파일을 불러오는 중…</div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-white/3 px-3 py-2.5">
      <div className="text-[11px] font-semibold text-faint">{label}</div>
      <div className="mt-0.5 text-[17px] font-extrabold tabular-nums">{value}</div>
    </div>
  );
}
