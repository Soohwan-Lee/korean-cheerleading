import assert from 'node:assert/strict';
import test from 'node:test';
import type { KcSheetV1 } from '@kc/shared-domain';
import { barScore, formatScore, gradeOf, memberReport, memberScore, symmetrize } from '../src/lib/sheet/grade.ts';
import { barsOf, fixesInBar, offInBar, stagePositions } from '../src/lib/sheet/shapes.ts';

test('grade steps: 90 / 80 / 70 percent boundaries, nothing judged is none', () => {
  assert.equal(gradeOf(0.95), 'good');
  assert.equal(gradeOf(0.9), 'good');
  assert.equal(gradeOf(0.85), 'fair');
  assert.equal(gradeOf(0.7), 'weak');
  assert.equal(gradeOf(0.4), 'bad');
  assert.equal(gradeOf(null), 'none');
});

test('a roughly mirrored line of seven is snapped to exact symmetry; an off-centre cluster is left alone', () => {
  const order = ['1', '2', '3', '4', '5', '6', '7'];
  const pos: Record<string, [number, number]> = {
    1: [0, 0.1], 2: [0.18, 0.5], 3: [0.33, 0.3], 4: [0.52, 0.9], 5: [0.7, 0.35], 6: [0.85, 0.45], 7: [1, 0.0],
  };
  const s = symmetrize(pos, order);
  assert.equal(s['4'][0], 0.5);
  for (const [l, r] of [['1', '7'], ['2', '6'], ['3', '5']]) {
    assert.ok(Math.abs(s[l][0] + s[r][0] - 1) < 1e-9);
    assert.equal(s[l][1], s[r][1]);
  }
  const lopsided: Record<string, [number, number]> = { a: [0, 0], b: [0.1, 1], c: [1, 0] };
  assert.deepEqual(symmetrize(lopsided, ['a', 'b', 'c']), lopsided);
});

/** two members, one 8-count; member 2 holds fist at chest where the part does hand on hip, twice */
function tiny(): KcSheetV1 {
  const box: [number, number, number, number] = [0.1, 0.1, 0.2, 0.5];
  const counts = [1, 2, 3, 4, 5, 6, 7, 8].map((count) => {
    const slip = count === 2 || count === 5;
    return {
      t: count * 0.5,
      bar: 1,
      count,
      cells: {
        1: { L: 'hand on hip', R: 'hand on hip', refL: 'hand on hip', refR: 'hand on hip', relL: 'match', relR: 'match', box },
        2: { L: slip ? 'fist at chest' : 'hand on hip', R: 'hand on hip', refL: 'hand on hip', refR: 'hand on hip', relL: slip ? 'off' : 'match', relR: 'match', box },
      },
    };
  });
  return {
    schema: 'kc-sheet-v1',
    members: ['1', '2'],
    refMember: null,
    counts,
    parts: {},
    summary: { 1: { judged: 16, match: 1, matchOrNear: 1 }, 2: { judged: 16, match: 14 / 16, matchOrNear: 14 / 16 } },
  } as unknown as KcSheetV1;
}

test('bar score counts off arms against judged arms; the report finds the repeated slip', () => {
  const sheet = tiny();
  const [bar] = barsOf(sheet);
  assert.deepEqual(barScore(sheet, bar, '2'), { score: 14 / 16, judged: 16, off: 2 });
  assert.equal(barScore(sheet, bar, '1').score, 1);
  const r = memberReport(sheet, '2');
  assert.equal(r.grade, 'fair');
  assert.equal(r.habits.length, 1);
  assert.deepEqual([r.habits[0].side, r.habits[0].ref, r.habits[0].mine, r.habits[0].times], ['L', 'hand on hip', 'fist at chest', 2]);
  assert.deepEqual(r.habits[0].at, [1, 4]);
  assert.deepEqual(r.habits[0].to, [1, 4]);
  assert.equal(r.worst[0].bar.bar, 1);

  // Multi-count run (counts 2 and 3) records at[0] < to[0] so MemberReport knows it is not a single-count timing slip
  const multi = tiny();
  multi.counts[2].cells['2'].L = 'fist at chest';
  multi.counts[2].cells['2'].relL = 'off';
  const rm = memberReport(multi, '2');
  assert.deepEqual(rm.habits[0].at, [1, 4]);
  assert.deepEqual(rm.habits[0].to, [2, 4]);
});

test('scoring and fixes ignore entrance/exit phase counts even when relL/relR are set', () => {
  const sheet = tiny();
  sheet.counts[1].phase = 'entrance'; // count 2 had relL='off' for member 2
  sheet.counts[4].phase = 'exit'; // count 5 had relL='off' for member 2
  const [bar] = barsOf(sheet);
  assert.deepEqual(barScore(sheet, bar, '2'), { score: 1, judged: 12, off: 0 });
  assert.deepEqual(barScore(sheet, bar, null), { score: 1, judged: 24, off: 0 });
  assert.equal(offInBar(sheet, bar, '2'), 0);
  assert.equal(fixesInBar(sheet, bar).length, 0);

  // Full entrance bar returns null score with 0 judged/off even if cells carry relL='off'
  for (const c of sheet.counts) c.phase = 'entrance';
  assert.deepEqual(barScore(sheet, bar, '2'), { score: null, judged: 0, off: 0 });
  assert.deepEqual(barScore(sheet, bar, null), { score: null, judged: 0, off: 0 });
});

test('memberReport collects recurring leg slips separately without changing arm score', () => {
  const sheet = tiny();
  // Two separate runs of standing while the part kneels (counts 1-2 and count 6), plus a single-time wrong kick (count 8)
  sheet.counts[0].cells['2'].leg = 'stand';
  sheet.counts[0].cells['2'].refLeg = 'kneel';
  sheet.counts[0].cells['2'].legGrade = 'off';
  sheet.counts[1].cells['2'].leg = 'stand';
  sheet.counts[1].cells['2'].refLeg = 'kneel';
  sheet.counts[1].cells['2'].legGrade = 'off';
  sheet.counts[5].cells['2'].leg = 'stand';
  sheet.counts[5].cells['2'].refLeg = 'kneel';
  sheet.counts[5].cells['2'].legGrade = 'off';
  sheet.counts[7].cells['2'].leg = 'heel kick L';
  sheet.counts[7].cells['2'].refLeg = 'heel kick R';
  sheet.counts[7].cells['2'].legGrade = 'off';

  const r = memberReport(sheet, '2');
  assert.equal(r.score, 14 / 16); // arm score unchanged
  assert.equal(r.legHabits.length, 2);
  assert.deepEqual([r.legHabits[0].ref, r.legHabits[0].mine, r.legHabits[0].times, r.legHabits[0].counts], ['kneel', 'stand', 2, 3]);
  assert.deepEqual([r.legHabits[1].ref, r.legHabits[1].mine, r.legHabits[1].times, r.legHabits[1].counts], ['heel kick R', 'heel kick L', 1, 1]);

  // Entrance/exit phase counts are excluded from legHabits
  sheet.counts[5].phase = 'exit';
  const r2 = memberReport(sheet, '2');
  assert.equal(r2.legHabits.find((h) => h.ref === 'kneel')?.times, 1);
});

test('role-exempt members are excluded from barScore, offInBar, fixesInBar, and memberReport', () => {
  const sheet = tiny();
  sheet.roleExempt = ['2'];
  const [bar] = barsOf(sheet);
  assert.deepEqual(barScore(sheet, bar, '2'), { score: null, judged: 0, off: 0 });
  assert.deepEqual(barScore(sheet, bar, null), { score: 1, judged: 16, off: 0 });
  assert.equal(offInBar(sheet, bar, '2'), 0);
  assert.equal(offInBar(sheet, bar, null), 0);
  assert.equal(fixesInBar(sheet, bar).length, 0);
  const r = memberReport(sheet, '2');
  assert.equal(r.roleExempt, true);
  assert.equal(r.grade, 'none');
  assert.equal(r.judged, 0);
  assert.deepEqual(r.habits, []);
  assert.deepEqual(r.legHabits, []);
  assert.deepEqual(r.worst, []);
});

test('M4: member with 0 judged arms has no score (grade none, scoreLabel "—"), never red "0%"', () => {
  const sheet = tiny();
  sheet.summary['2'] = { judged: 0, match: 0, matchOrNear: 0 };
  assert.equal(memberScore(sheet, '2'), null);
  assert.equal(formatScore(memberScore(sheet, '2')), '—');
  assert.equal(formatScore(memberScore(sheet, '1')), '100%');
  const r = memberReport(sheet, '2');
  assert.equal(r.grade, 'none');
  assert.equal(r.scoreLabel, '—');
  assert.equal(r.judged, 0);

  delete sheet.summary['2'];
  const rMissing = memberReport(sheet, '2');
  assert.equal(rMissing.grade, 'none');
  assert.equal(rMissing.scoreLabel, '—');
});

test('H1: stagePositions excludes an edge role-exempt member from symmetrize so graded members stay symmetric', () => {
  const box = (cx: number): [number, number, number, number] => [cx - 0.03, 0.4, cx + 0.03, 0.8];
  const sheet = {
    schema: 'kc-sheet-v1',
    window: 'w',
    fps: 15,
    refMember: null,
    video: { width: 1280, height: 720 },
    members: ['1', '2', '3', '4', '5'],
    roleExempt: ['1'],
    counts: [
      {
        t: 0.5,
        bar: 1,
        count: 1,
        cells: {
          '1': { L: 'T side', R: 'T side', refL: null, refR: null, relL: null, relR: null, box: box(0.08) },
          '2': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box: box(0.32) },
          '3': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box: box(0.50) },
          '4': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box: box(0.68) },
          '5': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box: box(0.90) },
        },
      },
    ],
    parts: {},
    summary: {},
  } as unknown as KcSheetV1;
  const pos = stagePositions(sheet);
  // Graded members 2,3,4,5 should remain mirror-symmetric about their own centre (midpoint of 2&5 == midpoint of 3&4)
  const mid25 = (pos['2'][0] + pos['5'][0]) / 2;
  const mid34 = (pos['3'][0] + pos['4'][0]) / 2;
  assert.ok(Math.abs(mid25 - mid34) < 1e-6, `graded pairs shifted by edge exempt: mid25=${mid25}, mid34=${mid34}`);
});
