import { spawn, type ChildProcess } from 'node:child_process';

export type JobState = 'running' | 'done' | 'failed';

export interface JobStatus {
  state: JobState;
  /** epoch ms */
  startedAt: number;
  finishedAt?: number;
  /** last output lines (stdout + stderr), oldest first */
  tail: string[];
  error?: string;
}

export interface JobSpec {
  cmd: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** runs after exit code 0; throw to mark the job failed (e.g. output file did not validate) */
  onSuccess?: () => Promise<void>;
}

const TAIL_LINES = 14;

interface Job {
  status: JobStatus;
  child: ChildProcess | null;
}

/** Runs at most one background process per key and keeps its last status for polling. No external deps. */
export class JobRegistry {
  private jobs = new Map<string, Job>();

  get(key: string): JobStatus | null {
    const job = this.jobs.get(key);
    return job ? { ...job.status, tail: [...job.status.tail] } : null;
  }

  /** Starts the job unless one with the same key is running; returns the current status either way. */
  start(key: string, spec: JobSpec): JobStatus {
    const existing = this.jobs.get(key);
    if (existing?.status.state === 'running') return this.get(key)!;

    const status: JobStatus = { state: 'running', startedAt: Date.now(), tail: [] };
    const job: Job = { status, child: null };
    this.jobs.set(key, job);

    const push = (chunk: Buffer, carry: { text: string }) => {
      carry.text += chunk.toString('utf8');
      const lines = carry.text.split(/\r?\n|\r/);
      carry.text = lines.pop() ?? '';
      for (const line of lines) {
        const clean = line.trim();
        if (clean) status.tail.push(clean.slice(0, 300));
      }
      if (status.tail.length > TAIL_LINES) status.tail.splice(0, status.tail.length - TAIL_LINES);
    };

    let settled = false;
    const finish = (state: 'done' | 'failed', error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      status.state = state;
      status.finishedAt = Date.now();
      if (error) status.error = error;
      job.child = null;
    };

    let timer: NodeJS.Timeout;
    try {
      const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: spec.env ?? process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      job.child = child;
      const out = { text: '' };
      const err = { text: '' };
      child.stdout?.on('data', (c: Buffer) => push(c, out));
      child.stderr?.on('data', (c: Buffer) => push(c, err));
      timer = setTimeout(() => {
        child.kill();
        finish('failed', `시간이 너무 오래 걸려 중단했어요 (${Math.round(spec.timeoutMs / 1000)}초).`);
      }, spec.timeoutMs);
      child.on('error', (e: NodeJS.ErrnoException) => {
        finish('failed', e.code === 'ENOENT' ? `실행 파일을 찾지 못했어요: ${spec.cmd}` : e.message);
      });
      child.on('close', (code) => {
        if (settled) return;
        if (out.text.trim()) status.tail.push(out.text.trim());
        if (err.text.trim()) status.tail.push(err.text.trim());
        if (code !== 0) {
          finish('failed', `분석기가 오류로 끝났어요 (종료 코드 ${code}).`);
          return;
        }
        (spec.onSuccess?.() ?? Promise.resolve()).then(
          () => finish('done'),
          (e: unknown) => finish('failed', e instanceof Error ? e.message : String(e)),
        );
      });
    } catch (e) {
      timer = setTimeout(() => undefined, 0);
      finish('failed', e instanceof Error ? e.message : String(e));
    }
    return this.get(key)!;
  }
}
