import type { AnalysisJobView } from './job-types.ts';

const DONE_KEEP_MS = 30 * 60_000;
const FAILED_KEEP_MS = 6 * 3_600_000;
const FINISHED_MAX = 4;

/**
 * Jobs the library page lists. Running and queued jobs always; finished ones only while they are fresh (the library grid
 * already holds the result), and the internal "recalculate scores" jobs only while they run - otherwise a long-used
 * install shows a wall of old jobs above the videos.
 */
export function visibleJobs(jobs: readonly AnalysisJobView[], now: number): AnalysisJobView[] {
  const live = jobs.filter((j) => j.state === 'running' || j.state === 'queued');
  const finished = jobs
    .filter((j) => j.state !== 'running' && j.state !== 'queued')
    .filter((j) => {
      if (j.kind === 'reapply' && (j.state === 'done' || j.state === 'cancelled')) return false;
      const at = j.finishedAt ?? j.createdAt;
      const keep = j.state === 'done' || j.state === 'cancelled' ? DONE_KEEP_MS : FAILED_KEEP_MS;
      return now - at <= keep;
    })
    .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt))
    .slice(0, FINISHED_MAX);
  return [...live, ...finished];
}
