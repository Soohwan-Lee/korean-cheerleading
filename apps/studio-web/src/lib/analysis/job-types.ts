import type { Estimate, JobProgress } from './job-progress.ts';

export type AnalysisJobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';
/** `video` = full `kc-analyze video`; `reapply` = `kc-analyze reapply` (ids.json changes, no pose run). */
export type AnalysisJobKind = 'video' | 'reapply';

/** What the API returns for one analysis job (and what the library page renders). */
export interface AnalysisJobView {
  id: string;
  kind: AnalysisJobKind;
  clipId: string;
  title: string;
  /** file name of the source video (corpus copy) */
  fileName: string;
  state: AnalysisJobState;
  /** 0 = running or next; counts the queued jobs ahead of this one */
  queuePosition: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  elapsedMs: number;
  durationSec: number | null;
  members: number | null;
  progress: JobProgress;
  estimate: Estimate | null;
  /** last output lines, oldest first */
  tail: string[];
  error: string | null;
  /** the exact CLI command (run from the repo root) that does the same thing */
  command: string;
}

export interface AnalysisJobsPayload {
  jobs: AnalysisJobView[];
}

export interface CorpusFile {
  file: string;
  clipId: string;
  title: string | null;
  bytes: number;
  /** a finished analysis already exists for this clip id */
  analysed: boolean;
}
