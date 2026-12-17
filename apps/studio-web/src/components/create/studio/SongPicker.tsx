'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import s from './create.module.css';

export interface SongChoice {
  songId: string;
  title: string;
  hasBeats: boolean;
}

interface Props {
  songs: SongChoice[] | null;
  songId: string;
  onPick: (songId: string) => void;
  /** reloads the song list; resolves to the fresh list */
  reload: () => Promise<SongChoice[] | null>;
}

interface Finding {
  songId: string;
  title: string;
  startedAt: number;
}

const ACCEPT = '.mp3,.m4a,.wav,.ogg,.flac,.aac,audio/*';

/**
 * Step 1 of /create: pick a song, or add one. A song without a beat grid is analysed on the spot (kc-analyze audio,
 * usually ~10 s) and picked when its 8-counts are ready, so the whole flow stays on this page.
 */
export function SongPicker({ songs, songId, onPick, reload }: Props) {
  const [uploading, setUploading] = useState(false);
  const [finding, setFinding] = useState<Finding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, tick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const findBeats = useCallback(
    async (song: SongChoice) => {
      setError(null);
      setFinding({ songId: song.songId, title: song.title, startedAt: Date.now() });
      const before = songId;
      onPick('');
      const url = `/api/songs/${encodeURIComponent(song.songId)}/analyze`;
      const fail = (message: string) => {
        if (!alive.current) return;
        setFinding(null);
        setError(message);
        onPick(before);
      };
      const started = await fetch(url, { method: 'POST' }).catch(() => null);
      if (!started?.ok) {
        const body = (await started?.json().catch(() => null)) as { error?: string } | null;
        return fail(body?.error ?? '박자 분석을 시작하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
      }
      for (let i = 0; i < 600 && alive.current; i++) {
        await new Promise((r) => setTimeout(r, i < 10 ? 700 : 1500));
        const r = await fetch(url, { cache: 'no-store' }).catch(() => null);
        if (!r?.ok) continue;
        const job = (await r.json()) as { state: string; hasBeats: boolean; error: string | null };
        if (job.hasBeats) {
          await reload();
          if (!alive.current) return;
          setFinding(null);
          onPick(song.songId);
          return;
        }
        if (job.state === 'failed') return fail('박자를 찾지 못했어요. 박자가 또렷한 노래 파일인지 확인하고 다시 올려 주세요.');
      }
      fail('박자 분석이 너무 오래 걸려요. 잠시 뒤 다시 눌러 주세요.');
    },
    [onPick, reload, songId],
  );

  const upload = useCallback(
    async (file: File) => {
      setError(null);
      setUploading(true);
      const form = new FormData();
      form.append('file', file);
      const r = await fetch('/api/songs', { method: 'POST', body: form }).catch(() => null);
      const body = (await r?.json().catch(() => null)) as { song?: SongChoice; error?: string } | null;
      if (!alive.current) return;
      setUploading(false);
      if (!r?.ok || !body?.song) {
        setError(body?.error ?? '파일을 올리지 못했어요.');
        return;
      }
      await reload();
      if (body.song.hasBeats) onPick(body.song.songId);
      else void findBeats(body.song);
    },
    [findBeats, onPick, reload],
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
                onClick={() => (x.hasBeats ? onPick(x.songId) : finding ? undefined : void findBeats(x))}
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
