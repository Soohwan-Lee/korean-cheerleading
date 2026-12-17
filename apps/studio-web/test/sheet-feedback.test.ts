import assert from 'node:assert/strict';
import test from 'node:test';
import type { KcSheetV1, SheetBarFormation, SheetCell, SheetCount } from '@kc/shared-domain';
import {
  armInstruction,
  armSlipTiming,
  memberDoneWell,
  memberHabits,
  scoreWords,
  teamHabits,
  teamMoments,
} from '../src/lib/sheet/feedback.ts';

const BOX_AT = (cx: number, cy = 0.75): [number, number, number, number] => [cx - 0.05, cy - 0.15, cx + 0.05, cy + 0.15];

function okCell(over: Partial<SheetCell> = {}): SheetCell {
  return {
    L: 'hand on hip',
    R: 'T side',
    refL: 'hand on hip',
    refR: 'T side',
    relL: 'match',
    relR: 'match',
    box: BOX_AT(0.5),
    ...over,
  };
}

function makeSheet(
  members: string[],
  counts: SheetCount[],
  extra: Partial<Pick<KcSheetV1, 'refMember' | 'roleExempt' | 'parts' | 'formation'>> = {},
): KcSheetV1 {
  return {
    schema: 'kc-sheet-v1',
    window: 'clip-01_000-020_f30',
    fps: 30,
    refMember: extra.refMember ?? null,
    video: { width: 1920, height: 1080 },
    members,
    counts,
    parts: extra.parts ?? {},
    summary: {},
    ...(extra.roleExempt ? { roleExempt: extra.roleExempt } : {}),
    ...(extra.formation ? { formation: extra.formation } : {}),
  };
}

function makeBarCounts(
  bar: number,
  tStart: number,
  members: string[],
  boxes: Record<string, [number, number, number, number]>,
  override?: (count: number, member: string) => Partial<SheetCell> | undefined,
): SheetCount[] {
  return [1, 2, 3, 4, 5, 6, 7, 8].map((count) => {
    const cells: Record<string, SheetCell> = {};
    for (const m of members) {
      cells[m] = okCell({ box: boxes[m] ?? BOX_AT(0.5), ...(override?.(count, m) ?? {}) });
    }
    return { t: Number((tStart + (count - 1) * 0.5).toFixed(3)), bar, count, cells };
  });
}

test('scoreWords aligns with GRADE_STEPS boundaries and null', () => {
  assert.equal(scoreWords(0.95), '대부분 잘 맞아요');
  assert.equal(scoreWords(0.9), '대부분 잘 맞아요');
  assert.equal(scoreWords(0.85), '대체로 맞고 조금만 고치면 돼요');
  assert.equal(scoreWords(0.8), '대체로 맞고 조금만 고치면 돼요');
  assert.equal(scoreWords(0.75), '어긋나는 구간이 꽤 있어요');
  assert.equal(scoreWords(0.7), '어긋나는 구간이 꽤 있어요');
  assert.equal(scoreWords(0.4), '동작을 처음부터 다시 맞춰 봐요');
  assert.equal(scoreWords(0), '동작을 처음부터 다시 맞춰 봐요');
  assert.equal(scoreWords(null), '판단할 수 있는 동작이 적어요');
  assert.equal(scoreWords(Number.NaN), '판단할 수 있는 동작이 적어요');
});

test('near and null cells are never ranked in teamMoments, teamHabits, or memberHabits', () => {
  const members = ['1', '2', '3', '4'];
  const boxes = { '1': BOX_AT(0.2), '2': BOX_AT(0.4), '3': BOX_AT(0.6), '4': BOX_AT(0.8) };
  const counts = [
    ...makeBarCounts(1, 1.0, members, boxes, (count, m) => {
      if (count <= 4 && m !== '4') {
        return {
          L: 'fist at chest',
          relL: 'near',
          R: 'moving',
          relR: null,
        };
      }
      return undefined;
    }),
    ...makeBarCounts(2, 5.0, members, boxes, (count, m) => {
      if (count <= 4 && m !== '4') {
        return {
          L: 'fist at chest',
          relL: 'near',
          R: 'up',
          relR: null,
        };
      }
      return undefined;
    }),
  ];
  const sheet = makeSheet(members, counts);
  assert.deepEqual(teamMoments(sheet), []);
  assert.deepEqual(teamHabits(sheet), []);
  assert.deepEqual(memberHabits(sheet, '1'), { arms: [] });
});

test('teamMoments ranks by clear slips weighted by distinct members, ties by earlier bar, picks nearest refMember', () => {
  const members = ['1', '2', '3', '4', '5'];
  const boxes = {
    '1': BOX_AT(0.1),
    '2': BOX_AT(0.3),
    '3': BOX_AT(0.5),
    '4': BOX_AT(0.7),
    '5': BOX_AT(0.9),
  };

  // Bar 1: 1 member ('1') has 4 clear slips -> weight 4 * 1 = 4
  const bar1 = makeBarCounts(1, 1.0, members, boxes, (count, m) =>
    m === '1' && count <= 4 ? { R: 'down', refR: 'T side', relR: 'off' } : undefined,
  );
  // Bar 2: 3 members ('1','2','3') slip once at count 5 (total 3 slips) -> weight 3 * 3 = 9 (ranks #1!)
  // Nearest matching member to mean of ('1'=0.1, '2'=0.3, '3'=0.5 -> cx=0.3) among ('4'=0.7, '5'=0.9) is '4'.
  const bar2 = makeBarCounts(2, 5.0, members, boxes, (count, m) =>
    count === 5 && ['1', '2', '3'].includes(m)
      ? { R: 'high diagonal out', refR: 'hand beside own ear / back of head', relR: 'off' }
      : count === 5
        ? { R: 'hand beside own ear / back of head', refR: 'hand beside own ear / back of head', relR: 'match' }
        : undefined,
  );
  // Bar 3: 2 members ('4','5') slip once at count 2 -> weight 2 * 2 = 4 (ties with bar 1 -> bar 1 wins by earlier bar!)
  const bar3 = makeBarCounts(3, 9.0, members, boxes, (count, m) =>
    count === 2 && ['4', '5'].includes(m) ? { L: 'down', refL: 'hand on hip', relL: 'off' } : undefined,
  );
  // Bar 4: 2 members ('2','4') slip at counts 6 and 7 -> 4 slips * 2 members = 8 (ranks #2!)
  const bar4 = makeBarCounts(4, 13.0, members, boxes, (count, m) =>
    (count === 6 || count === 7) && (m === '2' || m === '4')
      ? { L: 'down', refL: 'hand on hip', relL: 'off' }
      : undefined,
  );

  const sheet = makeSheet(members, [...bar1, ...bar2, ...bar3, ...bar4]);
  const moments = teamMoments(sheet, 3);
  assert.deepEqual(
    moments.map((m) => m.bar),
    [2, 4, 1],
  );

  // Check #1 (bar 2)
  assert.deepEqual(moments[0].counts, [5]);
  assert.deepEqual(moments[0].members, ['1', '2', '3']);
  assert.deepEqual(moments[0].what, {
    side: 'R',
    from: 'high diagonal out',
    to: 'hand beside own ear / back of head',
  });
  assert.equal(moments[0].refMember, '4');
  assert.equal(moments[0].t, 7.0);
  assert.equal(moments[0].instruction, '오른팔을 귀 옆에');

  // Check #2 (bar 4): mean of '2' (0.3) and '4' (0.7) is 0.5 -> nearest matching member is '3' (0.5)
  assert.deepEqual(moments[1].counts, [6, 7]);
  assert.equal(moments[1].refMember, '3');
});

test('role-exempt members and entrance/exit phases are excluded everywhere', () => {
  const members = ['1', '2', '3', '4'];
  const boxes = { '1': BOX_AT(0.1), '2': BOX_AT(0.25), '3': BOX_AT(0.5), '4': BOX_AT(0.9) };

  // Bar 1: entrance phase -> completely skipped
  const bar1 = makeBarCounts(1, 1.0, members, boxes, () => ({ L: 'down', relL: 'off' }));
  for (const c of bar1) c.phase = 'entrance';

  // Bar 2: member '2' is role-exempt; has slips AND stands closest to member '1' when '1' slips at count 3
  const bar2 = makeBarCounts(2, 5.0, members, boxes, (count, m) => {
    if (m === '2' && count !== 3) return { L: 'down', relL: 'off' };
    if (m === '1' && count === 3) return { L: 'down', refL: 'hand on hip', relL: 'off' };
    return undefined;
  });

  const sheet = makeSheet(members, [...bar1, ...bar2], { roleExempt: ['2'] });

  const moments = teamMoments(sheet);
  assert.equal(moments.length, 1);
  assert.equal(moments[0].bar, 2);
  assert.deepEqual(moments[0].members, ['1']);
  // '2' is closer (0.25) than '3' (0.5), but '2' is role-exempt so '3' must be picked!
  assert.equal(moments[0].refMember, '3');

  // Role-exempt member itself gets empty habits and null done-well
  assert.deepEqual(memberHabits(sheet, '2'), { arms: [] });
  assert.equal(memberDoneWell(sheet, '2'), null);
});

test('teamHabits detects side-agnostic pairs made by >= 3 members across >= 2 bars', () => {
  const members = ['1', '2', '3', '4'];
  const boxes = { '1': BOX_AT(0.2), '2': BOX_AT(0.4), '3': BOX_AT(0.6), '4': BOX_AT(0.8) };

  // Pair A (hand on hip -> down): members 1 (L, bar 1), 2 (R, bar 1), 3 (L, bar 2), 1 (R, bar 2) -> 3 members, 2 bars!
  // Pair B (T side -> up): only 2 members (1, 2) across 2 bars -> NOT a team habit (< 3 members)
  // Pair C (T side -> front): 3 members (1, 2, 3) in bar 1 ONLY -> NOT a team habit (< 2 bars)
  const bar1 = makeBarCounts(1, 1.0, members, boxes, (count, m) => {
    if (count === 1 && m === '1') return { L: 'down', refL: 'hand on hip', relL: 'off' };
    if (count === 2 && m === '2') return { R: 'down', refR: 'hand on hip', relR: 'off' };
    if (count === 4 && (m === '1' || m === '2')) return { R: 'up', refR: 'T side', relR: 'off' };
    if (count === 6 && ['1', '2', '3'].includes(m)) return { R: 'front', refR: 'T side', relR: 'off' };
    return undefined;
  });
  const bar2 = makeBarCounts(2, 5.0, members, boxes, (count, m) => {
    // Member 3 holds 'down' for two consecutive counts (1, 2) -> counts once!
    if ((count === 1 || count === 2) && m === '3') return { L: 'down', refL: 'hand on hip', relL: 'off' };
    if (count === 3 && m === '1') return { R: 'down', refR: 'hand on hip', relR: 'off' };
    if (count === 4 && (m === '1' || m === '2')) return { R: 'up', refR: 'T side', relR: 'off' };
    return undefined;
  });

  const sheet = makeSheet(members, [...bar1, ...bar2]);
  const habits = teamHabits(sheet);
  assert.equal(habits.length, 1);
  assert.deepEqual(habits[0], {
    intended: 'hand on hip',
    instead: 'down',
    members: ['1', '2', '3'],
    bars: [1, 2],
    n: 4,
  });
});

test('memberHabits enforces recurrence (>= 2 bars, consecutive counts once), fills one-offs up to max, and includes leg/formation habits', () => {
  const members = ['1', '2', '3'];
  const boxes = { '1': BOX_AT(0.15), '2': BOX_AT(0.45), '3': BOX_AT(0.85) };

  // For member '1':
  // - Habit R (high diagonal out -> ear): bar 1 count 2 AND bar 2 count 4 -> recurring (2 bars, 2 times)
  // - One-off L (down -> hand on hip): bar 1 counts 5,6,7 (3 consecutive counts -> 1 time, 1 bar -> NOT recurring!)
  // - Leg slip (stand -> kneel): bar 1 count 1 AND bar 2 count 1 -> recurring (2 bars)
  // - Single-bar leg slip (heel kick L -> heel kick R): bar 1 count 8 only -> NOT included
  const bar1 = makeBarCounts(1, 1.0, members, boxes, (count, m) => {
    if (m === '1') {
      if (count === 1) return { leg: 'stand', refLeg: 'kneel', legGrade: 'off' };
      if (count === 2) return { R: 'high diagonal out', refR: 'hand beside own ear / back of head', relR: 'off' };
      if (count >= 5 && count <= 7) return { L: 'down', refL: 'hand on hip', relL: 'off' };
      if (count === 8) return { leg: 'heel kick L', refLeg: 'heel kick R', legGrade: 'off' };
    } else if (count === 2) {
      return { R: 'hand beside own ear / back of head', refR: 'hand beside own ear / back of head', relR: 'match' };
    } else if (count === 1) {
      return { leg: 'kneel', refLeg: 'kneel', legGrade: 'match' };
    }
    return undefined;
  });

  const bar2 = makeBarCounts(2, 5.0, members, boxes, (count, m) => {
    if (m === '1') {
      if (count === 1) return { leg: 'stand', refLeg: 'kneel', legGrade: 'off' };
      if (count === 4) return { R: 'high diagonal out', refR: 'hand beside own ear / back of head', relR: 'off' };
    } else if (count === 4) {
      return { R: 'hand beside own ear / back of head', refR: 'hand beside own ear / back of head', relR: 'match' };
    } else if (count === 1) {
      return { leg: 'kneel', refLeg: 'kneel', legGrade: 'match' };
    }
    return undefined;
  });

  const broken = (metres: number): SheetBarFormation => ({
    verdict: 'broken',
    moving: false,
    rows: [['1', '2', '3']],
    centreX: 0,
    positions: { '1': [-1.4, 0], '2': [0, 0], '3': [2.0, 0] },
    worstOffender: { member: '1', partner: '3', axis: 'x', direction: 'right', metres, ambiguous: false },
  });

  const sheet = makeSheet(members, [...bar1, ...bar2], {
    formation: { '1': broken(0.6), '2': broken(0.5) },
  });

  const res = memberHabits(sheet, '1', 3);
  assert.equal(res.arms.length, 2);

  // Recurring habit ranks first despite fewer raw counts (2 vs 3)
  assert.equal(res.arms[0].recurring, true);
  assert.equal(res.arms[0].side, 'R');
  assert.deepEqual(res.arms[0].bars, [1, 2]);
  assert.equal(res.arms[0].times, 2);
  assert.equal(res.arms[0].refMember, '2'); // '2' (0.45) is nearer to '1' (0.15) than '3' (0.85)
  assert.equal(res.arms[0].instruction, armInstruction('R', 'hand beside own ear / back of head'));
  assert.equal(res.arms[0].instruction, '오른팔을 귀 옆에');

  // Consecutive counts 5,6,7 in bar 1 collapsed to 1 time and marked non-recurring
  assert.equal(res.arms[1].recurring, false);
  assert.equal(res.arms[1].side, 'L');
  assert.deepEqual(res.arms[1].bars, [1]);
  assert.equal(res.arms[1].times, 1);
  assert.equal(res.arms[1].instruction, '왼팔을 손허리로');

  // If max=1, one-off is omitted because recurring already fills the quota
  const capped = memberHabits(sheet, '1', 1);
  assert.equal(capped.arms.length, 1);
  assert.equal(capped.arms[0].recurring, true);

  // Leg habit: only the 2-bar kneel slip, not the 1-bar heel kick
  assert.equal(res.legs?.length, 1);
  assert.equal(res.legs?.[0].to, 'kneel');
  assert.equal(res.legs?.[0].from, 'stand');
  assert.deepEqual(res.legs?.[0].bars, [1, 2]);
  assert.equal(res.legs?.[0].refMember, '2');

  // Formation habit: 2 bars
  assert.ok(res.formation);
  assert.deepEqual(res.formation?.bars, [1, 2]);
  assert.equal(res.formation?.count, 2);
});

test('memberDoneWell picks best 8-count (>= 6 judged arms) and most consistent shape', () => {
  const members = ['1', '2'];
  const boxes = { '1': BOX_AT(0.3), '2': BOX_AT(0.7) };

  // Bar 1: only 2 judged counts (4 arm-cells < 6) -> must NOT qualify as bestBar
  const bar1 = makeBarCounts(1, 1.0, members, boxes, (count) =>
    count <= 2 ? undefined : { L: 'moving', R: 'moving', relL: null, relR: null },
  );
  // Bar 2: 16 judged arm-cells, 12 match / 4 off -> 75%
  const bar2 = makeBarCounts(2, 5.0, members, boxes, (count, m) =>
    m === '1' && count <= 4 ? { R: 'down', relR: 'off' } : undefined,
  );
  // Bar 3: 16 judged arm-cells, 16 match -> 100% (bestBar = 3!)
  const bar3 = makeBarCounts(3, 9.0, members, boxes);

  const sheet = makeSheet(members, [...bar1, ...bar2, ...bar3]);
  const well = memberDoneWell(sheet, '1');
  assert.ok(well);
  assert.equal(well.bestBar?.bar, 3);
  assert.equal(well.bestBar?.share, 1);
  assert.equal(well.bestShape?.shape, 'hand on hip');
  assert.equal(well.bestShape?.share, 1);
  assert.match(well.text, /3번째 8카운트/);
  assert.match(well.text, /손허리/);
});

test('pickComparisonMember cleanBoth requires both arms match (not other arm null/unsure)', () => {
  const members = ['1', '2', '3'];
  // '2' and '3' are equidistant from '1' (cx=0.5 vs 0.2 and 0.8), neither is refMember.
  // '2' appears earlier in sheet order, has R=match, but L=null (unsure).
  // '3' has BOTH L=match and R=match -> cleanBoth must pick '3' over '2'.
  const boxes = { '1': BOX_AT(0.5), '2': BOX_AT(0.2), '3': BOX_AT(0.8) };
  const bar1 = makeBarCounts(1, 1.0, members, boxes, (count, m) => {
    if (count === 3 && m === '1') return { R: 'down', refR: 'T side', relR: 'off' };
    if (count === 3 && m === '2') return { L: 'down', refL: 'hand on hip', relL: null, R: 'T side', refR: 'T side', relR: 'match' };
    if (count === 3 && m === '3') return { L: 'hand on hip', refL: 'hand on hip', relL: 'match', R: 'T side', refR: 'T side', relR: 'match' };
    return undefined;
  });
  const sheet = makeSheet(members, bar1);
  const res = memberHabits(sheet, '1', 3);
  assert.equal(res.arms.length, 1);
  assert.equal(res.arms[0].refMember, '3');
});

test('memberDoneWell does not praise a bar where many arms are unsure (< 75% judged)', () => {
  const members = ['1', '2'];
  const boxes = { '1': BOX_AT(0.3), '2': BOX_AT(0.7) };

  // Bar 1: 6 judged arms out of 16 (37.5% < 75%) all match, 10 arms unsure -> must NOT qualify as bestBar
  const bar1 = makeBarCounts(1, 1.0, members, boxes, (count, m) => {
    if (m === '1' && count > 3) return { L: 'down', R: 'down', relL: null, relR: null };
    return undefined;
  });
  const sheetSparse = makeSheet(members, bar1);
  const wellSparse = memberDoneWell(sheetSparse, '1');
  assert.equal(wellSparse?.bestBar ?? null, null);

  // Bar 2: 12 judged arms out of 16 (75% >= 75%) all match, 4 arms unsure -> qualifies, without "끝까지 정확하게"
  const bar2 = makeBarCounts(2, 5.0, members, boxes, (count, m) => {
    if (m === '1' && count > 6) return { L: 'down', R: 'down', relL: null, relR: null };
    return undefined;
  });
  const sheetPartial = makeSheet(members, [...bar1, ...bar2]);
  const wellPartial = memberDoneWell(sheetPartial, '1');
  assert.ok(wellPartial);
  assert.equal(wellPartial.bestBar?.bar, 2);
  assert.equal(wellPartial.bestBar?.judged, 12);
  assert.doesNotMatch(wellPartial.text, /끝까지 정확하게/);
});

test('armSlipTiming: showing the previous count\'s shape is "late", the next count\'s is "early"', () => {
  const ms = ['1', '2', '3'];
  // the part does R: up (count 3) -> T side (count 4) -> down (count 5)
  const refR = (c: number) => (c === 3 ? 'up' : c === 4 ? 'T side' : c === 5 ? 'down' : 'T side');
  const counts = makeBarCounts(1, 0, ms, {}, (c, m) => {
    const ref = refR(c);
    let mine = ref;
    if (m === '2' && c === 4) mine = 'up'; // still the shape of count 3
    if (m === '3' && c === 4) mine = 'down'; // already the shape of count 5
    if (m === '1' && c === 4) mine = 'over face'; // a different shape
    return { R: mine, refR: ref, relR: mine === ref ? 'match' : 'off' };
  });
  const sheet = makeSheet(ms, counts);
  assert.equal(armSlipTiming(sheet, 3, '2', 'R'), 'late');
  assert.equal(armSlipTiming(sheet, 3, '3', 'R'), 'early');
  assert.equal(armSlipTiming(sheet, 3, '1', 'R'), null);
  assert.equal(armSlipTiming(sheet, 2, '2', 'R'), null); // not off
  const team = teamMoments(sheet, 1)[0]!;
  assert.equal(team.bar, 1);
  const m2 = memberHabits(sheet, '2', 3).arms[0]!;
  assert.equal(m2.timing, 'late');
  const m1 = memberHabits(sheet, '1', 3).arms[0]!;
  assert.equal(m1.timing, null);
});

test('armSlipTiming needs adjacent counts and a change of part shape', () => {
  const ms = ['1', '2'];
  // part goes up (count 3) -> T side (count 4); member 2 still shows up at count 4
  const counts = makeBarCounts(1, 0, ms, {}, (c, m) =>
    m === '2' && c === 4 ? { R: 'up', refR: 'T side', relR: 'off' } : c === 3 ? { R: 'up', refR: 'up' } : undefined,
  );
  const sheet = makeSheet(ms, counts);
  assert.equal(armSlipTiming(sheet, 3, '2', 'R'), 'late');
  // drop count 3 from the sheet: no neighbour, no timing
  const gap = makeSheet(ms, counts.filter((c) => c.count !== 3));
  assert.equal(armSlipTiming(gap, 2, '2', 'R'), null);
});

test('armSlipTiming: A -> B -> A with the arm staying at A is not called late or early', () => {
  const ms = ['1', '2'];
  const refR = (c: number) => (c === 4 ? 'high diagonal out' : 'T side');
  const counts = makeBarCounts(1, 0, ms, {}, (c, m) => {
    const ref = refR(c);
    const mine = m === '2' ? 'T side' : ref; // member 2 skips the count-4 move
    return { R: mine, refR: ref, relR: mine === ref ? 'match' : 'off' };
  });
  const sheet = makeSheet(ms, counts);
  assert.equal(armSlipTiming(sheet, 3, '2', 'R'), null);
  assert.equal(memberHabits(sheet, '2', 3).arms[0]!.timing, null);
});
