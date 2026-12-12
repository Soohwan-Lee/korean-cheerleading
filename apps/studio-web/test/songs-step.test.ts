import assert from 'node:assert/strict';
import test from 'node:test';
import type { AnalysisAudio } from '@kc/shared-domain';
import { countIndexAt, withCountOffset, barLabel } from '../src/lib/create/grid.ts';
import { JobRegistry } from '../src/lib/server/jobs-core.ts';

function grid(nBeats = 40, bpm = 150, first = 2): AnalysisAudio {
  const period = 60 / bpm;
  const beats = Array.from({ length: nBeats }, (_, i) => Math.round((first + i * period) * 1000) / 1000);
  return { bpm, beats, downbeats: beats.filter((_, i) => i % 4 === 0), countOffset: 0, counts: [] };
}

test('withCountOffset matches the analyzer rule (pickup bar 0, bar 1 starts at the phase beat)', () => {
  const a = withCountOffset(grid(), 3);
  assert.equal(a.countOffset, 3);
  // beats 0..2 are the last three counts of a pickup bar 0
  assert.deepEqual(a.counts.slice(0, 4).map((c) => [c.bar, c.count]), [[0, 6], [0, 7], [0, 8], [1, 1]]);
  assert.deepEqual(a.counts[3 + 8].bar, 2);
  const b = withCountOffset(grid(), 0);
  assert.deepEqual(b.counts.slice(0, 2).map((c) => [c.bar, c.count]), [[0, 1], [0, 2]]);
  assert.equal(b.counts[8].bar, 1);
  assert.equal(b.counts.length, b.beats.length);
  assert.throws(() => withCountOffset(grid(), 8));
  assert.throws(() => withCountOffset(grid(), -1));
  assert.throws(() => withCountOffset(grid(), 1.5));
  // beats themselves are untouched
  assert.deepEqual(a.beats, grid().beats);
});

test('barLabel names the pickup and counts bars from 1', () => {
  assert.equal(barLabel({ countOffset: 0 }, 0), '1번째 8카운트');
  assert.equal(barLabel({ countOffset: 2 }, 0), '도입 박');
  assert.equal(barLabel({ countOffset: 2 }, 1), '1번째 8카운트');
});

test('countIndexAt finds the active count by binary search', () => {
  const a = withCountOffset(grid(), 0);
  assert.equal(countIndexAt(a.counts, 1.0), -1);
  assert.equal(countIndexAt(a.counts, a.counts[0].t), 0);
  assert.equal(countIndexAt(a.counts, a.counts[5].t - 1e-6), 4);
  assert.equal(countIndexAt(a.counts, a.counts[5].t + 0.001), 5);
  assert.equal(countIndexAt(a.counts, 1e6), a.counts.length - 1);
});

const node = process.execPath;
const wait = async (reg: JobRegistry, key: string, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = reg.get(key);
    if (s && s.state !== 'running') return s;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('job did not finish');
};

test('JobRegistry: success runs onSuccess and keeps output tail; same key is not started twice while running', async () => {
  const reg = new JobRegistry();
  let ran = 0;
  const spec = { cmd: node, args: ['-e', "console.log('a');console.error('b');setTimeout(()=>{},150)"], timeoutMs: 5000, onSuccess: async () => { ran++; } };
  const first = reg.start('k', spec);
  assert.equal(first.state, 'running');
  const startedAt = first.startedAt;
  const again = reg.start('k', spec);
  assert.equal(again.startedAt, startedAt);
  const done = await wait(reg, 'k');
  assert.equal(done.state, 'done');
  assert.equal(ran, 1);
  assert.ok(done.tail.includes('a') && done.tail.includes('b'));
  assert.ok(done.finishedAt! >= startedAt);
});

test('JobRegistry: non-zero exit, failing onSuccess, missing executable and timeout all end as failed', async () => {
  const reg = new JobRegistry();
  reg.start('exit', { cmd: node, args: ['-e', "console.error('boom');process.exit(3)"], timeoutMs: 5000 });
  const exit = await wait(reg, 'exit');
  assert.equal(exit.state, 'failed');
  assert.match(exit.error ?? '', /3/);
  assert.ok(exit.tail.includes('boom'));

  reg.start('ok-but-invalid', { cmd: node, args: ['-e', '0'], timeoutMs: 5000, onSuccess: async () => { throw new Error('invalid output'); } });
  assert.equal((await wait(reg, 'ok-but-invalid')).error, 'invalid output');

  reg.start('enoent', { cmd: 'definitely-not-a-real-binary-kc', args: [], timeoutMs: 5000 });
  const missing = await wait(reg, 'enoent');
  assert.equal(missing.state, 'failed');
  assert.match(missing.error ?? '', /찾지 못했어요/);

  reg.start('slow', { cmd: node, args: ['-e', 'setTimeout(()=>{},10000)'], timeoutMs: 150 });
  const slow = await wait(reg, 'slow');
  assert.equal(slow.state, 'failed');
  assert.match(slow.error ?? '', /오래/);

  // a finished job can be started again
  const redo = reg.start('exit', { cmd: node, args: ['-e', '0'], timeoutMs: 5000 });
  assert.equal(redo.state, 'running');
  assert.equal((await wait(reg, 'exit')).state, 'done');
});
