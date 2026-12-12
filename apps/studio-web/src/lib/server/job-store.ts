import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PersistedJob } from './analysis-queue.ts';

export const JOBS_SCHEMA = 'kc-jobs-v1';

/** Reads `jobs.json`; a missing, damaged or foreign file gives an empty list (the file is only a convenience). */
export async function readJobsFile(file: string): Promise<PersistedJob[]> {
  try {
    const data = JSON.parse(await readFile(file, 'utf8')) as { schema?: unknown; jobs?: unknown };
    if (data.schema !== JOBS_SCHEMA || !Array.isArray(data.jobs)) return [];
    return data.jobs.filter(isPersistedJob);
  } catch {
    return [];
  }
}

function isPersistedJob(value: unknown): value is PersistedJob {
  if (!value || typeof value !== 'object') return false;
  const j = value as Record<string, unknown>;
  const input = j.input as Record<string, unknown> | undefined;
  return (
    typeof j.id === 'string' &&
    typeof j.state === 'string' &&
    ['queued', 'running', 'done', 'failed', 'cancelled', 'interrupted'].includes(j.state) &&
    typeof j.createdAt === 'number' &&
    !!input &&
    typeof input.clipId === 'string' &&
    typeof input.videoPath === 'string' &&
    !!j.progress &&
    typeof j.progress === 'object' &&
    Array.isArray(j.tail)
  );
}

/**
 * Writes the job list atomically (temp file + rename). Writes never overlap: while one is running, newer snapshots
 * replace each other and only the latest is written next.
 */
export function createJobsWriter(file: string): { save(jobs: PersistedJob[]): void; flush(): Promise<void> } {
  let pending: PersistedJob[] | null = null;
  let running: Promise<void> | null = null;
  const drain = async () => {
    while (pending) {
      const jobs = pending;
      pending = null;
      try {
        await mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify({ schema: JOBS_SCHEMA, jobs }, null, 1) + '\n');
        await rename(tmp, file);
      } catch {
        /* disk full / folder removed: the list simply is not remembered */
      }
    }
    running = null;
  };
  return {
    save(jobs) {
      pending = jobs;
      running ??= drain();
    },
    flush: async () => {
      await running;
    },
  };
}
