import {
  GEN_STAGE_LABEL,
  GEN_STYLE_DEFAULT,
  GEN_WORK_STAGES,
  applyGenLine,
  initialGenProgress,
  type CreateGenJobState,
  type CreateGenJobView,
  type CreateGenProgress,
  type GenStageId,
  type GenStyle,
} from '../create/gen-params.ts';
import { lastMeaningfulLine, type RunCallbacks, type RunHandle } from './analysis-queue.ts';

export interface CreateGenInput {
  songId: string;
  songTitle: string;
  audioJsonPath: string;
  audioFilePath: string | null;
  startBar: number;
  bars: number;
  members: number;
  seed: number;
  ref: string | null;
  /** Missing on jobs persisted before the option existed: treat as `classic`. */
  style?: GenStyle;
}

export interface CreateGenAttachInfo {
  jobId: string;
  input: CreateGenInput;
  pid: number | null;
  logFile: string | null;
}

export interface CreateGenRunner {
  run(input: CreateGenInput, jobId: string, callbacks: RunCallbacks): RunHandle;
  attach(info: CreateGenAttachInfo, callbacks: RunCallbacks): RunHandle;
}

export interface PersistedCreateGenJob {
  id: string;
  input: CreateGenInput;
  state: CreateGenJobState;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  progress: CreateGenProgress;
  tail: string[];
  error: string | null;
  pid: number | null;
  logFile: string | null;
}

export interface CreateGenQueueDeps {
  runner: CreateGenRunner;
  verify(jobId: string, since: number): Promise<void>;
  now?: () => number;
  maxFinished?: number;
  /** Called with a fresh snapshot on state changes; may return a Promise (awaited before spawn when present). */
  save?(jobs: PersistedCreateGenJob[]): void | Promise<void | boolean>;
  onDrop?(job: PersistedCreateGenJob): void;
  /** Checks whether any `generate4.py` process belonging to this queue is still running on the machine. */
  hasActiveQueueProcess?(knownJobIds: string[]): Promise<boolean>;
  /** Poll interval (ms) while waiting for an external/lingering queue process to exit. Default 1000. */
  busyPollMs?: number;
  /** Retry delay (ms) when `save()` throws synchronously or rejects. Default 500. */
  saveRetryMs?: number;
}

export class DuplicateCreateGenJobError extends Error {
  readonly jobId: string;
  constructor(jobId: string) {
    super('같은 설정으로 안무를 이미 만들고 있거나 대기 중이에요.');
    this.name = 'DuplicateCreateGenJobError';
    this.jobId = jobId;
  }
}

interface Job {
  id: string;
  input: CreateGenInput;
  state: CreateGenJobState;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  progress: CreateGenProgress;
  tail: string[];
  error: string | null;
  handle: RunHandle | null;
  pid: number | null;
  logFile: string | null;
  exited?: boolean;
}

const TAIL_LINES = 24;
const SAVE_EVERY_MS = 1000;
const DEFAULT_BUSY_POLL_MS = 1000;
const DEFAULT_SAVE_RETRY_MS = 500;
export const CREATE_GEN_INTERRUPTED = '중단됨 (서버가 재시작됐어요)';

const isOver = (s: CreateGenJobState) => s !== 'running' && s !== 'queued';

function sameGenRequest(a: CreateGenInput, b: CreateGenInput): boolean {
  return (
    a.songId === b.songId &&
    a.startBar === b.startBar &&
    a.bars === b.bars &&
    a.members === b.members &&
    a.seed === b.seed &&
    a.ref === b.ref &&
    (a.style ?? GEN_STYLE_DEFAULT) === (b.style ?? GEN_STYLE_DEFAULT)
  );
}

export function genResultsUrls(jobId: string) {
  const id = encodeURIComponent(jobId);
  return {
    previewUrl: `/api/create/results/${id}/preview`,
    routineUrl: `/api/create/results/${id}/routine.json`,
    sheetUrl: `/api/create/results/${id}/sheet`,
  };
}

/**
 * Serial FIFO queue for `services/posebench/generate4.py`.
 * Runs strictly one GPU generation subprocess at a time; never touches external GPU processes.
 */
export class CreateGenQueue {
  private jobs: Job[] = [];
  private seq = 0;
  private lastSave = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryPumpTimer: ReturnType<typeof setTimeout> | null = null;
  private stopping = 0;
  private lingering = new Set<string>();
  private checkingActive = false;
  private starting = false;
  private readonly deps: CreateGenQueueDeps;
  private readonly now: () => number;

  constructor(deps: CreateGenQueueDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  restore(persisted: PersistedCreateGenJob[]): void {
    for (const p of persisted) {
      const job: Job = {
        ...p,
        input: { ...p.input },
        progress: { ...p.progress, stages: { ...p.progress.stages } },
        tail: [...p.tail],
        handle: null,
        exited: isOver(p.state),
      };
      this.jobs.push(job);
      const tailSeq = Number.parseInt(p.id.split('-').pop() ?? '0', 36);
      if (Number.isFinite(tailSeq)) this.seq = Math.max(this.seq, tailSeq);
    }
    const running = this.jobs.filter((j) => j.state === 'running');
    if (running[0]) this.attach(running[0]);
    for (const extra of running.slice(1)) this.settle(extra, 'interrupted', CREATE_GEN_INTERRUPTED);
    this.persist(true);
    this.pump();
  }

  enqueue(input: CreateGenInput): CreateGenJobView {
    const dup = this.jobs.find((j) => !isOver(j.state) && sameGenRequest(j.input, input));
    if (dup) throw new DuplicateCreateGenJobError(dup.id);
    const id = `gen-${this.now().toString(36)}-${(++this.seq).toString(36)}`;
    const job: Job = {
      id,
      input: { ...input },
      state: 'queued',
      createdAt: this.now(),
      startedAt: null,
      finishedAt: null,
      progress: initialGenProgress(),
      tail: [],
      error: null,
      handle: null,
      pid: null,
      logFile: null,
      exited: false,
    };
    this.jobs.push(job);
    this.persist(true);
    this.pump();
    return this.view(job);
  }

  list(): CreateGenJobView[] {
    const active = this.jobs.filter((j) => !isOver(j.state));
    const finished = this.jobs
      .filter((j) => isOver(j.state))
      .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
    return [...active, ...finished].map((j) => this.view(j));
  }

  get(id: string): CreateGenJobView | null {
    const job = this.jobs.find((j) => j.id === id);
    return job ? this.view(job) : null;
  }

  cancel(id: string): boolean {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || isOver(job.state)) return false;
    const wasRunning = job.state === 'running';
    const handle = job.handle;
    job.state = 'cancelled';
    job.finishedAt = this.now();
    job.error = null;
    job.handle = null;
    this.trim();
    this.persist(true);
    if (wasRunning && handle) {
      let killRes: void | Promise<void | boolean>;
      try {
        killRes = handle.kill();
      } catch {
        killRes = Promise.resolve(false);
      }
      if (killRes && typeof (killRes as PromiseLike<void | boolean>).then === 'function') {
        this.stopping++;
        if (!job.exited) this.lingering.add(job.id);
        void Promise.resolve(killRes).then(
          (gone) => {
            this.stopping = Math.max(0, this.stopping - 1);
            if (gone !== false || job.exited) {
              this.lingering.delete(job.id);
              this.pump();
            } else {
              this.scheduleLingeringCheck();
            }
          },
          () => {
            this.stopping = Math.max(0, this.stopping - 1);
            if (job.exited) {
              this.lingering.delete(job.id);
              this.pump();
            } else {
              this.scheduleLingeringCheck();
            }
          },
        );
        return true;
      }
    }
    this.pump();
    return true;
  }

  dispose(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.saveRetryTimer) clearTimeout(this.saveRetryTimer);
    if (this.retryPumpTimer) clearTimeout(this.retryPumpTimer);
    this.saveTimer = null;
    this.saveRetryTimer = null;
    this.retryPumpTimer = null;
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
        applyGenLine(job.progress, clean);
        this.persist(false);
      },
      onExit: (result) => {
        if (exited) return;
        exited = true;
        job.exited = true;
        job.handle = null;
        const wasLingering = this.lingering.delete(job.id);
        if (job.state !== 'running') {
          if (wasLingering) this.pump();
          return;
        }
        if (result.error || (!result.unknown && result.code !== 0)) {
          const cause = lastMeaningfulLine(job.tail);
          this.settle(
            job,
            'failed',
            result.error ?? `안무 생성기가 오류로 끝났어요 (종료 코드 ${result.code})${cause ? `: ${cause}` : '.'}`,
          );
          return;
        }
        this.deps.verify(job.id, job.startedAt ?? job.createdAt).then(
          () => this.settle(job, 'done'),
          (e: unknown) => {
            const message = e instanceof Error ? e.message : String(e);
            if (result.unknown) this.settle(job, 'interrupted', CREATE_GEN_INTERRUPTED);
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

  private schedulePumpRetry() {
    if (this.retryPumpTimer) return;
    this.retryPumpTimer = setTimeout(() => {
      this.retryPumpTimer = null;
      this.pump();
    }, this.deps.busyPollMs ?? DEFAULT_BUSY_POLL_MS);
    this.retryPumpTimer.unref?.();
  }

  private scheduleLingeringCheck() {
    if (!this.deps.hasActiveQueueProcess || this.retryPumpTimer) return;
    this.retryPumpTimer = setTimeout(() => {
      this.retryPumpTimer = null;
      if (this.lingering.size === 0) {
        this.pump();
        return;
      }
      if (this.checkingActive) return;
      this.checkingActive = true;
      const knownIds = this.jobs.map((j) => j.id);
      void this.deps.hasActiveQueueProcess!(knownIds).then(
        (active) => {
          this.checkingActive = false;
          if (active) {
            this.scheduleLingeringCheck();
            return;
          }
          this.lingering.clear();
          this.pump();
        },
        () => {
          this.checkingActive = false;
          this.scheduleLingeringCheck();
        },
      );
    }, this.deps.busyPollMs ?? DEFAULT_BUSY_POLL_MS);
    this.retryPumpTimer.unref?.();
  }

  private pump() {
    if (this.stopping > 0 || this.lingering.size > 0 || this.checkingActive || this.starting) return;
    if (this.jobs.some((j) => j.state === 'running')) return;
    const next = this.jobs.find((j) => j.state === 'queued');
    if (!next) return;

    if (this.deps.hasActiveQueueProcess) {
      this.checkingActive = true;
      const knownIds = this.jobs.map((j) => j.id);
      void this.deps.hasActiveQueueProcess(knownIds).then(
        (active) => {
          this.checkingActive = false;
          if (active) {
            this.schedulePumpRetry();
            return;
          }
          this.startNext();
        },
        () => {
          this.checkingActive = false;
          this.schedulePumpRetry();
        },
      );
      return;
    }

    this.startNext();
  }

  private startNext() {
    if (this.stopping > 0 || this.lingering.size > 0 || this.checkingActive || this.starting) return;
    if (this.jobs.some((j) => j.state === 'running')) return;
    const next = this.jobs.find((j) => j.state === 'queued');
    if (!next) return;

    next.state = 'running';
    next.startedAt = this.now();
    next.exited = false;

    const preSave = this.persist(true);
    if (preSave) {
      this.starting = true;
      void preSave.finally(() => {
        this.starting = false;
        if (next.state !== 'running') {
          this.pump();
          return;
        }
        this.spawnJob(next);
      });
      return;
    }

    this.spawnJob(next);
  }

  private spawnJob(next: Job) {
    try {
      this.remember(next, this.deps.runner.run(next.input, next.id, this.callbacks(next)));
      this.persist(true);
    } catch (e) {
      this.settle(next, 'failed', e instanceof Error ? e.message : String(e));
    }
  }

  private attach(job: Job) {
    job.progress = initialGenProgress();
    job.tail = [];
    job.exited = false;
    try {
      this.remember(
        job,
        this.deps.runner.attach(
          { jobId: job.id, input: job.input, pid: job.pid, logFile: job.logFile },
          this.callbacks(job),
        ),
      );
    } catch {
      this.settle(job, 'interrupted', CREATE_GEN_INTERRUPTED);
    }
  }

  private settle(job: Job, state: 'done' | 'failed' | 'interrupted', error?: string) {
    if (job.state !== 'running') return;
    job.state = state;
    job.finishedAt = this.now();
    job.error = error ?? null;
    if (state === 'done') {
      for (const s of GEN_WORK_STAGES) job.progress.stages[s] = 'done';
      job.progress.fraction = 1;
    }
    this.trim();
    this.persist(true);
    this.pump();
  }

  private trim() {
    const keep = this.deps.maxFinished ?? 20;
    const finished = this.jobs
      .filter((j) => isOver(j.state))
      .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
    for (const old of finished.slice(keep)) {
      this.jobs.splice(this.jobs.indexOf(old), 1);
      this.deps.onDrop?.(this.snapshot(old));
    }
  }

  private snapshot(j: Job): PersistedCreateGenJob {
    return {
      id: j.id,
      input: { ...j.input },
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

  private scheduleSaveRetry() {
    if (this.saveRetryTimer) return;
    this.saveRetryTimer = setTimeout(() => {
      this.saveRetryTimer = null;
      this.persist(true);
    }, this.deps.saveRetryMs ?? DEFAULT_SAVE_RETRY_MS);
    this.saveRetryTimer.unref?.();
  }

  private persist(force: boolean): Promise<void> | null {
    if (!this.deps.save) return null;
    const save = this.deps.save;
    const run = (): Promise<void> | null => {
      this.lastSave = this.now();
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = null;
      if (this.saveRetryTimer) clearTimeout(this.saveRetryTimer);
      this.saveRetryTimer = null;
      const snap = this.jobs.map((j) => this.snapshot(j));
      try {
        const res = save(snap);
        if (res && typeof (res as PromiseLike<void | boolean>).then === 'function') {
          return Promise.resolve(res).then(
            () => undefined,
            () => {
              this.scheduleSaveRetry();
            },
          );
        }
      } catch {
        this.scheduleSaveRetry();
      }
      return null;
    };
    if (force || this.now() - this.lastSave >= SAVE_EVERY_MS) return run();
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => void run(), SAVE_EVERY_MS);
      this.saveTimer.unref?.();
    }
    return null;
  }

  private view(job: Job): CreateGenJobView {
    const now = this.now();
    const end = job.finishedAt ?? now;
    const elapsedMs = job.startedAt === null ? 0 : Math.max(0, end - job.startedAt);
    const queued = this.jobs.filter((j) => j.state === 'queued');
    const stage: GenStageId = job.state === 'running' ? job.progress.stage : job.state;
    const progress =
      job.state === 'queued' ? 0 : job.state === 'done' ? 1 : job.progress.fraction;
    return {
      jobId: job.id,
      id: job.id,
      state: job.state,
      queuePosition:
        job.state === 'queued'
          ? queued.indexOf(job) + (this.jobs.some((j) => j.state === 'running') ? 1 : 0)
          : 0,
      outputName: job.id,
      params: {
        songId: job.input.songId,
        songTitle: job.input.songTitle,
        startBar: job.input.startBar,
        bars: job.input.bars,
        members: job.input.members,
        seed: job.input.seed,
        ref: job.input.ref,
        style: job.input.style ?? GEN_STYLE_DEFAULT,
      },
      stage,
      stageLabel: GEN_STAGE_LABEL[stage],
      progress,
      stages: { ...job.progress.stages },
      detail: job.progress.detail,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      elapsedMs,
      tail: [...job.tail],
      error: job.error,
      results: job.state === 'done' ? genResultsUrls(job.id) : null,
    };
  }
}
