import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initialProgress } from '../src/lib/analysis/job-progress.ts';
import type { PersistedJob } from '../src/lib/server/analysis-queue.ts';
import { createJobsWriter, JOBS_SCHEMA, readJobsFile } from '../src/lib/server/job-store.ts';
import { LogTail } from '../src/lib/server/log-tail.ts';
import { lineSplitter } from '../src/lib/server/lines.ts';

const job = (id: string, state: PersistedJob['state'] = 'done'): PersistedJob => ({
  id,
  input: { clipId: id, title: id, fileName: `${id}.mp4`, videoPath: `/v/${id}.mp4`, durationSec: 10, members: null },
  state,
  createdAt: 1,
  startedAt: 2,
  finishedAt: 3,
  progress: initialProgress(),
  tail: ['x'],
  error: null,
  pid: null,
  logFile: null,
});

async function tmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kc-jobs-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('jobs file: written atomically, read back unchanged', async () => {
  await tmp(async (dir) => {
    const file = path.join(dir, 'jobs', 'jobs.json');
    const writer = createJobsWriter(file);
    writer.save([job('a'), job('b', 'failed')]);
    await writer.flush();
    const raw = JSON.parse(await readFile(file, 'utf8')) as { schema: string };
    assert.equal(raw.schema, JOBS_SCHEMA);
    assert.deepEqual((await readJobsFile(file)).map((j) => [j.id, j.state]), [['a', 'done'], ['b', 'failed']]);
  });
});

test('jobs file: only the latest of several quick saves is kept, no temp files left', async () => {
  await tmp(async (dir) => {
    const file = path.join(dir, 'jobs.json');
    const writer = createJobsWriter(file);
    for (let i = 0; i < 25; i++) writer.save([job(`j${i}`)]);
    await writer.flush();
    assert.deepEqual((await readJobsFile(file)).map((j) => j.id), ['j24']);
    const { readdir } = await import('node:fs/promises');
    assert.deepEqual(await readdir(dir), ['jobs.json']);
  });
});

test('jobs file: missing, damaged, foreign or half-valid files are tolerated', async () => {
  await tmp(async (dir) => {
    const file = path.join(dir, 'jobs.json');
    assert.deepEqual(await readJobsFile(file), []);
    await writeFile(file, '{not json');
    assert.deepEqual(await readJobsFile(file), []);
    await writeFile(file, JSON.stringify({ schema: 'other', jobs: [job('a')] }));
    assert.deepEqual(await readJobsFile(file), []);
    await writeFile(file, JSON.stringify({ schema: JOBS_SCHEMA, jobs: [job('a'), { id: 'broken' }, null, { ...job('c'), state: 'weird' }] }));
    assert.deepEqual((await readJobsFile(file)).map((j) => j.id), ['a']);
  });
});

test('LogTail: follows appended lines, handles a file that appears late and an unterminated last line', async () => {
  await tmp(async (dir) => {
    const file = path.join(dir, 'x.log');
    const lines: string[] = [];
    const tail = new LogTail(file, (l) => lines.push(l));
    await tail.poll(); // file does not exist yet
    assert.deepEqual(lines, []);
    await writeFile(file, '[pose] 50/100 frames\n[pose] 10');
    await tail.poll();
    assert.deepEqual(lines, ['[pose] 50/100 frames']);
    await appendFile(file, '0/100 frames\n[done] x');
    await tail.stop();
    assert.deepEqual(lines, ['[pose] 50/100 frames', '[pose] 100/100 frames', '[done] x']);
  });
});

test('LogTail: a second tail on the same file replays everything (what a restarted server does)', async () => {
  await tmp(async (dir) => {
    const file = path.join(dir, 'x.log');
    await writeFile(file, 'a\nb\nc\n');
    const lines: string[] = [];
    const tail = new LogTail(file, (l) => lines.push(l));
    await tail.stop();
    assert.deepEqual(lines, ['a', 'b', 'c']);
  });
});

test('lineSplitter: a multi-byte character split across chunks stays intact', () => {
  const out: string[] = [];
  const s = lineSplitter((l) => out.push(l));
  const bytes = Buffer.from('분석\n');
  s.push(bytes.subarray(0, 4));
  s.push(bytes.subarray(4));
  assert.deepEqual(out, ['분석']);
});
