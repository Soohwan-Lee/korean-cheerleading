'use client';

import { useState } from 'react';

/** "동작 라이브러리 만들기": runs the build on the server (no terminal), then calls `onDone`. */
export function BuildMotionLibrary({ onDone, command }: { onDone: () => void; command: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/motion-library/make', { method: 'POST' });
      const body = (await res.json()) as { error?: string; ok?: boolean };
      if (res.ok && body.ok) onDone();
      else if (res.status === 409) onDone();
      else setError(body.error ?? '만들지 못했어요.');
    } catch {
      setError('서버에 연결하지 못했어요.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3" data-testid="build-motionlib">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary !rounded-[4px] disabled:opacity-60" onClick={() => void run()} disabled={busy} data-testid="build-motionlib-btn">
          {busy ? '만드는 중…' : '동작 라이브러리 만들기'}
        </button>
        <span className="text-[12px] text-faint">분석이 끝난 영상이 하나 이상 있어야 해요. 보통 몇 초면 끝나요.</span>
      </div>
      {error && (
        <div className="rounded-[4px] border border-off/40 bg-off/10 px-3 py-2 text-[13px] leading-relaxed text-off" role="alert">
          {error}
        </div>
      )}
      {command && (
        <details className="text-[12px] text-faint">
          <summary className="cursor-pointer font-semibold text-muted">개발자용: 터미널로 만들기</summary>
          <code className="mt-2 block whitespace-pre-wrap break-all rounded-[4px] border border-line2 bg-subtle p-3 font-mono text-[12px] text-fg">{command}</code>
          <span className="mt-1 block">저장소 폴더에서 실행해요.</span>
        </details>
      )}
    </div>
  );
}
