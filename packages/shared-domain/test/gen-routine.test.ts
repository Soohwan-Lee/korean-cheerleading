import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GEN_ROUTINE_SCHEMA,
  GenRoutineParseError,
  parseGenRoutineV1,
  type GenRoutineCount,
} from '../src/index.ts';

function makeCount(overrides: Partial<GenRoutineCount> = {}): GenRoutineCount {
  return {
    pair: ['high diagonal out', 'hand on hip'],
    move: 'snap',
    template: 'learned',
    leg: 'stand',
    leg_side: null,
    jump: false,
    travel: false,
    formation: 'v_shape',
    ...overrides,
  };
}

function rawGenerate4Routine(): Record<string, unknown> {
  const bar0 = [
    makeCount({ jump: true }),
    makeCount({ pair: ['over face', 'T side'], leg: 'heel kick', leg_side: 'L' }),
    makeCount({ pair: ['T side', 'T side'], leg: 'lunge', leg_side: 'R' }),
    makeCount({ pair: ['T side', 'T side'], move: 'hold', leg: 'stand' }),
    makeCount({ pair: ['hand on hip', 'hand on hip'], leg: 'stand', travel: true, formation: 'v_shape -> two_rows' }),
    makeCount({ pair: ['hand on hip', 'hand on hip'], move: 'hold', leg: 'stand', travel: true, formation: 'v_shape -> two_rows' }),
    makeCount({ pair: ['low diagonal out', 'low diagonal out'], leg: 'squat', leg_side: 'both', travel: true, formation: 'v_shape -> two_rows' }),
    makeCount({ pair: ['low diagonal out', 'low diagonal out'], move: 'hold', leg: 'stand', travel: true, formation: 'v_shape -> two_rows' }),
  ];
  const bar1 = Array.from({ length: 8 }, (_, i) =>
    makeCount({
      pair: ['T side', 'T side'],
      move: i === 0 ? 'snap' : 'hold',
      formation: 'two_rows',
    }),
  );

  return {
    audio: 'beats.json',
    bars: [3, 4],
    members: 4,
    seed: 7,
    reference: {
      window: 'clip-54_002-094',
      member: 2,
      leg_library_clips: 420,
      travel_library_clips: 38,
      travel_slip: {
        n_member_travels: 4,
        median_mps: 0.0,
        p90_mps: 0.62,
        max_mps: 1.85,
      },
    },
    notation: [bar0, bar1],
    formation: {
      n_members: 4,
      mirrored_pairs: [[1, 4], [2, 3]],
      center_member: null,
      start_formation: 'v_shape',
      start_coords: [[-1.8, -0.4], [-0.6, 0.4], [0.6, 0.4], [1.8, -0.4]],
      events: [
        {
          bar: 3,
          bar_idx: 0,
          count_in_bar: 5,
          count_start: 4,
          count_end: 8,
          n_counts: 4,
          kind: 'formation_change',
          from_formation: 'v_shape',
          to_formation: 'two_rows',
          from_x_shift: 0,
          to_x_shift: 0,
          from_coords: [[-1.8, -0.4], [-0.6, 0.4], [0.6, 0.4], [1.8, -0.4]],
          to_coords: [[-1.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [1.5, -0.5]],
          member_deltas: [[0.3, -0.1], [0.1, 0.1], [-0.1, 0.1], [-0.3, -0.1]],
          med_dist_m: 0.22,
          max_dist_m: 0.32,
        },
      ],
      travel_counts: [4, 5, 6, 7],
      omitted_travel_types: ['turn', 'run on the toes'],
    },
  };
}

test('parses raw generate4 routine.json (without schema) and round-trips as kc-gen-routine-v1', () => {
  const raw = rawGenerate4Routine();
  const parsed = parseGenRoutineV1(raw);
  assert.equal(parsed.schema, GEN_ROUTINE_SCHEMA);
  assert.deepEqual(parsed.bars, [3, 4]);
  assert.equal(parsed.members, 4);
  assert.equal(parsed.seed, 7);
  assert.equal(parsed.notation.length, 2);
  assert.equal(parsed.notation[0].length, 8);
  assert.deepEqual(parsed.notation[0][0].pair, ['high diagonal out', 'hand on hip']);
  assert.equal(parsed.notation[0][4].travel, true);
  assert.equal(parsed.formation?.events.length, 1);
  assert.equal(parsed.formation?.per_count_coords, undefined);

  const again = parseGenRoutineV1(JSON.parse(JSON.stringify(parsed)));
  assert.deepEqual(again, parsed);
});

test('accepts zero-travel formation summary and optional per-count member positions', () => {
  const raw = rawGenerate4Routine();
  (raw.reference as Record<string, unknown>).travel_slip = { events: 0, median_mps: 0, p90_mps: 0 };
  const formation = raw.formation as Record<string, unknown>;
  formation.events = [];
  formation.travel_counts = [];
  formation.per_count_coords = [
    [[-1.8, -0.4], [-0.6, 0.4], [0.6, 0.4], [1.8, -0.4]],
  ];
  const notation = raw.notation as Record<string, unknown>[][];
  notation[0][0].member_positions = [[-1.8, -0.4], [-0.6, 0.4], [0.6, 0.4], [1.8, -0.4]];

  const parsed = parseGenRoutineV1(raw);
  assert.equal(parsed.reference.travel_slip?.events, 0);
  assert.equal(parsed.formation?.per_count_coords?.length, 1);
  assert.equal(parsed.notation[0][0].member_positions?.length, 4);
});

test('rejects malformed routine.json payloads with readable JSON paths', () => {
  const clone = (): Record<string, unknown> => JSON.parse(JSON.stringify(rawGenerate4Routine())) as Record<string, unknown>;
  const cases: [() => unknown, RegExp][] = [
    [() => null, /\(root\)/],
    [() => ({ ...clone(), schema: 'kc-gen-routine-v9' }), /^schema:/],
    [() => ({ ...clone(), audio: '' }), /^audio:/],
    [() => ({ ...clone(), bars: [] }), /^bars:/],
    [() => ({ ...clone(), bars: [-1, 0] }), /^bars\[0\]:/],
    [() => ({ ...clone(), members: 0 }), /^members:/],
    [() => ({ ...clone(), seed: 1.5 }), /^seed:/],
    [() => {
      const r = clone();
      (r.notation as unknown[]).pop();
      return r;
    }, /^notation:/],
    [() => {
      const r = clone();
      ((r.notation as unknown[][])[0]).pop();
      return r;
    }, /^notation\[0\]:/],
    [() => {
      const r = clone();
      ((r.notation as Record<string, unknown>[][])[0][0]).pair = ['only-one'];
      return r;
    }, /^notation\[0\]\[0\]\.pair:/],
    [() => {
      const r = clone();
      ((r.notation as Record<string, unknown>[][])[0][0]).move = 'wave';
      return r;
    }, /^notation\[0\]\[0\]\.move:/],
    [() => {
      const r = clone();
      ((r.notation as Record<string, unknown>[][])[0][0]).leg_side = 'middle';
      return r;
    }, /^notation\[0\]\[0\]\.leg_side:/],
    [() => {
      const r = clone();
      (r.formation as Record<string, unknown>).n_members = 6;
      return r;
    }, /^formation\.n_members:/],
    [() => {
      const r = clone();
      ((r.formation as Record<string, unknown>).start_coords as unknown[]).pop();
      return r;
    }, /^formation\.start_coords:/],
    [() => {
      const r = clone();
      const ev = ((r.formation as Record<string, unknown>).events as Record<string, unknown>[])[0];
      ev.count_in_bar = 9;
      return r;
    }, /^formation\.events\[0\]\.count_in_bar:/],
    [() => {
      const r = clone();
      const ev = ((r.formation as Record<string, unknown>).events as Record<string, unknown>[])[0];
      ev.count_end = 2;
      return r;
    }, /^formation\.events\[0\]\.count_end:/],
    [() => {
      const r = clone();
      const coords = (r.formation as Record<string, unknown>).start_coords as number[][];
      coords[0][1] = Number.NaN;
      return r;
    }, /^formation\.start_coords\[0\]\[1\]:/],
  ];

  for (const [make, re] of cases) {
    assert.throws(
      () => parseGenRoutineV1(make()),
      (e: unknown) => e instanceof GenRoutineParseError && re.test(e.message),
      `expected GenRoutineParseError matching ${re}`,
    );
  }
});
