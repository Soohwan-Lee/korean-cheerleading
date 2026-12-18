import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SHEET_SCHEMA,
  SheetParseError,
  gradedMembers,
  isRoleExemptMember,
  parseKcSheetV1,
  type KcSheetV1,
} from '../src/index.ts';

function validSheet(): KcSheetV1 {
  return {
    schema: SHEET_SCHEMA,
    window: 'clip-54_002-094_f30',
    fps: 30,
    refMember: '2',
    video: { width: 1920, height: 1080 },
    members: ['1', '2', '3', '4'],
    counts: [
      {
        t: 2.7,
        bar: 1,
        count: 7,
        cells: {
          '1': {
            L: 'T side',
            R: 'hand on hip',
            refL: 'T side',
            refR: 'hand on hip',
            relL: 'match',
            relR: 'match',
            box: [0.12, 0.55, 0.24, 0.91],
          },
          '2': {
            L: 'high diagonal out',
            R: 'moving',
            refL: 'T side',
            refR: 'hand on hip',
            relL: 'near',
            relR: null,
            box: [0.41, 0.52, 0.53, 0.9],
          },
          '3': {
            L: 'down',
            R: null,
            refL: 'T side',
            refR: null,
            relL: 'off',
            relR: null,
            box: null,
          },
          '4': {
            L: 'T side',
            R: 'hand on hip',
            refL: 'T side',
            refR: 'hand on hip',
            relL: 'match',
            relR: 'match',
            box: [0.71, 0.54, 0.85, 0.89],
          },
        },
      },
      {
        t: 3.067,
        bar: 1,
        count: 8,
        cells: {
          '1': { L: 'fist at chest', R: 'fist at chest', refL: 'fist at chest', refR: 'fist at chest', relL: 'match', relR: 'match', box: [0.1, 0.5, 0.25, 0.9] },
          '2': { L: 'fist at chest', R: 'fist at chest', refL: 'fist at chest', refR: 'fist at chest', relL: 'match', relR: 'match', box: [0.4, 0.5, 0.55, 0.9] },
          '3': { L: 'fist at chest', R: 'fist at chest', refL: 'fist at chest', refR: 'fist at chest', relL: 'match', relR: 'match', box: [0.55, 0.5, 0.68, 0.9] },
          '4': { L: 'fist at chest', R: 'fist at chest', refL: 'fist at chest', refR: 'fist at chest', relL: 'match', relR: 'match', box: [0.7, 0.5, 0.85, 0.9] },
        },
      },
    ],
    parts: {
      '20': {
        parts: [['1', '3'], ['2', '4']],
        relations: [{ kind: 'canon', counts_later: -4, share: 0.93 }],
      },
      '21': {
        parts: [['1', '4'], ['2', '3']],
        relations: [{ kind: 'different', share: 0.15 }],
      },
      '22': {
        parts: [['1', '2'], ['3', '4']],
        relations: [{ kind: 'mirror', share: 0.88 }],
      },
    },
    summary: {
      '1': { judged: 4, match: 1, matchOrNear: 1 },
      '2': { judged: 3, match: 0.667, matchOrNear: 1 },
      '3': { judged: 3, match: 0.667, matchOrNear: 0.667 },
      '4': { judged: 4, match: 1, matchOrNear: 1 },
    },
  };
}

test('parses a valid kc-sheet-v1 document and round-trips through JSON', () => {
  const input = validSheet();
  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(parsed, input);
});

test('accepts null refMember and empty parts', () => {
  const input = { ...validSheet(), refMember: null, parts: {} };
  const parsed = parseKcSheetV1(input);
  assert.equal(parsed.refMember, null);
  assert.deepEqual(parsed.parts, {});
});

test('accepts optional inferL and inferR flags on cells and preserves them', () => {
  const input = validSheet();
  input.counts[0].cells['1'].inferL = true;
  input.counts[0].cells['2'].inferR = true;
  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(parsed, input);
  assert.equal(parsed.counts[0].cells['1'].inferL, true);
  assert.equal(parsed.counts[0].cells['1'].inferR, undefined);
  assert.equal(parsed.counts[0].cells['2'].inferR, true);
});

test('accepts optional formation data per bar and round-trips through JSON', () => {
  const input = validSheet();
  input.formation = {
    '1': {
      verdict: 'symmetric',
      moving: false,
      rows: [['1', '4'], ['2', '3']],
      centreX: 0.05,
      positions: {
        '1': [-1.8, -1.2],
        '2': [-0.7, 0.2],
        '3': [0.8, 0.15],
        '4': [1.9, -1.25],
      },
    },
    '2': {
      verdict: 'broken',
      moving: false,
      rows: [['1', '2', '3', '4']],
      centreX: -0.04,
      positions: {
        '1': [-2.5, -0.4],
        '2': [-0.9, -0.5],
        '3': [0.8, -0.5],
        '4': [1.9, -0.35],
      },
      worstOffender: {
        member: '4',
        partner: '1',
        axis: 'x',
        direction: 'left',
        metres: 0.52,
        ambiguous: false,
      },
    },
    '3': {
      verdict: 'asymmetric',
      moving: true,
      rows: [['1', '2'], ['3', '4']],
      centreX: 0.4,
      positions: {
        '1': [-2.1, -0.9],
        '2': [-0.5, -0.9],
        '3': [0.3, 1.4],
        '4': [1.8, 1.5],
      },
    },
    '4': {
      verdict: 'unknown',
      moving: false,
      rows: [['1', '2', '4']],
      centreX: 0.02,
      positions: {
        '1': [-1.9, -0.8],
        '2': [-0.4, -0.8],
        '4': [1.8, -0.85],
      },
    },
  };
  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(parsed, input);
  assert.equal(parsed.formation?.['2'].worstOffender?.direction, 'left');
  assert.equal(parsed.formation?.['1'].worstOffender, undefined);
  assert.equal(parsed.formation?.['4'].verdict, 'unknown');
  assert.equal(parsed.formation?.['4'].worstOffender, undefined);
});

test('keeps old sheets without formation parsing cleanly', () => {
  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(validSheet())));
  assert.equal(parsed.formation, undefined);
});

test('accepts optional waves list, empty waves, and keeps old sheets without waves compatible', () => {
  const oldParsed = parseKcSheetV1(JSON.parse(JSON.stringify(validSheet())));
  assert.equal(oldParsed.waves, undefined);

  const emptyWaves = { ...validSheet(), waves: [] };
  const parsedEmpty = parseKcSheetV1(JSON.parse(JSON.stringify(emptyWaves)));
  assert.deepEqual(parsedEmpty.waves, []);

  const input = validSheet();
  // Add bar 2 in counts so both bar 1 and bar 2 exist as non-edge bars
  input.counts.push({
    ...JSON.parse(JSON.stringify(input.counts[1])),
    t: 3.5,
    bar: 2,
    count: 1,
  });
  input.waves = [
    {
      bar: 1,
      direction: 'left_to_right',
      stepBeats: 1.23,
      order: ['1', '2', '3', '4'],
      offBeats: { '1': -0.44, '2': 0.09, '3': 0.09, '4': -0.09 },
    },
    {
      bar: 2,
      direction: 'right_to_left',
      stepBeats: -0.83,
      order: ['4', '3', '2', '1'],
      offBeats: { '4': 0, '3': -0.1, '2': 0.2, '1': -0.25 },
    },
  ];
  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(parsed, input);
});

test('accepts optional leg, refLeg, and legGrade fields and preserves old sheets without them', () => {
  const oldParsed = parseKcSheetV1(JSON.parse(JSON.stringify(validSheet())));
  assert.equal(oldParsed.counts[0].cells['1'].leg, undefined);
  assert.equal(oldParsed.counts[0].cells['1'].refLeg, undefined);
  assert.equal(oldParsed.counts[0].cells['1'].legGrade, undefined);

  const input = validSheet();
  input.counts[0].cells['1'].leg = 'kneel';
  input.counts[0].cells['1'].refLeg = 'kneel';
  input.counts[0].cells['1'].legGrade = 'match';
  input.counts[0].cells['2'].leg = 'stand';
  input.counts[0].cells['2'].refLeg = 'kneel';
  input.counts[0].cells['2'].legGrade = 'off';
  input.counts[0].cells['3'].leg = 'unknown';
  input.counts[0].cells['3'].refLeg = null;
  input.counts[0].cells['3'].legGrade = 'none';
  input.counts[1].cells['1'].leg = 'heel kick R';
  input.counts[1].cells['1'].refLeg = 'heel kick L';
  input.counts[1].cells['1'].legGrade = 'off';
  input.counts[1].cells['2'].leg = 'kneel';
  input.counts[1].cells['2'].refLeg = 'stand';
  input.counts[1].cells['2'].legGrade = 'level';

  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(parsed, input);
});

test('accepts optional summary.unsure count and keeps old sheets without it compatible', () => {
  const oldParsed = parseKcSheetV1(JSON.parse(JSON.stringify(validSheet())));
  assert.equal(oldParsed.summary['1'].unsure, undefined);

  const input = validSheet();
  input.summary['1'].unsure = 0;
  input.summary['3'].unsure = 4;
  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(parsed, input);
  assert.equal(parsed.summary['1'].unsure, 0);
  assert.equal(parsed.summary['3'].unsure, 4);
});

test('accepts optional canonVersion and omits 0-judged summary entries (M4/M5)', () => {
  const input = validSheet();
  input.canonVersion = 3;
  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(input)));
  assert.equal(parsed.canonVersion, 3);

  const zeroJudged = JSON.parse(JSON.stringify(validSheet())) as Record<string, unknown>;
  (zeroJudged.summary as Record<string, unknown>)['3'] = { judged: 0, match: 0, matchOrNear: 0, unsure: 5 };
  const parsedZero = parseKcSheetV1(zeroJudged);
  assert.equal('3' in parsedZero.summary, false);
  assert.throws(() => parseKcSheetV1({ ...validSheet(), canonVersion: 0 }), { message: /^canonVersion:/ });
});

test('drops stray relL/relR and legGrade on entrance/exit phase counts and preserves trim metadata', () => {
  const input = validSheet();
  input.counts[0].phase = 'entrance';
  input.counts[0].cells['1'].relL = 'off';
  input.counts[0].cells['1'].relR = 'near';
  input.counts[0].cells['1'].leg = 'stand';
  input.counts[0].cells['1'].refLeg = 'kneel';
  input.counts[0].cells['1'].legGrade = 'off';
  input.trim = { startSec: 1.5, endSec: 0 };
  const parsed = parseKcSheetV1(JSON.parse(JSON.stringify(input)));
  assert.equal(parsed.counts[0].phase, 'entrance');
  assert.equal(parsed.counts[0].cells['1'].relL, null);
  assert.equal(parsed.counts[0].cells['1'].relR, null);
  assert.equal(parsed.counts[0].cells['1'].refLeg, null);
  assert.equal(parsed.counts[0].cells['1'].legGrade, 'none');
  assert.equal(parsed.counts[0].cells['3'].relL, null);
  assert.equal(parsed.counts[1].cells['1'].relL, 'match');
  assert.deepEqual(parsed.trim, { startSec: 1.5, endSec: 0 });
});

test('parses roleExempt entries in members[] while keeping old string-only sheets compatible', () => {
  const oldParsed = parseKcSheetV1(JSON.parse(JSON.stringify(validSheet())));
  assert.equal(oldParsed.roleExempt, undefined);
  assert.deepEqual(gradedMembers(oldParsed), ['1', '2', '3', '4']);
  assert.equal(isRoleExemptMember(oldParsed, '3'), false);

  const raw = JSON.parse(JSON.stringify(validSheet())) as Record<string, unknown>;
  raw.members = ['1', { id: '2', roleExempt: false }, { id: '3', roleExempt: true }, { id: '4' }];
  // Stray grades/summary on member 3 must be cleared while decoded arm/leg labels stay intact
  const cells0 = (raw.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
  cells0['3'].leg = 'kneel';
  cells0['3'].refLeg = 'stand';
  cells0['3'].legGrade = 'off';

  const parsed = parseKcSheetV1(raw);
  assert.deepEqual(parsed.members, ['1', '2', '3', '4']);
  assert.deepEqual(parsed.roleExempt, ['3']);
  assert.equal(isRoleExemptMember(parsed, '3'), true);
  assert.equal(isRoleExemptMember(parsed, '2'), false);
  assert.deepEqual(gradedMembers(parsed), ['1', '2', '4']);
  assert.equal(parsed.counts[0].cells['3'].L, 'down');
  assert.equal(parsed.counts[0].cells['3'].leg, 'kneel');
  assert.equal(parsed.counts[0].cells['3'].relL, null);
  assert.equal(parsed.counts[0].cells['3'].relR, null);
  assert.equal(parsed.counts[0].cells['3'].refL, null);
  assert.equal(parsed.counts[0].cells['3'].refR, null);
  assert.equal(parsed.counts[0].cells['3'].refLeg, null);
  assert.equal(parsed.counts[0].cells['3'].legGrade, 'none');
  assert.equal('3' in parsed.summary, false);

  // Parsed KcSheetV1 round-trips cleanly through JSON.stringify -> parseKcSheetV1
  const reparsed = parseKcSheetV1(JSON.parse(JSON.stringify(parsed)));
  assert.deepEqual(reparsed, parsed);
});

test('rejects malformed kc-sheet-v1 inputs with readable paths', () => {
  const clone = (): Record<string, unknown> => JSON.parse(JSON.stringify(validSheet())) as Record<string, unknown>;
  const cases: [() => unknown, RegExp][] = [
    [() => null, /\(root\)/],
    [() => ({ ...clone(), schema: 'kc-sheet-v2' }), /^schema:/],
    [() => ({ ...clone(), window: '' }), /^window:/],
    [() => ({ ...clone(), fps: 0 }), /^fps:/],
    [() => ({ ...clone(), fps: Number.NaN }), /^fps:/],
    [() => ({ ...clone(), video: { width: 1920, height: -1 } }), /^video\.height:/],
    [() => ({ ...clone(), members: [] }), /^members:/],
    [() => ({ ...clone(), members: ['1', '1'] }), /^members\[1\]:/],
    [() => ({ ...clone(), members: [{ id: '' }, '2'] }), /^members\[0\]\.id:/],
    [() => ({ ...clone(), members: [{ id: '1', roleExempt: 'yes' }, '2'] }), /^members\[0\]\.roleExempt:/],
    [() => ({ ...clone(), members: [{ id: '1' }, '1'] }), /^members\[1\]:/],
    [() => ({ ...clone(), members: ['1', { id: '2', roleExempt: true }, '3', '4'], refMember: '2' }), /^refMember:/],
    [() => ({ ...clone(), roleExempt: ['99'] }), /^roleExempt\[0\]:/],
    [() => ({ ...clone(), refMember: '99' }), /^refMember:/],
    [() => {
      const s = clone();
      (s.counts as Record<string, unknown>[])[1].t = 1.0;
      return s;
    }, /^counts\[1\]\.t:/],
    [() => {
      const s = clone();
      (s.counts as Record<string, unknown>[])[0].count = 9;
      return s;
    }, /^counts\[0\]\.count:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['1'].relL = 'close';
      return s;
    }, /^counts\[0\]\.cells\.1\.relL:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['1'].box = [0.5, 0.2, 0.4, 0.8];
      return s;
    }, /^counts\[0\]\.cells\.1\.box:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['1'].box = [0.1, 0.2, 1.2, 0.8];
      return s;
    }, /^counts\[0\]\.cells\.1\.box\[2\]:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['1'].inferL = '2d';
      return s;
    }, /^counts\[0\]\.cells\.1\.inferL:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['1'].inferR = null;
      return s;
    }, /^counts\[0\]\.cells\.1\.inferR:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['1'].leg = 'hop';
      return s;
    }, /^counts\[0\]\.cells\.1\.leg:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['1'].refLeg = 'sit';
      return s;
    }, /^counts\[0\]\.cells\.1\.refLeg:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['1'].legGrade = 'near';
      return s;
    }, /^counts\[0\]\.cells\.1\.legGrade:/],
    [() => {
      const s = clone();
      const cells = (s.counts as Record<string, unknown>[])[0].cells as Record<string, Record<string, unknown>>;
      cells['9'] = cells['1'];
      return s;
    }, /^counts\[0\]\.cells\.9:/],
    [() => {
      const s = clone();
      (s.parts as Record<string, Record<string, unknown>>)['20'].relations = [{ kind: 'wave' }];
      return s;
    }, /^parts\["20"\]\.relations\[0\]\.kind:/],
    [() => {
      const s = clone();
      (s.summary as Record<string, Record<string, unknown>>)['1'].match = 1.5;
      return s;
    }, /^summary\.1\.match:/],
    [() => {
      const s = clone();
      (s.summary as Record<string, Record<string, unknown>>)['1'].unsure = -1;
      return s;
    }, /^summary\.1\.unsure:/],
    [() => ({
      ...clone(),
      formation: {
        '1': {
          verdict: 'broken_symmetry',
          moving: false,
          rows: [['1', '4']],
          centreX: 0,
          positions: { '1': [-1, 0], '4': [1, 0] },
        },
      },
    }), /^formation\["1"\]\.verdict:/],
    [() => ({
      ...clone(),
      formation: {
        '1': {
          verdict: 'broken',
          moving: false,
          rows: [['1', '4']],
          centreX: 0,
          positions: { '1': [-1, 0], '4': [1, 0] },
        },
      },
    }), /^formation\["1"\]\.worstOffender:/],
    [() => ({
      ...clone(),
      formation: {
        '1': {
          verdict: 'broken',
          moving: false,
          rows: [['1', '4']],
          centreX: 0,
          positions: { '1': [-1, 0], '4': [1, 0] },
          worstOffender: { member: '4', partner: '1', axis: 'x', direction: 'up', metres: 0.5, ambiguous: false },
        },
      },
    }), /^formation\["1"\]\.worstOffender\.direction:/],
    [() => ({
      ...clone(),
      formation: {
        '1': {
          verdict: 'symmetric',
          moving: false,
          rows: [['1', '99']],
          centreX: 0,
          positions: { '1': [-1, 0] },
        },
      },
    }), /^formation\["1"\]\.rows\[0\]\[1\]:/],
    [() => ({
      ...clone(),
      formation: {
        '1': {
          verdict: 'symmetric',
          moving: false,
          rows: [['1', '4']],
          centreX: 0,
          positions: { '1': [-1, Number.NaN], '4': [1, 0] },
        },
      },
    }), /^formation\["1"\]\.positions\.1\[1\]:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left to right', stepBeats: 1.2, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0 } }],
    }), /^waves\[0\]\.direction:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: -1.2, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0 } }],
    }), /^waves\[0\]\.stepBeats:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'right_to_left', stepBeats: 0, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0 } }],
    }), /^waves\[0\]\.stepBeats:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2'], offBeats: { '1': 0, '2': 0 } }],
    }), /^waves\[0\]\.order:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '99'], offBeats: { '1': 0, '2': 0, '99': 0 } }],
    }), /^waves\[0\]\.order\[2\]:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '2'], offBeats: { '1': 0, '2': 0 } }],
    }), /^waves\[0\]\.order\[2\]:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0, '4': 0.2 } }],
    }), /^waves\[0\]\.offBeats\.4:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: { '1': Number.NaN, '2': 0, '3': 0 } }],
    }), /^waves\[0\]\.offBeats\.1:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: {} }],
    }), /^waves\[0\]\.offBeats:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0 } }],
    }), /^waves\[0\]\.offBeats:/],
    [() => ({
      ...clone(),
      waves: [{ bar: 99, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0 } }],
    }), /^waves\[0\]\.bar:/],
    [() => {
      const s = clone();
      (s.counts as Record<string, unknown>[])[0].phase = 'entrance';
      (s.counts as Record<string, unknown>[])[1].phase = 'entrance';
      s.waves = [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0 } }];
      return s;
    }, /^waves\[0\]\.bar:/],
    [() => ({
      ...clone(),
      members: ['1', { id: '2', roleExempt: true }, '3', '4'],
      refMember: '1',
      waves: [{ bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0 } }],
    }), /^waves\[0\]\.order\[1\]:/],
    [() => ({
      ...clone(),
      waves: [
        { bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0 } },
        { bar: 1, direction: 'left_to_right', stepBeats: 1.0, order: ['1', '2', '3'], offBeats: { '1': 0, '2': 0, '3': 0 } },
      ],
    }), /^waves\[1\]\.bar:/],
  ];

  for (const [make, re] of cases) {
    assert.throws(
      () => parseKcSheetV1(make()),
      (e: unknown) => e instanceof SheetParseError && re.test(e.message),
      `expected SheetParseError matching ${re}`,
    );
  }
});
