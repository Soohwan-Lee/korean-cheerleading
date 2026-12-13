'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FloorInput } from '@/lib/analysis/floor-calib';
import type { AnalysisJobView } from '@/lib/analysis/job-types';

export interface ReapplyState {
  running: boolean;
  /** when the current run began (ms epoch) */
  startedAt: number | null;
  error: string | null;
  /** exact CLI command, shown with the error */
  command: string | null;
}

const IDLE: ReapplyState = { running: false, startedAt: null, error: null, command: null };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `kc-analyze reapply` for a clip through the server's job queue and calls `onReloaded` once the new
 * analysis.json is there. Requests made while a run is in progress cause exactly one more run afterwards,
 * so the final analysis always reflects the latest ids.json.
 */
export function useReapply(clipId: string, onReloaded: () => Promise<void>) {
  const [state, setState] = useState<ReapplyState>(IDLE);
  const dirty = useRef(false);
  const running = useRef(false);
  const alive = useRef(true);
  // a floor calibration waits here until a run with it has succeeded, so a retry or a queued re-run never drops it
  const floorRef = useRef<FloorInput | 'auto' | null>(null);
  const reloaded = useRef(onReloaded);
  reloaded.current = onReloaded;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const once = useCallback(async (): Promise<string | null> => {
    const base = '/api/analysis/jobs';
    const floor = floorRef.current;
    const res = await fetch(`/api/library/${encodeURIComponent(clipId)}/reapply`, {
      method: 'POST',
      ...(floor ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ floor }) } : {}),
    });
    const body = (await res.json()) as { job?: AnalysisJobView; error?: string };
    let job = body.job ?? null;
    if (!res.ok) {
      if (res.status !== 409) return body.error ?? '다시 계산하지 못했어요.';
      // one is already queued for this clip: follow it
      const list = (await (await fetch(base, { cache: 'no-store' })).json()) as { jobs: AnalysisJobView[] };
      job = list.jobs.find((j) => j.clipId === clipId && j.kind === 'reapply' && (j.state === 'queued' || j.state === 'running')) ?? null;
      if (!job) return body.error ?? '다시 계산하지 못했어요.';
    }
    if (!job) return body.error ?? '다시 계산하지 못했어요.';
    let current: AnalysisJobView = job;
    for (;;) {
      await sleep(900);
      if (!alive.current) return null;
      const r = await fetch(`${base}/${encodeURIComponent(current.id)}`, { cache: 'no-store' });
      if (!r.ok) return '작업 상태를 읽지 못했어요. 서버가 다시 시작됐을 수 있어요.';
      current = ((await r.json()) as { job: AnalysisJobView }).job;
      if (current.state === 'queued' || current.state === 'running') continue;
      if (current.state === 'done') {
        if (floor) floorRef.current = null;
        await reloaded.current();
        return null;
      }
      const command = current.command;
      setState((s) => ({ ...s, command }));
      return current.error ?? (current.state === 'cancelled' ? '다시 계산이 취소됐어요.' : '다시 계산하지 못했어요.');
    }
  }, [clipId]);

  const start = useCallback(() => {
    dirty.current = true;
    if (running.current) return;
    running.current = true;
    setState({ running: true, startedAt: Date.now(), error: null, command: null });
    void (async () => {
      let failure: string | null = null;
      try {
        while (dirty.current && !failure && alive.current) {
          dirty.current = false;
          failure = await once();
        }
      } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
      }
      running.current = false;
      if (alive.current) setState((s) => ({ running: false, startedAt: null, error: failure, command: failure ? s.command : null }));
    })();
  }, [once]);

  const request = useCallback(() => start(), [start]);
  /** Also set (or `'auto'` = clear) the stage floor calibration in the next run. */
  const requestFloor = useCallback(
    (floor: FloorInput | 'auto') => {
      floorRef.current = floor;
      start();
    },
    [start],
  );

  const fail = useCallback((message: string) => setState({ running: false, startedAt: null, error: message, command: null }), []);
  const clearError = useCallback(() => setState((s) => ({ ...s, error: null, command: null })), []);
  return { state, request, requestFloor, clearError, fail };
}
