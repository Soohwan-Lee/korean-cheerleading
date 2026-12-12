import { applyLine, estimate, initialProgress, type JobProgress } from '../analysis/job-progress.ts';
import type { AnalysisJobState, AnalysisJobView } from '../analysis/job-types.ts';

/** What the queue needs to know to run one `kc-analyze video` job. */
export interface JobInput {
  clipId: string;
  title: string;
  fileName: string;
  videoPath: string;
  durationSec: number | null;
  members: number | null;
}

export interface RunCallbacks {
  onLine(line: string): void;
  /** exactly once: process ended (code, or an error message when it could not start) */
  onExit(result: { code: number | null; error?: string }): void;
}
export interface RunHandle {
  kill(): void;
}
/** Starts the analyzer process; injected so the queue can be tested without Python. */
export interface Runner {
  run(input: JobInput, callbacks: RunCallbacks): RunHandle;
}

export interface QueueDeps {
  runner: Runner;
  /** runs after exit code 0; throw to fail the job (e.g. analysis.json missing or invalid) */
  verify(input: JobInput): Promise<void>;
  /** exact CLI command for this job, shown on failure */
  command(input: JobInput): string;
  typicalPoseFps(): number;
  analysisFps?: number;
  now?: () => number;
  /** finished jobs kept for display */
  maxFinished?: number;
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
}

const TAIL_LINES = 14;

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

/**
 * FIFO queue that runs one analysis at a time (pose estimation already uses the whole machine), keeps the
 * stage progress parsed from the analyzer's output, and can cancel a queued or running job.
 */
export class AnalysisQueue {
  private jobs: Job[] = [];
  private seq = 0;
  private readonly deps: QueueDeps;
  private readonly now: () => number;

  constructor(deps: QueueDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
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
    };
    this.jobs.push(job);
    this.pump();
    return this.view(job);
  }

  /** Running job first, then the queue in order, then finished jobs newest first. */
  list(): AnalysisJobView[] {
    const active = this.jobs.filter((j) => j.state === 'running' || j.state === 'queued');
    const finished = this.jobs.filter((j) => j.state !== 'running' && j.state !== 'queued').sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
    return [...active, ...finished].map((j) => this.view(j));
  }

  get(id: string): AnalysisJobView | null {
    const job = this.jobs.find((j) => j.id === id);
    return job ? this.view(job) : null;
  }

  /** Cancels a queued job (removed from the queue) or a running one (process killed). False when it is already over. */
  cancel(id: string): boolean {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || (job.state !== 'queued' && job.state !== 'running')) return false;
    const wasRunning = job.state === 'running';
    job.state = 'cancelled';
    job.finishedAt = this.now();
    job.error = null;
    if (wasRunning) {
      job.handle?.kill();
      job.handle = null;
    }
    this.trim();
    this.pump();
    return true;
  }

  private pump() {
    if (this.jobs.some((j) => j.state === 'running')) return;
    const next = this.jobs.find((j) => j.state === 'queued');
    if (!next) return;
    next.state = 'running';
    next.startedAt = this.now();
    let exited = false;
    const callbacks: RunCallbacks = {
      onLine: (line) => {
        if (next.state !== 'running') return;
        const clean = line.trim();
        if (!clean) return;
        next.tail.push(clean.slice(0, 300));
        if (next.tail.length > TAIL_LINES) next.tail.splice(0, next.tail.length - TAIL_LINES);
        applyLine(next.progress, clean);
      },
      onExit: (result) => {
        if (exited) return;
        exited = true;
        next.handle = null;
        if (next.state !== 'running') return; // cancelled meanwhile
        if (result.error || result.code !== 0) {
          const cause = lastMeaningfulLine(next.tail);
          this.settle(next, 'failed', result.error ?? `분석기가 오류로 끝났어요 (종료 코드 ${result.code})${cause ? `: ${cause}` : '.'}`);
          return;
        }
        this.deps.verify(next.input).then(
          () => this.settle(next, 'done'),
          (e: unknown) => this.settle(next, 'failed', e instanceof Error ? e.message : String(e)),
        );
      },
    };
    try {
      next.handle = this.deps.runner.run(next.input, callbacks);
    } catch (e) {
      exited = true;
      this.settle(next, 'failed', e instanceof Error ? e.message : String(e));
    }
  }

  private settle(job: Job, state: 'done' | 'failed', error?: string) {
    if (job.state !== 'running') return;
    job.state = state;
    job.finishedAt = this.now();
    job.error = error ?? null;
    if (state === 'done') for (const s of Object.keys(job.progress.stages) as (keyof JobProgress['stages'])[]) job.progress.stages[s] = 'done';
    this.trim();
    this.pump();
  }

  private trim() {
    const keep = this.deps.maxFinished ?? 12;
    const finished = this.jobs.filter((j) => j.state !== 'running' && j.state !== 'queued').sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
    for (const old of finished.slice(keep)) this.jobs.splice(this.jobs.indexOf(old), 1);
  }

  private view(job: Job): AnalysisJobView {
    const now = this.now();
    const end = job.finishedAt ?? now;
    const elapsedMs = job.startedAt === null ? 0 : Math.max(0, end - job.startedAt);
    const queued = this.jobs.filter((j) => j.state === 'queued');
    const running = job.state === 'running';
    return {
      id: job.id,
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
        running || job.state === 'queued'
          ? estimate(job.progress, elapsedMs / 1000, { durationSec: job.input.durationSec, analysisFps: this.deps.analysisFps ?? 15, typicalPoseFps: this.deps.typicalPoseFps() })
          : null,
      tail: [...job.tail],
      error: job.error,
      command: this.deps.command(job.input),
    };
  }
}
