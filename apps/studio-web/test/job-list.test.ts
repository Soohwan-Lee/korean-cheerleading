import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleJobs } from '../src/lib/analysis/job-list.ts';
import type { AnalysisJobView } from '../src/lib/analysis/job-types.ts';

const NOW = 1_800_000_000_000;
let n = 0;
function job(over: Partial<AnalysisJobView>): AnalysisJobView {
  n += 1;
  return { id: `j${n}`, kind: 'video', clipId: `c${n}`, title: 't', fileName: 'f.mp4', state: 'done', queuePosition: 0, createdAt: NOW - 1000, startedAt: null, finishedAt: NOW - 1000, elapsedMs: 0, durationSec: null, members: null, progress: {} as never, estimate: null, tail: [], error: null, command: '', ...over };
}

test('running and queued jobs always show, fresh finished ones too, old and internal ones do not', () => {
  const jobs = [
    job({ id: 'run', state: 'running', createdAt: NOW - 9e9, finishedAt: null }),
    job({ id: 'queued', state: 'queued', finishedAt: null }),
    job({ id: 'fresh', state: 'done', finishedAt: NOW - 60_000 }),
    job({ id: 'old', state: 'done', finishedAt: NOW - 3 * 3_600_000 }),
    job({ id: 'reapply-done', kind: 'reapply', state: 'done', finishedAt: NOW - 1000 }),
    job({ id: 'reapply-run', kind: 'reapply', state: 'running', finishedAt: null }),
    job({ id: 'failed', state: 'failed', finishedAt: NOW - 3_600_000 }),
    job({ id: 'failed-old', state: 'failed', finishedAt: NOW - 8 * 3_600_000 }),
  ];
  const ids = visibleJobs(jobs, NOW).map((j) => j.id);
  assert.deepEqual(ids.slice(0, 3).sort(), ['queued', 'reapply-run', 'run']);
  assert.deepEqual(ids.slice(3), ['fresh', 'failed']);
});

test('at most four finished jobs, newest first', () => {
  const jobs = Array.from({ length: 7 }, (_, i) => job({ id: `d${i}`, state: 'done', finishedAt: NOW - i * 1000 }));
  assert.deepEqual(visibleJobs(jobs, NOW).map((j) => j.id), ['d0', 'd1', 'd2', 'd3']);
});
