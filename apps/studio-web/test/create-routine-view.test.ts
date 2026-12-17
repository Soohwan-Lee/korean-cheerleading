import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GenRoutineV1 } from '../../../packages/shared-domain/src/gen-routine.ts';
import {
  armsKo,
  contiguousBarSpan,
  countAtTime,
  flatCounts,
  formationAt,
  fractionalCountAtTime,
  fullBars,
  legsKo,
  nextPollDelayMs,
  positionsAt,
  timeOfCount,
  travelStepKo,
} from '../src/lib/create/routine-view.ts';

const c = (over = {}) => ({ pair: ['T side', 'T side'] as [string, string], move: 'snap' as const, leg: 'stand', ...over });

const routine: GenRoutineV1 = {
  schema: 'kc-gen-routine-v1',
  audio: 'beats.json',
  bars: [2, 3],
  members: 2,
  seed: 1,
  reference: { window: 'w', member: 1 },
  notation: [Array.from({ length: 8 }, () => c()), Array.from({ length: 8 }, () => c())],
  formation: {
    n_members: 2,
    mirrored_pairs: [[0, 1]],
    center_member: null,
    start_formation: 'single_line',
    start_coords: [[-1, 0], [1, 0]],
    events: [
      {
        bar: 3, bar_idx: 1, count_in_bar: 1, count_start: 8, count_end: 12, n_counts: 4, kind: 'formation_change',
        from_formation: 'single_line', to_formation: 'two_rows', from_x_shift: 0, to_x_shift: 0,
        from_coords: [[-1, 0], [1, 0]], to_coords: [[-1, 1], [1, -1]], member_deltas: [[0, 1], [0, -1]], med_dist_m: 1, max_dist_m: 1,
      },
    ],
    travel_counts: [8, 9, 10, 11],
  },
};

test('arms read as one shape when both agree', () => {
  assert.equal(armsKo(['T side', 'T side']).text, '양팔 T');
  assert.equal(armsKo(['high diagonal out', 'hand on hip']).text, '왼 위 대각 · 오른 손허리');
});

test('legs: standing says nothing, travel says it steps, kicks name the foot', () => {
  assert.equal(legsKo(c()), '');
  assert.equal(legsKo(c({ travel: true })), '스텝 이동');
  assert.equal(legsKo(c({ leg: 'heel kick', leg_side: 'L' })), '왼발 차기');
  assert.equal(legsKo(c({ leg: 'stand', jump: true })), '점프');
});

test('positions move through a travel event and stay after it', () => {
  assert.deepEqual(positionsAt(routine, 0)?.coords, [[-1, 0], [1, 0]]);
  const mid = positionsAt(routine, 10);
  assert.equal(mid?.travelling, true);
  assert.deepEqual(mid?.coords, [[-1, 0.5], [1, -0.5]]);
  assert.deepEqual(positionsAt(routine, 14)?.coords, [[-1, 1], [1, -1]]);
  assert.equal(formationAt(routine, 3), 'single_line');
  assert.equal(formationAt(routine, 9), 'two_rows');
});

test('counts are flat with song bar numbers, and time maps onto them', () => {
  const f = flatCounts(routine);
  assert.equal(f.length, 16);
  assert.deepEqual([f[8].bar, f[8].count], [3, 1]);
  assert.equal(countAtTime(0, 8, 16), 0);
  assert.equal(countAtTime(7.99, 8, 16), 15);
  assert.equal(countAtTime(4, 8, 16), 8);
});

test('only full 8-counts followed by another bar can be generated', () => {
  const counts = [{ t: 0, bar: 0, count: 8 }];
  for (let b = 1; b <= 3; b++) for (let k = 1; k <= 8; k++) counts.push({ t: (b - 1) * 4 + k * 0.5, bar: b, count: k });
  counts.push({ t: 99, bar: 4, count: 1 });
  assert.deepEqual(fullBars(counts).map((b) => b.bar), [1, 2, 3]);
});

test('Finding 6: countAtTime, fractionalCountAtTime, and timeOfCount use real count_times (0.3s lead-in + tempo shift) and fall back evenly', () => {
  // 4 counts with 0.3s lead-in and uneven intervals: 0.3, 0.8 (+0.5), 1.3 (+0.5), 1.7 (+0.4), end 2.1
  const times = [0.3, 0.8, 1.3, 1.7];
  assert.equal(countAtTime(0.0, 2.1, 4, times), 0);
  assert.equal(countAtTime(0.29, 2.1, 4, times), 0);
  assert.equal(countAtTime(0.3, 2.1, 4, times), 0);
  assert.equal(countAtTime(0.79, 2.1, 4, times), 0);
  assert.equal(countAtTime(0.8, 2.1, 4, times), 1);
  assert.equal(countAtTime(1.5, 2.1, 4, times), 2);
  assert.equal(countAtTime(1.7, 2.1, 4, times), 3);
  assert.equal(countAtTime(2.05, 2.1, 4, times), 3);

  assert.equal(timeOfCount(0, 2.1, 4, times), 0.3);
  assert.equal(timeOfCount(3, 2.1, 4, times), 1.7);
  // Fallback when count_times is absent
  assert.equal(timeOfCount(2, 8, 4), 4);
  assert.equal(countAtTime(4, 8, 4), 2);

  // Fractional interpolation uses real interval durations
  assert.equal(fractionalCountAtTime(0.1, 2.1, 4, times, 2.1), 0);
  assert.ok(Math.abs(fractionalCountAtTime(1.05, 2.1, 4, times, 2.1) - 1.5) < 1e-6);
  assert.ok(Math.abs(fractionalCountAtTime(1.9, 2.1, 4, times, 2.1) - 3.5) < 1e-6);
});

test('Finding 7: contiguousBarSpan stops at bar gaps instead of jumping across missing bars', () => {
  const bars = [
    { bar: 2, t: 1 },
    { bar: 4, t: 5 },
    { bar: 5, t: 9 },
  ];
  const fromGap = contiguousBarSpan(bars, 2, 2);
  assert.deepEqual(fromGap, { bars: [{ bar: 2, t: 1 }], first: 2, last: 2, n: 1, stoppedAtGap: true });

  const contiguous = contiguousBarSpan(bars, 4, 2);
  assert.deepEqual(contiguous, {
    bars: [
      { bar: 4, t: 5 },
      { bar: 5, t: 9 },
    ],
    first: 4,
    last: 5,
    n: 2,
    stoppedAtGap: false,
  });

  const clippedAtEnd = contiguousBarSpan(bars, 4, 4);
  assert.equal(clippedAtEnd?.n, 2);
  assert.equal(clippedAtEnd?.stoppedAtGap, false);
});

test('Finding 10: nextPollDelayMs backs off after consecutive failures and caps at 15s', () => {
  assert.equal(nextPollDelayMs(0), 1500);
  assert.equal(nextPollDelayMs(1), 3000);
  assert.equal(nextPollDelayMs(2), 6000);
  assert.equal(nextPollDelayMs(3), 12000);
  assert.equal(nextPollDelayMs(4), 15000);
  assert.equal(nextPollDelayMs(10), 15000);
});

test('travel steps read in club words', () => {
  assert.equal(travelStepKo('step L (side)'), '왼발 옆으로 딛기');
  assert.equal(travelStepKo('close R (side)'), '오른발 모으기');
  assert.equal(travelStepKo('step out (front/back)'), '앞뒤로 딛기');
  assert.equal(travelStepKo('close (front/back)'), '모으기');
  assert.equal(travelStepKo(undefined), '스텝 이동');
  assert.equal(legsKo(c({ travel: true, travel_step: 'step R (side)' })), '오른발 옆으로 딛기');
});
