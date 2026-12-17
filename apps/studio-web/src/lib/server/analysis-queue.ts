import { applyLine, estimate, initialProgress, type JobProgress } from '../analysis/job-progress.ts';
import type { FloorInput } from '../analysis/floor-calib.ts';
import type { AnalysisJobKind, AnalysisJobState, AnalysisJobView } from '../analysis/job-types.ts';

/** What the queue needs to know to run one `kc-analyze` job. */
export interface JobInput {
  /** default `video` */
  kind?: AnalysisJobKind;
  clipId: string;
  title: string;
  fileName: string;
  videoPath: string;
  durationSec: number | null;
  members: number | null;
  /** `reapply` only: set (a validated calibration) or clear (`'auto'`) the stage floor; absent = keep what run.json has */
  floor?: FloorInput | 'auto';
}

export interface RunCallbacks {
  onLine(line: string): void;
  /**
   * Exactly once: the process ended. `code` is its exit code; `unknown` = the process was started by an earlier
   * server run (or is gone) and its exit code cannot be known, so the result files decide.
   */
  onExit(result: { code: number | null; error?: string; unknown?: boolean }): void;
}
export interface RunHandle {
  pid: number | null;
  /** file the process writes its output to (so a restarted server can read it again) */
  logFile: string | null;
  /** Stops the process; may return a Promise resolving `true` once confirmed exited, or `false` on timeout. */
  kill(): void | Promise<void | boolean>;
}
/** What a restarted server knows about a job it did not start. */
export interface AttachInfo {
  input: JobInput;
  pid: number | null;
  logFile: string | null;
}
/** Starts the analyzer process; injected so the queue can be tested without Python. */
export interface Runner {
  run(input: JobInput, jobId: string, callbacks: RunCallbacks): RunHandle;
  /** Picks up a job from an earlier server run: replays its log, watches the pid, reports the end. */
  attach(info: AttachInfo, callbacks: RunCallbacks): RunHandle;
}

/** Job as stored in `jobs.json`. */
export interface PersistedJob {
  id: string;
  input: JobInput;
  state: AnalysisJobState;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  progress: JobProgress;
  tail: string[];
  error: string | null;
  pid: number | null;
  logFile: string | null;
}

export interface QueueDeps {
  runner: Runner;
  /** runs after the process ended well (or its fate is unknown); throw to fail the job. `since` = when the job started. */
  verify(input: JobInput, since: number): Promise<void>;
  /** exact CLI command for this job, shown on failure */
  command(input: JobInput): string;
  typicalPoseFps(): number;
  analysisFps?: number;
  now?: () => number;
  /** finished jobs kept for display */
  maxFinished?: number;
  /** called with a fresh snapshot whenever something worth keeping changed (progress lines at most once a second) */
  save?(jobs: PersistedJob[]): void;
  /** a finished job fell out of the list: delete its log */
  onDrop?(job: PersistedJob): void;
}

interface Job {
  id: string;
  input: JobInput;
  state: AnalysisJobState;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  progress: JobProgress;
  tail: string[];
  error: string | null;
  handle: RunHandle | null;
  pid: number | null;
  logFile: string | null;
}

const TAIL_LINES = 14;
const SAVE_EVERY_MS = 1000;
export const INTERRUPTED_MESSAGE = '중단됨 (서버가 재시작됐어요)';

/** Last output line that is not just a traceback underline (`^^^^`/`~~~~`), i.e. usually the exception message. */
export function lastMeaningfulLine(tail: string[]): string | null {
  for (let i = tail.length - 1; i >= 0; i--) if (!/^[\^~\s]*$/.test(tail[i])) return tail[i];
  return null;
}

export class DuplicateJobError extends Error {
  constructor(clipId: string) {
    super(`"${clipId}" 분석이 이미 대기 중이거나 진행 중이에요.`);
    this.name = 'DuplicateJobError';
  }
}

const isOver = (s: AnalysisJobState) => s !== 'running' && s !== 'queued';

/**
 * FIFO queue that runs one analysis at a time (pose estimation already uses the whole machine), keeps the
 * stage progress parsed from the analyzer's output, and can cancel a queued or running job. Jobs are handed to
 * `deps.save` so a server restart still shows them; `restore` re-attaches to a job that is still running.
 */
export class AnalysisQueue {
  private jobs: Job[] = [];
  private seq = 0;
  private lastSave = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly deps: QueueDeps;
  private readonly now: () => number;

  constructor(deps: QueueDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  /** Loads the jobs of an earlier server run. Call once, before anything is enqueued. */
  restore(persisted: PersistedJob[]): void {
    for (const p of persisted) {
      const job: Job = { ...p, input: { ...p.input }, progress: p.progress, tail: [...p.tail], handle: null };
      this.jobs.push(job);
      this.seq = Math.max(this.seq, Number.parseInt(p.id.split('-').pop() ?? '0', 36) || 0);
    }
    const running = this.jobs.filter((j) => j.state === 'running');
    // a queue never has two running jobs; if a damaged file does, only the first is kept running
    for (const extra of running.slice(1)) this.settle(extra, 'interrupted', INTERRUPTED_MESSAGE);
    if (running[0]) this.attach(running[0]);
    this.persist(true);
    this.pump();
  }

  enqueue(input: JobInput): AnalysisJobView {
    if (this.jobs.some((j) => j.input.clipId === input.clipId && (j.state === 'queued' || j.state === 'running'))) throw new DuplicateJobError(input.clipId);
    const job: Job = {
      id: `${this.now().toString(36)}-${(++this.seq).toString(36)}`,
      input,
      state: 'queued',
      createdAt: this.now(),
      startedAt: null,
      finishedAt: null,
      progress: initialProgress(),
      tail: [],
      error: null,
      handle: null,
      pid: null,
      logFile: null,
    };
    this.jobs.push(job);
    this.persist(true);
    this.pump();
    return this.view(job);
  }

  /** Running job first, then the queue in order, then finished jobs newest first. */
  list(): AnalysisJobView[] {
    const active = this.jobs.filter((j) => !isOver(j.state));
    const finished = this.jobs.filter((j) => isOver(j.state)).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
    return [...active, ...finished].map((j) => this.view(j));
  }

  get(id: string): AnalysisJobView | null {
    const job = this.jobs.find((j) => j.id === id);
    return job ? this.view(job) : null;
  }

  /** Cancels a queued job (removed from the queue) or a running one (process killed). False when it is already over. */
  cancel(id: string): boolean {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || isOver(job.state)) return false;
    const wasRunning = job.state === 'running';
    job.state = 'cancelled';
    job.finishedAt = this.now();
    job.error = null;
    if (wasRunning) {
      job.handle?.kill();
      job.handle = null;
    }
    this.trim();
    this.persist(true);
    this.pump();
    return true;
  }

  private callbacks(job: Job): RunCallbacks {
    let exited = false;
    return {
      onLine: (line) => {
        if (job.state !== 'running') return;
        const clean = line.trim();
        if (!clean) return;
        job.tail.push(clean.slice(0, 300));
        if (job.tail.length > TAIL_LINES) job.tail.splice(0, job.tail.length - TAIL_LINES);
        applyLine(job.progress, clean);
        this.persist(false);
      },
      onExit: (result) => {
        if (exited) return;
        exited = true;
        job.handle = null;
        if (job.state !== 'running') return; // cancelled meanwhile
        if (result.error || (!result.unknown && result.code !== 0)) {
          const cause = lastMeaningfulLine(job.tail);
          this.settle(job, 'failed', result.error ?? `분석기가 오류로 끝났어요 (종료 코드 ${result.code})${cause ? `: ${cause}` : '.'}`);
          return;
        }
        this.deps.verify(job.input, job.startedAt ?? job.createdAt).then(
          () => this.settle(job, 'done'),
          (e: unknown) => {
            const message = e instanceof Error ? e.message : String(e);
            if (result.unknown) this.settle(job, 'interrupted', INTERRUPTED_MESSAGE);
            else this.settle(job, 'failed', message);
          },
        );
      },
    };
  }

  private remember(job: Job, handle: RunHandle) {
    job.handle = handle;
    job.pid = handle.pid;
    job.logFile = handle.logFile;
  }

  private pump() {
    if (this.jobs.some((j) => j.state === 'running')) return;
    const next = this.jobs.find((j) => j.state === 'queued');
    if (!next) return;
    next.state = 'running';
    next.startedAt = this.now();
    const callbacks = this.callbacks(next);
    try {
      this.remember(next, this.deps.runner.run(next.input, next.id, callbacks));
      this.persist(true);
    } catch (e) {
      this.settle(next, 'failed', e instanceof Error ? e.message : String(e));
    }
  }

  private attach(job: Job) {
    // the log is replayed from its start, so progress and tail are rebuilt from scratch
    job.progress = initialProgress();
    job.tail = [];
    try {
      this.remember(job, this.deps.runner.attach({ input: job.input, pid: job.pid, logFile: job.logFile }, this.callbacks(job)));
    } catch {
      this.settle(job, 'interrupted', INTERRUPTED_MESSAGE);
    }
  }

  private settle(job: Job, state: 'done' | 'failed' | 'interrupted', error?: string) {
    if (job.state !== 'running') return;
    job.state = state;
    job.finishedAt = this.now();
    job.error = error ?? null;
    if (state === 'done') for (const s of Object.keys(job.progress.stages) as (keyof JobProgress['stages'])[]) job.progress.stages[s] = 'done';
    this.trim();
    this.persist(true);
    this.pump();
  }

  private trim() {
    const keep = this.deps.maxFinished ?? 12;
    const finished = this.jobs.filter((j) => isOver(j.state)).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
    for (const old of finished.slice(keep)) {
      this.jobs.splice(this.jobs.indexOf(old), 1);
      this.deps.onDrop?.(this.snapshot(old));
    }
  }

  private snapshot(j: Job): PersistedJob {
    return {
      id: j.id,
      input: j.input,
      state: j.state,
      createdAt: j.createdAt,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      progress: { ...j.progress, stages: { ...j.progress.stages } },
      tail: [...j.tail],
      error: j.error,
      pid: j.pid,
      logFile: j.logFile,
    };
  }

  /** Saves now (`force`) or at most once per second (progress lines). */
  private persist(force: boolean) {
    if (!this.deps.save) return;
    const save = this.deps.save;
    const run = () => {
      this.lastSave = this.now();
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = null;
      save(this.jobs.map((j) => this.snapshot(j)));
    };
    if (force || this.now() - this.lastSave >= SAVE_EVERY_MS) return run();
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(run, SAVE_EVERY_MS);
      this.saveTimer.unref?.();
    }
  }

  private view(job: Job): AnalysisJobView {
    const now = this.now();
    const end = job.finishedAt ?? now;
    const elapsedMs = job.startedAt === null ? 0 : Math.max(0, end - job.startedAt);
    const queued = this.jobs.filter((j) => j.state === 'queued');
    const running = job.state === 'running';
    const kind = job.input.kind ?? 'video';
    return {
      id: job.id,
      kind,
      clipId: job.input.clipId,
      title: job.input.title,
      fileName: job.input.fileName,
      state: job.state,
      queuePosition: job.state === 'queued' ? queued.indexOf(job) + (this.jobs.some((j) => j.state === 'running') ? 1 : 0) : 0,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      elapsedMs,
      durationSec: job.input.durationSec,
      members: job.input.members,
      progress: { ...job.progress, stages: { ...job.progress.stages } },
      estimate:
        kind === 'video' && (running || job.state === 'queued')
          ? estimate(job.progress, elapsedMs / 1000, { durationSec: job.input.durationSec, analysisFps: this.deps.analysisFps ?? 15, typicalPoseFps: this.deps.typicalPoseFps() })
          : null,
      tail: [...job.tail],
      error: job.error,
      command: this.deps.command(job.input),
    };
  }
}
