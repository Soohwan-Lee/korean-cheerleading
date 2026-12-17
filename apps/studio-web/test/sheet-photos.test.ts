import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { KcSheetV1, SheetCell } from '../../../packages/shared-domain/src/sheet.ts';
import {
  cellLegNote,
  cellNote,
  exemplarAt,
  exemplarOfBar,
  firstFullBar,
  modelRowOfBar,
  moveName,
  partitionBarMembers,
  refLegLabel,
  refMoveName,
  spriteStyle,
} from '../src/lib/sheet/photos.ts';
import type { CropsManifest } from '../src/lib/sheet/overlay.ts';

const cell = (over: Partial<SheetCell> = {}): SheetCell => ({
  L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box: [0.1, 0.1, 0.3, 0.9], ...over,
});
const off = cell({ R: 'up', relR: 'off' });

function sheetOf(rows: Record<string, SheetCell>[], refMember: string | null = null): KcSheetV1 {
  return {
    schema: 'kc-sheet-v1', window: 'w', fps: 30, refMember, video: { width: 1280, height: 720 }, members: Object.keys(rows[0]),
    counts: rows.map((cells, i) => ({ t: i * 0.5, bar: 1, count: i + 1, cells })), parts: {}, summary: {},
  } as KcSheetV1;
}

test('exemplar: the member matching on most counts carries the row; per count falls back to someone who matches', () => {
  const sh = sheetOf([
    { a: off, b: cell(), c: cell() },
    { a: cell(), b: cell(), c: off },
    { a: cell(), b: off, c: cell() },
  ]);
  const bar = { bar: 1, idx: [0, 1, 2] };
  const ex = exemplarOfBar(sh, bar, ['a', 'b', 'c']);
  assert.equal(ex, 'a');
  assert.equal(exemplarAt(sh, 0, ['a', 'b', 'c'], ex), 'b');
  assert.equal(exemplarAt(sh, 1, ['a', 'b', 'c'], ex), 'a');
});

test('exemplar ties go to the reference member', () => {
  const sh = sheetOf([{ a: cell(), b: cell() }], 'b');
  assert.equal(exemplarOfBar(sh, { bar: 1, idx: [0] }, ['a', 'b']), 'b');
});

test('cell notes: only a slip gets words, saying what to do', () => {
  assert.deepEqual(cellNote(cell()), { mark: 'ok', text: '' });
  assert.equal(cellNote(off).mark, 'off');
  assert.equal(cellNote(off).text, '오른팔 옆으로 수평(T)');
  assert.equal(cellNote(cell({ box: null })).text, '안 보임');
});

test('move names read as one shape when both arms agree', () => {
  assert.equal(moveName(cell()), '양팔 T');
  assert.equal(moveName(cell({ refL: 'hand on hip' })), '손허리 / T');
});

test('sprite style picks the right cell and nothing for empty cells', () => {
  const m: CropsManifest = {
    schema: 'kc-crops-v1', window: 'w', cell: { width: 120, height: 200 }, cols: 8, rows: ['1', '2', '3'], refMember: null,
    bars: { '4': { file: 'bar-4.jpg', frames: [1, 2, 3, 4, 5, 6, 7, 8], empty: [[1, 2]] } },
  };
  const st = spriteStyle(m, 'clip', 4, '3', 8);
  assert.ok(st);
  assert.equal(st.backgroundPosition, '100% 100%');
  assert.equal(st.backgroundSize, '800% 300%');
  assert.equal(spriteStyle(m, 'clip', 4, '2', 3), null);
  assert.equal(spriteStyle(m, 'clip', 5, '1', 1), null);
  assert.equal(spriteStyle(null, 'clip', 4, '1', 1), null);
});

test('the first full 8-count, not a half one at the start', () => {
  assert.equal(firstFullBar([{ bar: 0, idx: [0] }, { bar: 1, idx: [1, 2, 3, 4, 5, 6, 7, 8] }])?.bar, 1);
});

const unseen = cell({ L: null, R: null, relL: null, relR: null, box: null });
const unsure = cell({ L: 'moving', R: 'moving', relL: null, relR: null });
const near = cell({ R: 'high diagonal out', relR: 'near' });

test('finding 2: partitionBarMembers separates clean, unseen-all, slips, and unsure/unjudged members without vanishing', () => {
  const sh = sheetOf([
    { '1': cell(), '2': off, '3': unseen, '4': unsure, '5': near, '6': unseen },
    { '1': unseen, '2': cell(), '3': unseen, '4': unseen, '5': cell(), '6': cell() },
  ]);
  const bar = { bar: 1, idx: [0, 1] };
  const part = partitionBarMembers(sh, bar, ['1', '2', '3', '4', '5', '6']);
  assert.deepEqual(part.rows, ['2', '5']);
  assert.deepEqual(part.clean, ['1', '6']);
  assert.deepEqual(part.unsure, ['4']);
  assert.deepEqual(part.unseen, ['3']);
});

test('held-shape unsure cells (off -> unsure): cellNote returns 판정 보류 and partitionBarMembers never folds into clean or vanishes', () => {
  const heldUnsure = cell({ L: 'down', refL: 'T side', relL: null, R: 'T side', refR: 'T side', relR: 'match' });
  const bothHeldUnsure = cell({ L: 'down', R: 'up', refL: 'T side', refR: 'T side', relL: null, relR: null });
  const movingUnsure = cell({ L: 'moving', R: 'moving', relL: null, relR: null });

  assert.deepEqual(cellNote(heldUnsure), { mark: 'unsure', text: '판정 보류' });
  assert.deepEqual(cellNote(bothHeldUnsure), { mark: 'unsure', text: '판정 보류' });
  assert.deepEqual(cellNote(movingUnsure), { mark: 'unsure', text: '움직이는 중' });

  // Member 'a': every count is one arm match + other arm off->unsure -> must land in `unsure`, never vanish or enter `clean`.
  // Member 'b': 1 count both match + 1 count held-unsure -> must land in `unsure`, never folded into `clean` ("모두 맞게 했어요").
  // Member 'c': all match -> `clean`.
  const sh = sheetOf([
    { a: heldUnsure, b: cell(), c: cell() },
    { a: heldUnsure, b: heldUnsure, c: cell() },
  ]);
  const bar = { bar: 1, idx: [0, 1] };
  const part = partitionBarMembers(sh, bar, ['a', 'b', 'c']);
  assert.deepEqual(part.rows, []);
  assert.deepEqual(part.clean, ['c']);
  assert.deepEqual(part.unsure, ['a', 'b']);
  assert.deepEqual(part.unseen, []);
});

test('finding 3: exemplarAt returns null when nobody matches, while modelRowOfBar keeps the part move name', () => {
  const allWrong = cell({ L: 'down', R: 'up', refL: 'T side', refR: 'hand on hip', relL: 'off', relR: 'off' });
  const sh = sheetOf([
    { '1': cell(), '2': cell() },
    { '1': allWrong, '2': unseen },
  ]);
  const bar = { bar: 1, idx: [0, 1] };
  assert.equal(exemplarAt(sh, 1, ['1', '2'], '1'), null);
  assert.equal(refMoveName(sh.counts[1].cells, ['1', '2']), 'T / 손허리');

  const row = modelRowOfBar(sh, bar, ['1', '2']);
  assert.equal(row.exemplar, '1');
  assert.equal(row.label, '1번 사진');
  assert.equal(row.cells[0].member, '1');
  assert.equal(row.cells[1].member, null);
  assert.equal(row.cells[1].badge, null);
  assert.equal(row.cells[1].name, 'T / 손허리');

  // bar with zero matches anywhere: no exemplar label, empty photos, move names kept
  const emptyBarSheet = sheetOf([{ '1': allWrong, '2': near }]);
  const emptyRow = modelRowOfBar(emptyBarSheet, { bar: 1, idx: [0] }, ['1', '2']);
  assert.equal(emptyRow.exemplar, null);
  assert.equal(emptyRow.label, null);
  assert.equal(emptyRow.cells[0].member, null);
  assert.equal(emptyRow.cells[0].name, 'T / 손허리');
});

test('finding 5: modelRowOfBar labels substitute photo cells and marks the row as "주로 N번"', () => {
  const sh = sheetOf([
    { '1': cell(), '2': cell() },
    { '1': cell(), '2': off },
    { '1': off, '2': cell() },
  ]);
  const bar = { bar: 1, idx: [0, 1, 2] };
  const row = modelRowOfBar(sh, bar, ['1', '2']);
  assert.equal(row.exemplar, '1');
  assert.equal(row.label, '주로 1번');
  assert.deepEqual(
    row.cells.map((c) => [c.member, c.badge]),
    [
      ['1', null],
      ['1', null],
      ['2', '2번'],
    ],
  );
});

test('leg notes and model row leg labels: show non-standing expected legs and short Korean leg slips', () => {
  const kneelMatch = cell({ leg: 'kneel', refLeg: 'kneel', legGrade: 'match' });
  const standOnKneel = cell({ leg: 'stand', refLeg: 'kneel', legGrade: 'off' });
  const wrongKick = cell({ leg: 'heel kick L', refLeg: 'heel kick R', legGrade: 'off' });
  const plainStand = cell({ leg: 'stand', refLeg: 'stand', legGrade: 'match' });

  assert.equal(cellLegNote(standOnKneel), '다리: 다들 무릎 꿇는데 서 있어요');
  assert.equal(cellLegNote(wrongKick), '다리: 오른발 차기인데 왼발을 찼어요');
  assert.equal(cellLegNote(kneelMatch), null);
  assert.equal(cellLegNote(standOnKneel, 'entrance'), null);

  assert.equal(refLegLabel({ '1': kneelMatch, '2': standOnKneel }, ['1', '2']), '무릎 꿇기');
  assert.equal(refLegLabel({ '1': plainStand }, ['1']), null);
  assert.equal(refLegLabel({ '1': kneelMatch }, ['1'], 'exit'), null);

  const sh = sheetOf([
    { '1': kneelMatch, '2': standOnKneel },
    { '1': plainStand, '2': plainStand },
  ]);
  const bar = { bar: 1, idx: [0, 1] };
  const row = modelRowOfBar(sh, bar, ['1', '2']);
  assert.equal(row.cells[0].leg, '무릎 꿇기');
  assert.equal(row.cells[1].leg, null);

  // member 2 matched on arms everywhere, but had a leg slip: must appear in photo rows, not clean
  const part = partitionBarMembers(sh, bar, ['1', '2']);
  assert.deepEqual(part.rows, ['2']);
  assert.deepEqual(part.clean, ['1']);
});

test('role-exempt members are folded out of slip rows and never picked as exemplars', () => {
  const sh = sheetOf([
    { '1': cell(), '2': off, '3': cell() },
    { '1': cell(), '2': cell(), '3': off },
  ]);
  sh.roleExempt = ['2'];
  const bar = { bar: 1, idx: [0, 1] };
  const part = partitionBarMembers(sh, bar, ['1', '2', '3']);
  assert.deepEqual(part.rows, ['3']);
  assert.deepEqual(part.clean, ['1']);
  assert.deepEqual(part.exempt, ['2']);
  assert.equal(exemplarOfBar(sh, bar, ['2']), null);
  assert.equal(exemplarAt(sh, 1, ['2', '1'], '2'), '1');
});
