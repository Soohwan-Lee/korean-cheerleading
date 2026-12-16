'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

interface JobPayload {
  state: 'idle' | 'running' | 'done' | 'failed';
  hasBeats: boolean;
  elapsedMs: number;
  tail: string[];
  error: string | null;
  command: string;
}

interface Props {
  songId: string;
  title: string;
  /** called once the beats file exists (job finished) */
  onReady: () => void;
  canEstimate: boolean;
  onEstimate: () => void;
  flash: (message: string) => void;
}

const sec = (ms: number) => `${Math.floor(ms / 1000)}초`;

/** Runs `kc-analyze audio` on the server for a song without a beat grid and shows its progress. */
export function BeatsJob({ songId, title, onReady, canEstimate, onEstimate, flash }: Props) {
  const [job, setJob] = useState<JobPayload | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [localStart, setLocalStart] = useState<number | null>(null);
  const [, tick] = useState(0);
  const autoStarted = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/songs/${encodeURIComponent(songId)}/analyze`, { cache: 'no-store' });
    if (response.ok) setJob((await response.json()) as JobPayload);
  }, [songId]);

  const start = useCallback(async () => {
    setStartError(null);
    setLocalStart(Date.now());
    const response = await fetch(`/api/songs/${encodeURIComponent(songId)}/analyze`, { method: 'POST' });
    const data = (await response.json()) as JobPayload & { error?: string };
    if (!response.ok) {
      setStartError(data.error ?? '분석을 시작하지 못했어요.');
      setLocalStart(null);
      return;
    }
    setJob(data);
  }, [songId]);

  // first look at the job; start automatically once per song when nothing has been tried yet
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await refresh();
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  useEffect(() => {
    if (job && job.state === 'idle' && !job.hasBeats && autoStarted.current !== songId) {
      autoStarted.current = songId;
      void start();
    }
  }, [job, songId, start]);

  const running = job?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const poll = window.setInterval(() => void refresh(), 800);
    const clockTick = window.setInterval(() => tick((n) => n + 1), 500);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(clockTick);
    };
  }, [running, refresh]);

  useEffect(() => {
    if (job?.state === 'done' && job.hasBeats) onReady();
  }, [job?.state, job?.hasBeats, onReady]);

  const elapsed = running ? Math.max(job?.elapsedMs ?? 0, localStart ? Date.now() - localStart : 0) : (job?.elapsedMs ?? 0);
  const last = job?.tail[job.tail.length - 1];
  const failed = job?.state === 'failed' || startError !== null;
  const command = job?.command;

  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-5 rounded-[4px] border border-line2 bg-surface p-8" data-testid="beats-job">
      <div>
        <div className="label mb-2">박자 분석</div>
        <h2 className="text-[20px] font-semibold tracking-[-0.015em]">{running ? `${title}의 박자를 찾고 있어요` : `${title}의 박자 분석이 필요해요`}</h2>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">
          노래의 비트와 8카운트 위치를 분석기(beat-this)로 찾아요. 한 번 분석하면 결과가 저장돼서 다음부터는 바로 열려요.
        </p>
      </div>

      {running && (
        <div className="flex flex-col gap-2.5">
          <div className="relative h-1.5 overflow-hidden rounded-full bg-hover" role="progressbar" aria-label="박자 분석 중">
            <div className="absolute inset-y-0 w-1/3 animate-[kc-slide_1.3s_ease-in-out_infinite] rounded-full bg-accent" />
          </div>
          <div className="flex items-baseline justify-between text-[12.5px]">
            <span className="font-semibold text-fg">분석 중 · {sec(elapsed)} 경과</span>
            <span className="text-faint">1분짜리 노래는 보통 10초 안팎, 긴 노래는 더 걸려요</span>
          </div>
          {last && <code className="truncate font-mono text-[11.5px] text-faint">{last}</code>}
        </div>
      )}

      {failed && (
        <div className="rounded-[4px] border border-off/40 bg-off/10 p-4 text-[13.5px] leading-relaxed">
          <div className="font-semibold text-off">분석하지 못했어요</div>
          <div className="mt-1 text-muted">{startError ?? job?.error}</div>
          {job?.tail.length ? <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap font-mono text-[11.5px] text-faint">{job.tail.join('\n')}</pre> : null}
        </div>
      )}

      {(failed || !running) && command && (
        <div className="rounded-[4px] border border-line2 bg-subtle p-4">
          <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold text-faint">
            <span>직접 실행하려면 (저장소 폴더에서)</span>
            <button type="button" className="rounded-md px-2 py-0.5 text-muted hover:bg-hover hover:text-fg" onClick={() => void navigator.clipboard?.writeText(command).then(() => flash('명령을 복사했어요.'))}>
              복사
            </button>
          </div>
          <code className="block whitespace-pre-wrap break-all font-mono text-[12.5px] leading-relaxed text-accent-ink">{command}</code>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!running && (
          <button type="button" className="btn btn-primary !rounded-[4px]" onClick={() => void start()}>
            {failed ? '다시 분석하기' : '박자 분석하기'}
          </button>
        )}
        {failed && (
          <button type="button" className="btn !rounded-[4px]" onClick={onReady} title="명령을 직접 실행한 뒤 눌러 보세요">
            직접 실행했어요 · 다시 확인
          </button>
        )}
        <button type="button" className="btn !rounded-[4px]" onClick={onEstimate} disabled={!canEstimate} title="브라우저에서 박자를 간단히 추정해요. 정확하지 않을 수 있어요.">
          임시 추정으로 미리 보기
        </button>
      </div>
    </div>
  );
}
