import assert from 'node:assert/strict';
import test from 'node:test';
import { REST_SEC, applyLine, estimate, initialProgress } from '../src/lib/analysis/job-progress.ts';
import { AnalysisQueue, DuplicateJobError, INTERRUPTED_MESSAGE, type AttachInfo, type JobInput, type PersistedJob, type RunCallbacks, type Runner } from '../src/lib/server/analysis-queue.ts';
import { lineSplitter } from '../src/lib/server/lines.ts';

const input = (clipId: string, extra: Partial<JobInput> = {}): JobInput => ({ clipId, title: clipId, fileName: `${clipId}.mp4`, videoPath: `/v/${clipId}.mp4`, durationSec: 100, members: null, ...extra });

/** Runner whose processes are driven by the test. */
function fakeRunner() {
  const runs: { input: JobInput; jobId: string; cb: RunCallbacks; killed: boolean }[] = [];
  const attaches: { info: AttachInfo; cb: RunCallbacks; killed: boolean }[] = [];
  const runner: Runner = {
    run(inp, jobId, cb) {
      const rec = { input: inp, jobId, cb, killed: false };
      runs.push(rec);
      return { pid: 1000 + runs.length, logFile: `/logs/${jobId}.log`, kill: () => void (rec.killed = true) };
    },
    attach(info, cb) {
      const rec = { info, cb, killed: false };
      attaches.push(rec);
      return { pid: info.pid, logFile: info.logFile, kill: () => void (rec.killed = true) };
    },
  };
  return { runner, runs, attaches };
}
const flush = () => new Promise((r) => setImmediate(r));
function makeQueue(verify: (i: JobInput, since: number) => Promise<void> = async () => undefined) {
  const f = fakeRunner();
  let t = 1000;
  const saves: PersistedJob[][] = [];
  const dropped: string[] = [];
  const queue = new AnalysisQueue({
    runner: f.runner,
    verify,
    command: (i) => `kc ${i.clipId}`,
    typicalPoseFps: () => 5,
    now: () => (t += 10),
    save: (jobs) => saves.push(JSON.parse(JSON.stringify(jobs)) as PersistedJob[]),
    onDrop: (job) => dropped.push(job.id),
  });
  return { queue, ...f, saves, dropped };
}

test('progress: lines the analyzer prints move the stages forward', () => {
  const p = initialProgress();
  assert.equal(p.stages.prepare, 'running');
  applyLine(p, '[pose] 50/1922 frames  5.4 fps');
  assert.equal(p.stages.prepare, 'done');
  assert.equal(p.stages.pose, 'running');
  assert.deepEqual([p.poseDone, p.poseTotal, p.poseFps], [50, 1922, 5.4]);
  applyLine(p, '[pose] {"frames": 1922}');
  assert.equal(p.stages.pose, 'done');
  assert.equal(p.stages.track, 'running');
  applyLine(p, '[track] 12 tracklets');
  applyLine(p, '[id] members=4');
  assert.equal(p.stages.id, 'done');
  assert.equal(p.stages.beats, 'running');
  applyLine(p, '[audio] bpm=120 beats=200 countOffset=0 device=cpu');
  applyLine(p, '[analyze] windows=10 total=80');
  assert.equal(p.stages.judge, 'done');
  applyLine(p, '[done] /x/analysis.json');
  assert.ok(Object.values(p.stages).every((s) => s === 'done'));
});

test('progress: stages that never print are marked skipped, unknown lines are ignored', () => {
  const p = initialProgress();
  applyLine(p, 'warning: something else');
  assert.equal(p.stages.prepare, 'running');
  applyLine(p, '[id] members=3'); // pose/track lines missing (cached run)
  assert.equal(p.stages.pose, 'skipped');
  assert.equal(p.stages.track, 'skipped');
  assert.equal(p.stages.id, 'done');
});

test('estimate: uses video length at the typical speed, then the measured speed', () => {
  const ctx = { durationSec: 120, analysisFps: 15, typicalPoseFps: 6 };
  const p = initialProgress();
  const e0 = estimate(p, 0, ctx);
  assert.ok(e0);
  assert.equal(e0.basis, 'typical-speed');
  assert.ok(e0.remainingSec > 120 * 15 / 6); // pose + fixed rest
  applyLine(p, '[pose] 900/1800 frames  9.0 fps');
  const e1 = estimate(p, 100, ctx);
  assert.ok(e1);
  assert.equal(e1.basis, 'measured-speed');
  assert.ok(Math.abs(e1.remainingSec - (900 / 9 + REST_SEC)) < 1e-6);
  assert.equal(estimate(initialProgress(), 0, { durationSec: null, analysisFps: 15, typicalPoseFps: 6 }), null);
});

test('queue: one job at a time, FIFO', async () => {
  const { queue, runs } = makeQueue();
  const a = queue.enqueue(input('a'));
  const b = queue.enqueue(input('b'));
  assert.equal(runs.length, 1);
  assert.equal(a.state, 'running');
  assert.equal(queue.get(b.id)?.state, 'queued');
  assert.equal(queue.get(b.id)?.queuePosition, 1);
  runs[0].cb.onExit({ code: 0 });
  await flush();
  assert.equal(queue.get(a.id)?.state, 'done');
  assert.equal(runs.length, 2);
  assert.equal(runs[1].input.clipId, 'b');
  assert.equal(queue.get(b.id)?.state, 'running');
  assert.deepEqual(queue.list().map((j) => j.clipId), ['b', 'a']);
});

test('queue: the same clip id cannot be queued twice, but can run again after it finished', async () => {
  const { queue, runs } = makeQueue();
  queue.enqueue(input('a'));
  assert.throws(() => queue.enqueue(input('a')), DuplicateJobError);
  runs[0].cb.onExit({ code: 0 });
  await flush();
  assert.doesNotThrow(() => queue.enqueue(input('a')));
});

test('queue: output lines feed progress and the tail (bounded)', () => {
  const { queue, runs } = makeQueue();
  const a = queue.enqueue(input('a'));
  runs[0].cb.onLine('[pose] 100/1500 frames  5.0 fps');
  for (let i = 0; i < 30; i++) runs[0].cb.onLine(`noise ${i}`);
  const v = queue.get(a.id);
  assert.ok(v);
  assert.equal(v.progress.stages.pose, 'running');
  assert.equal(v.progress.poseDone, 100);
  assert.equal(v.tail.length, 14);
  assert.equal(v.tail.at(-1), 'noise 29');
  assert.equal(v.command, 'kc a');
});

test('queue: a non-zero exit fails the job with the exit code and the next job starts', async () => {
  const { queue, runs } = makeQueue();
  const a = queue.enqueue(input('a'));
  queue.enqueue(input('b'));
  runs[0].cb.onExit({ code: 2 });
  await flush();
  const v = queue.get(a.id);
  assert.equal(v?.state, 'failed');
  assert.match(v?.error ?? '', /종료 코드 2/);
  assert.equal(runs.length, 2);
});

test('queue: the failure message carries the last meaningful output line', async () => {
  const { queue, runs } = makeQueue();
  const a = queue.enqueue(input('a'));
  runs[0].cb.onLine('Traceback (most recent call last):');
  runs[0].cb.onLine('TypeError: unsupported operand');
  runs[0].cb.onLine('   ~~~~~^~~~~');
  runs[0].cb.onExit({ code: 1 });
  await flush();
  assert.equal(queue.get(a.id)?.error, '분석기가 오류로 끝났어요 (종료 코드 1): TypeError: unsupported operand');
});

test('queue: exit 0 but failed verification is a failure', async () => {
  const { queue, runs } = makeQueue(async () => {
    throw new Error('결과 파일이 없어요');
  });
  const a = queue.enqueue(input('a'));
  runs[0].cb.onExit({ code: 0 });
  await flush();
  assert.equal(queue.get(a.id)?.state, 'failed');
  assert.equal(queue.get(a.id)?.error, '결과 파일이 없어요');
});

test('queue: a process that cannot start fails the job', async () => {
  const { queue, runs } = makeQueue();
  const a = queue.enqueue(input('a'));
  runs[0].cb.onExit({ code: null, error: 'uv 없음' });
  await flush();
  assert.equal(queue.get(a.id)?.state, 'failed');
  assert.equal(queue.get(a.id)?.error, 'uv 없음');
});

test('queue: cancelling a running job kills it, ignores its late exit, and starts the next', async () => {
  const { queue, runs } = makeQueue();
  const a = queue.enqueue(input('a'));
  const b = queue.enqueue(input('b'));
  assert.equal(queue.cancel(a.id), true);
  assert.equal(runs[0].killed, true);
  assert.equal(queue.get(a.id)?.state, 'cancelled');
  assert.equal(runs.length, 2);
  runs[0].cb.onExit({ code: null }); // the killed process reports back later
  runs[0].cb.onLine('[pose] 10/10 frames  1.0 fps');
  await flush();
  assert.equal(queue.get(a.id)?.state, 'cancelled');
  assert.equal(queue.get(b.id)?.state, 'running');
  assert.equal(queue.cancel(a.id), false);
});

test('queue: cancelling a queued job removes it from the line without killing anything', async () => {
  const { queue, runs } = makeQueue();
  const a = queue.enqueue(input('a'));
  const b = queue.enqueue(input('b'));
  const c = queue.enqueue(input('c'));
  assert.equal(queue.get(c.id)?.queuePosition, 2);
  assert.equal(queue.cancel(b.id), true);
  assert.equal(runs[0].killed, false);
  assert.equal(queue.get(c.id)?.queuePosition, 1);
  runs[0].cb.onExit({ code: 0 });
  await flush();
  assert.equal(queue.get(a.id)?.state, 'done');
  assert.equal(runs[1].input.clipId, 'c');
});

test('queue: a throwing runner fails the job instead of blocking the queue', () => {
  const queue = new AnalysisQueue({
    runner: {
      run() {
        throw new Error('boom');
      },
      attach() {
        throw new Error('boom');
      },
    },
    verify: async () => undefined,
    command: () => '',
    typicalPoseFps: () => 5,
  });
  const a = queue.enqueue(input('a'));
  assert.equal(queue.get(a.id)?.state, 'failed');
  assert.equal(queue.get(a.id)?.error, 'boom');
});

test('queue: keeps only the most recent finished jobs', async () => {
  const f = fakeRunner();
  const dropped: string[] = [];
  const queue = new AnalysisQueue({ runner: f.runner, verify: async () => undefined, command: () => '', typicalPoseFps: () => 5, maxFinished: 2, onDrop: (j) => dropped.push(j.id) });
  for (let i = 0; i < 4; i++) {
    queue.enqueue(input(`c${i}`));
    f.runs[i].cb.onExit({ code: 0 });
    await flush();
  }
  assert.equal(queue.list().length, 2);
  assert.equal(dropped.length, 2);
});

test('lineSplitter: handles \\n, \\r\\n, \\r and chunk boundaries', () => {
  const lines: string[] = [];
  const s = lineSplitter((l) => lines.push(l));
  s.push('[pose] 50/10');
  s.push('0 frames\r\n[pose] 100/100 frames\r');
  s.push('tail');
  s.flush();
  assert.deepEqual(lines, ['[pose] 50/100 frames', '[pose] 100/100 frames', 'tail']);
});

/** A server restart: a second queue is built from what the first one saved. */
function restarted(saved: PersistedJob[], verify: (i: JobInput, since: number) => Promise<void> = async () => undefined) {
  const f = fakeRunner();
  let t = 5_000_000;
  const queue = new AnalysisQueue({ runner: f.runner, verify, command: (i) => `kc ${i.clipId}`, typicalPoseFps: () => 5, now: () => (t += 10) });
  queue.restore(JSON.parse(JSON.stringify(saved)) as PersistedJob[]);
  return { queue, ...f };
}

test('persistence: every state change is saved with pid and log file, and the snapshot is plain JSON', () => {
  const { queue, runs, saves } = makeQueue();
  queue.enqueue(input('a'));
  queue.enqueue(input('b'));
  const last = saves.at(-1);
  assert.ok(last);
  assert.deepEqual(last.map((j) => [j.input.clipId, j.state]), [['a', 'running'], ['b', 'queued']]);
  assert.equal(last[0].pid, 1001);
  assert.equal(last[0].logFile, `/logs/${runs[0].jobId}.log`);
  assert.equal(last[1].pid, null);
});

test('persistence: progress lines are saved at most once a second', () => {
  const f = fakeRunner();
  let t = 1000;
  const saves: number[] = [];
  const queue = new AnalysisQueue({ runner: f.runner, verify: async () => undefined, command: () => '', typicalPoseFps: () => 5, now: () => t, save: (jobs) => saves.push(jobs.length) });
  queue.enqueue(input('a'));
  const base = saves.length;
  for (let i = 0; i < 20; i++) f.runs[0].cb.onLine(`[pose] ${i}/100 frames  5.0 fps`);
  assert.equal(saves.length, base, 'no extra saves inside the same second');
  t += 1500;
  f.runs[0].cb.onLine('[pose] 50/100 frames  5.0 fps');
  assert.equal(saves.length, base + 1);
});

test('restart: a job that is still running is re-attached, its log replayed, and it finishes normally', async () => {
  const first = makeQueue();
  const a = first.queue.enqueue(input('a'));
  first.queue.enqueue(input('b'));
  first.runs[0].cb.onLine('[pose] 50/100 frames  5.0 fps');
  const saved = first.saves.at(-1) as PersistedJob[];
  const second = restarted(saved);
  assert.equal(second.attaches.length, 1);
  assert.equal(second.attaches[0].info.pid, 1001);
  assert.equal(second.attaches[0].info.logFile, saved[0].logFile);
  assert.equal(second.runs.length, 0, 'the queued job waits for the running one');
  second.attaches[0].cb.onLine('[pose] 80/100 frames  6.0 fps'); // replay of the log
  const v = second.queue.get(a.id);
  assert.equal(v?.state, 'running');
  assert.equal(v?.progress.poseDone, 80);
  second.attaches[0].cb.onExit({ code: null, unknown: true });
  await flush();
  assert.equal(second.queue.get(a.id)?.state, 'done');
  assert.equal(second.runs.length, 1);
  assert.equal(second.runs[0].input.clipId, 'b');
});

test('restart: a running job whose process is gone is done when the result is there, interrupted when it is not', async () => {
  const first = makeQueue();
  const a = first.queue.enqueue(input('a'));
  const saved = first.saves.at(-1) as PersistedJob[];

  const ok = restarted(saved);
  ok.attaches[0].cb.onExit({ code: null, unknown: true });
  await flush();
  assert.equal(ok.queue.get(a.id)?.state, 'done');

  let seenSince = 0;
  const bad = restarted(saved, async (_i, since) => {
    seenSince = since;
    throw new Error('no analysis.json');
  });
  bad.attaches[0].cb.onExit({ code: null, unknown: true });
  await flush();
  const v = bad.queue.get(a.id);
  assert.equal(v?.state, 'interrupted');
  assert.equal(v?.error, INTERRUPTED_MESSAGE);
  assert.equal(seenSince, saved[0].startedAt, 'the result must be newer than the job start');
});

test('restart: finished and queued jobs come back as they were; a queued job starts when nothing is running', () => {
  const first = makeQueue();
  const a = first.queue.enqueue(input('a'));
  first.queue.enqueue(input('b'));
  first.queue.cancel(a.id); // b starts
  first.runs[1].cb.onExit({ code: 2 }); // b fails
  first.queue.enqueue(input('c')); // c starts
  first.queue.enqueue(input('d')); // d queued
  const saved = first.saves.at(-1) as PersistedJob[];
  assert.deepEqual(saved.map((j) => j.state), ['cancelled', 'failed', 'running', 'queued']);
  // the server died while c was running and c's process is gone too
  const second = restarted(saved.map((j) => (j.input.clipId === 'c' ? { ...j, state: 'queued' as const, pid: null, logFile: null } : j)));
  assert.deepEqual(second.queue.list().map((j) => [j.clipId, j.state]), [['c', 'running'], ['d', 'queued'], ['b', 'failed'], ['a', 'cancelled']]);
  assert.equal(second.runs[0].input.clipId, 'c');
});

test('restart: cancel reaches the re-attached process', async () => {
  const first = makeQueue();
  const a = first.queue.enqueue(input('a'));
  const second = restarted(first.saves.at(-1) as PersistedJob[]);
  assert.equal(second.queue.cancel(a.id), true);
  assert.equal(second.attaches[0].killed, true);
  second.attaches[0].cb.onExit({ code: null, unknown: true });
  await flush();
  assert.equal(second.queue.get(a.id)?.state, 'cancelled');
});

test('restart: a failing attach interrupts the job instead of blocking the queue', () => {
  const queue = new AnalysisQueue({
    runner: {
      run: () => ({ pid: 1, logFile: null, kill() {} }),
      attach() {
        throw new Error('nope');
      },
    },
    verify: async () => undefined,
    command: () => '',
    typicalPoseFps: () => 5,
  });
  const base = makeQueue();
  base.queue.enqueue(input('a'));
  base.queue.enqueue(input('b'));
  queue.restore(base.saves.at(-1) as PersistedJob[]);
  assert.deepEqual(queue.list().map((j) => [j.clipId, j.state]), [['b', 'running'], ['a', 'interrupted']]);
});

test('reapply jobs: no estimate, own command, same one-at-a-time rule', () => {
  const { queue, runs } = makeQueue();
  const v = queue.enqueue({ ...input('a'), kind: 'reapply', videoPath: '', durationSec: null });
  assert.equal(v.kind, 'reapply');
  assert.equal(v.estimate, null);
  assert.equal(runs[0].input.kind, 'reapply');
  assert.throws(() => queue.enqueue(input('a')), DuplicateJobError);
});
