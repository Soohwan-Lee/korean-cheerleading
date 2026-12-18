import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KcSheetV1, SheetBarFormation } from '@kc/shared-domain';
import { clipFormationNote, floorExtent, formationNote, idealSpot, isSlip, memberSlips } from '../src/lib/sheet/formation.ts';

const line = (over: Partial<SheetBarFormation> = {}): SheetBarFormation => ({
  verdict: 'symmetric',
  moving: false,
  rows: [['1', '2', '3']],
  centreX: 0,
  positions: { '1': [-2, 0], '2': [0, 0], '3': [1.4, 0.1] },
  ...over,
});
const sideways = line({
  verdict: 'broken',
  worstOffender: { member: '3', partner: '1', axis: 'x', direction: 'left', metres: 0.6, ambiguous: false },
});

test('a sideways slip names the member, the direction and the distance', () => {
  const n = formationNote(sideways)!;
  assert.equal(n.tone, 'slip');
  assert.equal(n.text, '3번이 왼쪽으로 0.6 m 치우쳤어요.');
  assert.deepEqual(n.off?.ideal, [2, 0.1]); // mirror of member 1 about x = 0, own depth kept
  // the squad's own view swaps left and right
  assert.equal(formationNote(sideways, 'dancer')!.text, '3번이 오른쪽으로 0.6 m 치우쳤어요.');
});

test('a depth slip says forward or back, and shared blame names the pair', () => {
  const back = line({
    verdict: 'broken',
    worstOffender: { member: '3', partner: '1', axis: 'y', direction: 'back', metres: 0.46, ambiguous: true },
  });
  const n = formationNote(back)!;
  assert.equal(n.text, '3번과 1번 짝이 함께 뒤로 0.5 m 물러나 있어요.');
  assert.equal(n.off?.ideal, null);
  assert.deepEqual(idealSpot(back), [1.4, 0]);
});

test('unpaired, moving and symmetric bars blame nobody', () => {
  const lone = line({
    verdict: 'broken',
    worstOffender: { member: '3', partner: null, axis: 'unpaired', direction: 'right', metres: 3.9, ambiguous: false },
  });
  assert.equal(isSlip(lone), false);
  assert.equal(formationNote(lone)!.tone, 'neutral');
  assert.equal(formationNote(line({ moving: true }))!.tone, 'neutral');
  assert.equal(formationNote(line())!.tone, 'ok');
  assert.equal(formationNote(line({ verdict: 'asymmetric' }))!.tone, 'neutral');
  assert.equal(formationNote(null), null);
});

test('unknown bars show a neutral note and moving copy takes precedence without blaming anyone', () => {
  const hidden = line({ verdict: 'unknown', moving: false });
  const movingUnknown = line({ verdict: 'unknown', moving: true });
  const movingSym = line({ verdict: 'symmetric', moving: true });

  assert.equal(isSlip(hidden), false);
  const nh = formationNote(hidden)!;
  assert.equal(nh.tone, 'neutral');
  assert.equal(nh.text, '가려진 단원이 있어서 대형은 판정하지 않았어요.');
  assert.equal(nh.off, undefined);

  for (const bar of [movingUnknown, movingSym]) {
    assert.equal(isSlip(bar), false);
    const nm = formationNote(bar)!;
    assert.equal(nm.tone, 'neutral');
    assert.equal(nm.text, '자리를 옮기는 중이라 대형은 보지 않았어요.');
    assert.equal(nm.off, undefined);
  }

  const sheet = { formation: { '10': hidden, '17': movingUnknown } } as unknown as KcSheetV1;
  assert.deepEqual(memberSlips(sheet, '1'), []);
  assert.deepEqual(memberSlips(sheet, '3'), []);
});

test('floor extent is centred on the stage and has some depth', () => {
  const sheet = { formation: { '1': line(), '2': sideways } } as unknown as KcSheetV1;
  const e = floorExtent(sheet)!;
  assert.equal(e.x0, -e.x1);
  assert.ok(e.x1 >= 2.6);
  assert.ok(e.y1 - e.y0 >= 2);
  assert.equal(floorExtent({} as KcSheetV1), null);
});

test('memberSlips lists the bars where that member was off', () => {
  const sheet = { formation: { '4': sideways, '2': sideways, '3': line() } } as unknown as KcSheetV1;
  assert.deepEqual(
    memberSlips(sheet, '3').map((x) => x.bar),
    [2, 4],
  );
  assert.equal(memberSlips(sheet, '3')[0].short, '왼쪽 0.6 m');
  assert.equal(memberSlips(sheet, '3', 'dancer')[0].short, '오른쪽 0.6 m');
  assert.deepEqual(memberSlips(sheet, '1'), []);
  assert.deepEqual(memberSlips({ ...sheet, roleExempt: ['3'] } as unknown as KcSheetV1, '3'), []);
});

test('clipFormationNote triggers at >= 50% unknown bars with neutral tone and counts', () => {
  const unk = line({ verdict: 'unknown' });
  const sym = line({ verdict: 'symmetric' });

  // exact 50% boundary (2 of 4)
  const half = clipFormationNote({ formation: { '1': unk, '2': unk, '3': sym, '4': sym } } as unknown as KcSheetV1);
  assert.ok(half);
  assert.equal(half.tone, 'neutral');
  assert.equal(half.unknown, 2);
  assert.equal(half.total, 4);
  assert.match(half.text, /4마디 중 2마디/);

  // clip-75 shape (36 of 42 unknown, including moving unknown)
  const bars: Record<string, SheetBarFormation> = {};
  for (let i = 1; i <= 33; i++) bars[String(i)] = unk;
  for (let i = 34; i <= 36; i++) bars[String(i)] = line({ verdict: 'unknown', moving: true });
  for (let i = 37; i <= 42; i++) bars[String(i)] = line({ verdict: 'asymmetric' });
  const clip75 = clipFormationNote({ formation: bars } as unknown as KcSheetV1);
  assert.ok(clip75);
  assert.equal(clip75.tone, 'neutral');
  assert.equal(clip75.unknown, 36);
  assert.equal(clip75.total, 42);
  assert.equal(
    clip75.text,
    '가려진 단원이 많아 42마디 중 36마디는 대형을 판정하지 않았어요. 정면에서 조금 높게 찍으면 더 많이 볼 수 있어요.',
  );

  // 100% unknown (1 of 1)
  const one = clipFormationNote({ formation: { '1': unk } } as unknown as KcSheetV1);
  assert.ok(one);
  assert.equal(one.unknown, 1);
  assert.equal(one.total, 1);
});

test('clipFormationNote returns null below 50% unknown or when formation is absent', () => {
  const unk = line({ verdict: 'unknown' });
  const sym = line({ verdict: 'symmetric' });

  assert.equal(clipFormationNote({ formation: { '1': unk, '2': sym, '3': sym } } as unknown as KcSheetV1), null);
  assert.equal(
    clipFormationNote({ formation: { '1': unk, '2': unk, '3': sym, '4': sym, '5': sym } } as unknown as KcSheetV1),
    null,
  );
  assert.equal(clipFormationNote({ formation: { '1': sym, '2': sym } } as unknown as KcSheetV1), null);
  assert.equal(clipFormationNote({ formation: {} } as unknown as KcSheetV1), null);
  assert.equal(clipFormationNote({} as KcSheetV1), null);
});
