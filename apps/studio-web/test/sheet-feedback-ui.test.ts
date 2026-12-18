import assert from 'node:assert/strict';
import test from 'node:test';
import type { KcSheetV1, SheetCount } from '@kc/shared-domain';
import { clock, localCountLength, practiceSpan, stillMetaUrl, stillUrl } from '../src/components/sheet/feedback-ui.ts';

/** A sheet with only count times: `times[i]` is count i (bars of 8). */
function sheetAt(times: number[]): KcSheetV1 {
  const counts: SheetCount[] = times.map((t, i) => ({ t, bar: 1 + Math.floor(i / 8), count: 1 + (i % 8), cells: {} }));
  return { schema: 'kc-sheet-v1', window: 'w', fps: 30, refMember: null, video: { width: 1280, height: 720 }, members: [], counts, parts: {}, summary: {} } as unknown as KcSheetV1;
}

test('practiceSpan starts two counts early even at the first count of the sheet', () => {
  const s = sheetAt(Array.from({ length: 16 }, (_, i) => 10 + i * 0.5));
  const [a, b] = practiceSpan(s, 0, 0);
  assert.equal(a, 9); // 10 - 2 * 0.5, not 10
  assert.equal(b, 10.75); // one and a half counts after
});

test('practiceSpan uses the local tempo, not the song median', () => {
  // 12 fast counts (0.4 s) then 12 slow counts (0.8 s)
  const times: number[] = [];
  for (let i = 0; i < 12; i++) times.push(i * 0.4);
  for (let i = 0; i < 12; i++) times.push(12 * 0.4 + i * 0.8);
  const s = sheetAt(times);
  assert.ok(Math.abs(localCountLength(s, 20) - 0.8) < 1e-9);
  const [a] = practiceSpan(s, 20, 20);
  assert.ok(Math.abs(a - (times[20] - 1.6)) < 1e-9);
});

test('practiceSpan never starts before 0 and handles an empty sheet', () => {
  assert.deepEqual(practiceSpan(sheetAt([]), 0, 0), [0, 0]);
  const [a] = practiceSpan(sheetAt([0.3, 0.8, 1.3]), 0, 0);
  assert.equal(a, 0);
});

test('clock writes m:ss', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(73.6), '1:14');
  assert.equal(clock(-2), '0:00');
});

test('stillUrl and stillMetaUrl pass crop and side query parameters consistently', () => {
  assert.equal(stillUrl('clip-01', 12.5, '2'), '/api/library/clip-01/still?t=12.500&m=2&h=480');
  assert.equal(stillMetaUrl('clip-01', 12.5, '2'), '/api/library/clip-01/still-meta?t=12.500&m=2&h=480');
  assert.equal(
    stillUrl('clip-01', 12.5, '2', 480, 'upper', 'R'),
    '/api/library/clip-01/still?t=12.500&m=2&h=480&crop=upper&side=R',
  );
  assert.equal(
    stillMetaUrl('clip-01', 12.5, '2', 480, 'upper', 'R'),
    '/api/library/clip-01/still-meta?t=12.500&m=2&h=480&crop=upper&side=R',
  );
  assert.equal(
    stillUrl('clip-01', 12.5, '2', 360, 'upper'),
    '/api/library/clip-01/still?t=12.500&m=2&h=360&crop=upper',
  );
});
