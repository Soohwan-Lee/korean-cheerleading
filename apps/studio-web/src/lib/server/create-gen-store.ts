import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isValidGenJobId, type CreateGenJobState } from '../create/gen-params.ts';
import type { RunCallbacks, RunHandle } from './analysis-queue.ts';
import type { PersistedCreateGenJob } from './create-gen-queue.ts';

export const CREATE_JOBS_SCHEMA = 'kc-create-jobs-v1';

const VALID_STATES: CreateGenJobState[] = ['queued', 'running', 'done', 'failed', 'cancelled', 'interrupted'];

export function isPersistedCreateJob(value: unknown): value is PersistedCreateGenJob {
  if (!value || typeof value !== 'object') return false;
  const j = value as Record<string, unknown>;
  const input = j.input as Record<string, unknown> | undefined;
  return (
    typeof j.id === 'string' &&
    isValidGenJobId(j.id) &&
    typeof j.state === 'string' &&
    VALID_STATES.includes(j.state as CreateGenJobState) &&
    typeof j.createdAt === 'number' &&
    !!input &&
    typeof input.songId === 'string' &&
    typeof input.audioJsonPath === 'string' &&
    !!j.progress &&
    typeof j.progress === 'object' &&
    Array.isArray(j.tail)
  );
}

export async function readCreateJobsFile(file: string): Promise<PersistedCreateGenJob[]> {
  try {
    const data = JSON.parse(await readFile(file, 'utf8')) as { schema?: unknown; jobs?: unknown };
    if (data.schema !== CREATE_JOBS_SCHEMA || !Array.isArray(data.jobs)) return [];
    return data.jobs.filter(isPersistedCreateJob);
  } catch {
    return [];
  }
}

export interface CreateJobsPersisterOptions {
  /** Override atomic write implementation (used by tests to simulate transient disk failures). */
  writeAtomically?: (file: string, content: string) => Promise<void>;
  baseRetryMs?: number;
  maxRetryMs?: number;
  onError?: (error: unknown, attempt: number) => void;
}

export interface CreateJobsPersister {
  /** Queues a snapshot write and resolves to `true` if persisted on this drain, `false` if failed and retry scheduled. */
  save(jobs: PersistedCreateGenJob[]): Promise<boolean>;
  /** Waits for the currently active write attempt (if any) to settle. */
  flush(): Promise<void>;
  /** Cancels any scheduled retry timer (useful for tests/shutdown). */
  dispose(): void;
}

async function defaultAtomicWrite(file: string, content: string, seq: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${seq}.tmp`;
  try {
    await writeFile(tmp, content, 'utf8');
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Atomic JSON persister for `create-jobs.json`.
 * Unlike fire-and-forget writers, a failed write never drops the snapshot: the latest in-memory snapshot is retained
 * and retried with capped exponential backoff until disk succeeds.
 */
export function createCreateJobsPersister(file: string, opts: CreateJobsPersisterOptions = {}): CreateJobsPersister {
  const baseRetryMs = opts.baseRetryMs ?? 250;
  const maxRetryMs = opts.maxRetryMs ?? 5000;
  let seq = 0;
  let pending: PersistedCreateGenJob[] | null = null;
  let running: Promise<boolean> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let disposed = false;

  const clearRetry = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleRetry = () => {
    if (disposed || retryTimer || !pending) return;
    const waitMs = Math.min(maxRetryMs, baseRetryMs * 2 ** Math.min(failures - 1, 6));
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!disposed && pending) {
        running ??= drain();
      }
    }, waitMs);
    retryTimer.unref?.();
  };

  const drain = async (): Promise<boolean> => {
    let ok = true;
    while (pending && !disposed) {
      const jobs = pending;
      pending = null;
      const payload = JSON.stringify({ schema: CREATE_JOBS_SCHEMA, jobs }, null, 1) + '\n';
      try {
        if (opts.writeAtomically) {
          await opts.writeAtomically(file, payload);
        } else {
          await defaultAtomicWrite(file, payload, ++seq);
        }
        failures = 0;
        clearRetry();
        ok = true;
      } catch (error) {
        failures++;
        ok = false;
        // Keep the latest snapshot so it is retried rather than silently lost.
        if (!pending) pending = jobs;
        opts.onError?.(error, failures);
        scheduleRetry();
        break;
      }
    }
    running = null;
    return ok;
  };

  return {
    save(jobs: PersistedCreateGenJob[]): Promise<boolean> {
      if (disposed) return Promise.resolve(false);
      pending = jobs;
      clearRetry();
      if (!running) running = drain();
      return running;
    },
    async flush(): Promise<void> {
      while (running) {
        await running;
      }
    },
    dispose(): void {
      disposed = true;
      pending = null;
      clearRetry();
    },
  };
}

export interface RecoveryAttachDeps {
  /** Resolves the live PIDs verified to belong to this `jobId` (checking saved PID and/or process scan). */
  resolveOwnedPids: (jobId: string, pid: number | null) => Promise<number[]>;
  /** Returns true while `pid` exists in the OS. */
  pidExists: (pid: number) => boolean;
  /** Terminates `pid` and waits for exit; resolves `true` once confirmed gone. */
  killPid: (pid: number) => Promise<boolean>;
  /** Starts log tailing; returns an async `stop` handle. */
  startTail?: (logFile: string, onLine: (line: string) => void) => { stop(): Promise<void> };
  pollIntervalMs?: number;
}

/**
 * Attaches to a job that was `running` before a server restart.
 * Crucially, if `kill()` is called while ownership resolution is still in flight, `kill()` awaits ownership
 * resolution FIRST, then kills every verified PID and waits for exit before resolving.
 */
export function createRecoveryAttach(
  info: { jobId: string; pid: number | null; logFile: string | null },
  callbacks: RunCallbacks,
  deps: RecoveryAttachDeps,
): RunHandle {
  const tail = info.logFile && deps.startTail ? deps.startTail(info.logFile, callbacks.onLine) : null;
  let stopped = false;
  let cancelRequested = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let checkingExit = false;
  let ownedPids: number[] = [];
  let killPromise: Promise<boolean> | null = null;

  const stopTimer = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const finish = () => {
    if (stopped) return;
    stopped = true;
    stopTimer();
    void (tail?.stop() ?? Promise.resolve()).then(() => callbacks.onExit({ code: null, unknown: true }));
  };

  const ownershipPromise: Promise<number[]> = deps.resolveOwnedPids(info.jobId, info.pid).catch(() => []);

  void ownershipPromise.then((pids) => {
    ownedPids = pids;
    if (cancelRequested || stopped) return;
    if (pids.length === 0) return finish();
    timer = setInterval(() => {
      if (stopped || cancelRequested || checkingExit) return;
      if (ownedPids.some((p) => deps.pidExists(p))) return;
      // Double-check for any child process for this jobId that may have outlived the parent wrapper (e.g. uv -> python).
      checkingExit = true;
      void deps
        .resolveOwnedPids(info.jobId, null)
        .catch(() => [])
        .then((more) => {
          checkingExit = false;
          if (stopped || cancelRequested) return;
          if (more.length > 0) {
            ownedPids = more;
            return;
          }
          finish();
        });
    }, deps.pollIntervalMs ?? 1000);
    timer.unref?.();
  });

  return {
    pid: info.pid,
    logFile: info.logFile,
    kill(): Promise<boolean> {
      cancelRequested = true;
      stopTimer();
      if (killPromise) return killPromise;
      killPromise = (async () => {
        // Resolve ownership FIRST so a cancel arriving during recovery still kills the verified process(es).
        const resolved = await ownershipPromise;
        const targets = new Set<number>([...ownedPids, ...resolved]);
        let allGone = true;
        if (targets.size > 0) {
          const results = await Promise.all([...targets].map((p) => deps.killPid(p).catch(() => false)));
          if (results.some((gone) => !gone)) allGone = false;
        }
        // Final check: ensure no remaining child process for this jobId is still alive.
        const remaining = await deps.resolveOwnedPids(info.jobId, null).catch(() => []);
        if (remaining.length > 0) {
          const retryResults = await Promise.all(remaining.map((p) => deps.killPid(p).catch(() => false)));
          if (retryResults.some((gone) => !gone)) allGone = false;
          const afterRetry = await deps.resolveOwnedPids(info.jobId, null).catch(() => []);
          if (afterRetry.length > 0) allGone = false;
        }
        stopped = true;
        await (tail?.stop() ?? Promise.resolve());
        return allGone;
      })();
      return killPromise;
    },
  };
}
