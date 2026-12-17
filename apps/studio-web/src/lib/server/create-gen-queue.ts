import {
  GEN_STAGE_LABEL,
  GEN_WORK_STAGES,
  applyGenLine,
  initialGenProgress,
  type CreateGenJobState,
  type CreateGenJobView,
  type CreateGenProgress,
  type GenStageId,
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
  save?(jobs: PersistedCreateGenJob[]): void;
  onDrop?(job: PersistedCreateGenJob): void;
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
}

const TAIL_LINES = 24;
const SAVE_EVERY_MS = 1000;
export const CREATE_GEN_INTERRUPTED = '중단됨 (서버가 재시작됐어요)';

const isOver = (s: CreateGenJobState) => s !== 'running' && s !== 'queued';

export function genResultsUrls(jobId: string) {
  const id = encodeURIComponent(jobId);
  return {
    previewUrl: `/api/create/results/${id}/preview.mp4`,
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
      };
      this.jobs.push(job);
      const tailSeq = Number.parseInt(p.id.split('-').pop() ?? '0', 36);
      if (Number.isFinite(tailSeq)) this.seq = Math.max(this.seq, tailSeq);
    }
    const running = this.jobs.filter((j) => j.state === 'running');
    for (const extra of running.slice(1)) this.settle(extra, 'interrupted', CREATE_GEN_INTERRUPTED);
    if (running[0]) this.attach(running[0]);
    this.persist(true);
    this.pump();
  }

  enqueue(input: CreateGenInput): CreateGenJobView {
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
        applyGenLine(job.progress, clean);
        this.persist(false);
      },
      onExit: (result) => {
        if (exited) return;
        exited = true;
        job.handle = null;
        if (job.state !== 'running') return;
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

  private pump() {
    if (this.jobs.some((j) => j.state === 'running')) return;
    const next = this.jobs.find((j) => j.state === 'queued');
    if (!next) return;
    next.state = 'running';
    next.startedAt = this.now();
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
