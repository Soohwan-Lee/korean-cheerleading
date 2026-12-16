'use client';

/**
 * Data-loading and media mutation hook for `/create`.
 *
 * Fetches the local motion library, song catalogue, per-song beat grid, and decoded
 * Web Audio buffer, and exposes song upload, browser beat estimation, and count-1
 * phase shifting.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AnalysisAudio, MotionLibrary } from '@kc/shared-domain';
import { decodeSong, type DecodedSong } from '@/lib/create/decode';
import { estimateBeats } from '@/lib/create/estimate';
import {
  pickInitialSongId,
  shiftCountOffset,
  type BeatGridState,
  type MotionLibState,
  type SongInfo,
} from '@/lib/create/studio';
import type { AudioClock } from '@/lib/create/useAudioClock';

interface UseCreateMediaOptions {
  clockApi: AudioClock;
  flash: (message: string) => void;
  /** Invoked whenever the active song switches so routine edits can reset cleanly. */
  onSongReset: () => void;
}

export interface CreateMediaState {
  songs: SongInfo[] | null;
  song: SongInfo | null;
  songId: string | null;
  setSongId: (id: string) => void;
  grid: BeatGridState;
  audioGrid: AnalysisAudio | null;
  decoded: DecodedSong | null;
  decodeFailed: boolean;
  motion: MotionLibState;
  savingOffset: boolean;
  loadMotion: () => Promise<void>;
  loadBeats: (id: string) => Promise<void>;
  reloadBeats: () => void;
  uploadSong: (file: File) => Promise<void>;
  estimate: () => void;
  shiftCountOne: (delta: number) => Promise<void>;
}

/** Loads songs, beat grids, decoded audio, and the real-motion library for `/create`. */
export function useCreateMedia({ clockApi, flash, onSongReset }: UseCreateMediaOptions): CreateMediaState {
  const { audioRef } = clockApi;
  const [songs, setSongs] = useState<SongInfo[] | null>(null);
  const songsRef = useRef<SongInfo[] | null>(null);
  songsRef.current = songs;

  const [songId, setSongId] = useState<string | null>(null);
  const [grid, setGrid] = useState<BeatGridState>({ status: 'loading' });
  const [decoded, setDecoded] = useState<DecodedSong | null>(null);
  const [decodeFailed, setDecodeFailed] = useState(false);
  const [motion, setMotion] = useState<MotionLibState>({ status: 'loading' });
  const [savingOffset, setSavingOffset] = useState(false);

  const pendingSeek = useRef<number | null>(null);
  const onSongResetRef = useRef(onSongReset);
  onSongResetRef.current = onSongReset;

  const loadMotion = useCallback(async () => {
    setMotion({ status: 'loading' });
    try {
      const response = await fetch('/api/motion-library', { cache: 'no-store' });
      const data = (await response.json()) as {
        library?: MotionLibrary;
        provisional?: boolean;
        curated?: boolean;
        error?: string;
        command?: string;
        status?: string;
        reason?: string;
      };
      if (response.ok && data.library) {
        setMotion({ status: 'ready', library: data.library, provisional: data.provisional === true, curated: data.curated === true });
      } else if (response.ok && data.status === 'missing') {
        setMotion({ status: 'missing', command: data.command ?? '', message: data.reason ?? '' });
      } else {
        setMotion({ status: 'error', message: data.error ?? '모션 라이브러리를 읽지 못했어요.' });
      }
    } catch (error) {
      setMotion({ status: 'error', message: error instanceof Error ? error.message : '모션 라이브러리를 읽지 못했어요.' });
    }
  }, []);

  useEffect(() => {
    void loadMotion();
  }, [loadMotion]);

  const loadSongs = useCallback(async (select?: string) => {
    const response = await fetch('/api/songs', { cache: 'no-store' });
    const data = (await response.json()) as { songs: SongInfo[] };
    setSongs(data.songs);
    const wanted = select ?? new URLSearchParams(window.location.search).get('song');
    setSongId((current) => pickInitialSongId(data.songs, current, wanted, select));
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
    onSongResetRef.current();
    setDecoded(null);
    setDecodeFailed(false);
    setGrid({ status: 'loading' });

    if (songsRef.current?.find((s) => s.songId === songId)?.hasBeats === false) {
      setGrid({ status: 'missing' });
    } else {
      void loadBeats(songId);
    }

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
      // Apply a one-time `?t=` deep-link seek only after audio metadata is available.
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
    // Refreshes the song list so the "박자 분석 필요" indicator clears.
    void loadSongs();
  }, [songId, loadBeats, loadSongs]);

  const uploadSong = useCallback(
    async (file: File) => {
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
    },
    [flash, loadSongs],
  );

  const estimate = useCallback(() => {
    if (!decoded) return;
    const audio = estimateBeats(decoded.samples, decoded.sampleRate);
    if (!audio) flash('박자를 추정하지 못했어요. 박자 분석을 실행해 주세요.');
    else setGrid({ status: 'ready', audio, source: 'estimate' });
  }, [decoded, flash]);

  const audioGrid = grid.status === 'ready' ? grid.audio : null;

  const shiftCountOne = useCallback(
    async (delta: number) => {
      if (!audioGrid || !songId || grid.status !== 'ready' || grid.source !== 'analyzer') return;
      const offset = shiftCountOffset(audioGrid.countOffset, delta);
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
    },
    [audioGrid, songId, grid, flash],
  );

  return {
    songs,
    song,
    songId,
    setSongId,
    grid,
    audioGrid,
    decoded,
    decodeFailed,
    motion,
    savingOffset,
    loadMotion,
    loadBeats,
    reloadBeats,
    uploadSong,
    estimate,
    shiftCountOne,
  };
}
