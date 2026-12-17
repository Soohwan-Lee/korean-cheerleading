'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSongPickerGuard,
  runFindBeats,
  runUpload,
  type FindingState,
  type SongChoice,
} from '@/lib/create/song-picker-ops';
import s from './create.module.css';

export type { SongChoice };

interface Props {
  songs: SongChoice[] | null;
  songId: string;
  onPick: (songId: string) => void;
  /** reloads the song list; resolves to the fresh list */
  reload: () => Promise<SongChoice[] | null>;
}

const ACCEPT = '.mp3,.m4a,.wav,.ogg,.flac,.aac,audio/*';

/**
 * Step 1 of /create: pick a song, or add one. A song without a beat grid is analysed on the spot (kc-analyze audio,
 * usually ~10 s) and picked when its 8-counts are ready, so the whole flow stays on this page.
 */
export function SongPicker({ songs, songId, onPick, reload }: Props) {
  const [uploading, setUploading] = useState(false);
  const [finding, setFinding] = useState<FindingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, tick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const guardRef = useRef<ReturnType<typeof createSongPickerGuard> | null>(null);
  guardRef.current ??= createSongPickerGuard(onPick, songId);

  guardRef.current.setOnPick(onPick);
  useEffect(() => {
    guardRef.current?.syncSongId(songId);
  }, [songId]);

  useEffect(() => {
    const guard = guardRef.current!;
    guard.mount();
    return () => {
      guard.unmount();
    };
  }, []);

  const findBeats = useCallback(
    async (song: SongChoice) => {
      const guard = guardRef.current!;
      if (guard.isBusy()) return;
      await runFindBeats(song, {
        guard,
        reload,
        setUploading,
        setFinding,
        setError,
      });
    },
    [reload],
  );

  const upload = useCallback(
    async (file: File) => {
      const guard = guardRef.current!;
      if (guard.isBusy()) return;
      await runUpload(file, {
        guard,
        reload,
        setUploading,
        setFinding,
        setError,
      });
    },
    [reload],
  );

  // the elapsed clock while beats are being found
  useEffect(() => {
    if (!finding) return;
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [finding]);

  const busy = uploading || finding !== null;
  const secs = finding ? Math.floor((Date.now() - finding.startedAt) / 1000) : 0;

  return (
    <div>
      {songs === null ? (
        <p className={s.hint}>곡 목록을 불러오는 중…</p>
      ) : (
        <>
          {songs.length === 0 && <p className={s.hint}>음악 파일을 올리면 박자를 찾아 8카운트로 나눠 드려요.</p>}
          <div className={s.songs}>
            {songs.map((x) => (
              <button
                key={x.songId}
                type="button"
                className={s.song}
                aria-pressed={songId === x.songId || finding?.songId === x.songId}
                data-pending={x.hasBeats ? undefined : 'true'}
                disabled={busy && finding?.songId !== x.songId}
                onClick={() => {
                  const guard = guardRef.current!;
                  if (busy || guard.isBusy()) return;
                  if (x.hasBeats) guard.pick(x.songId);
                  else void findBeats(x);
                }}
              >
                {x.title}
                {!x.hasBeats && <small>{finding?.songId === x.songId ? '박자 찾는 중' : '눌러서 박자 찾기'}</small>}
              </button>
            ))}
            <button type="button" className={s.addSong} disabled={busy} onClick={() => input.current?.click()}>
              {uploading ? '올리는 중…' : '음악 파일 올리기'}
              <small>mp3 · m4a · wav, 80MB까지</small>
            </button>
            <input
              ref={input}
              type="file"
              accept={ACCEPT}
              disabled={busy}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void upload(f);
              }}
            />
          </div>
        </>
      )}

      {finding && (
        <div className={s.finding} role="status">
          <div className={s.findingBar} aria-hidden="true">
            <span />
          </div>
          <p>
            <b>{finding.title}</b>의 박자와 8카운트를 찾고 있어요 · {secs}초
          </p>
          <p className={s.findingNote}>보통 10초 안팎이에요. 끝나면 바로 구간을 고를 수 있어요.</p>
        </div>
      )}
      {error && (
        <p className={s.songError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
