import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { GenRoutineV1 } from '../../../packages/shared-domain/src/gen-routine.ts';
import { armsKo, countAtTime, flatCounts, formationAt, fullBars, legsKo, positionsAt } from '../src/lib/create/routine-view.ts';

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
