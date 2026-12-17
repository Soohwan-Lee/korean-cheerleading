import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { KcSheetV1, SheetCell } from '../../../packages/shared-domain/src/sheet.ts';
import { cellNote, exemplarAt, exemplarOfBar, firstFullBar, moveName, spriteStyle } from '../src/lib/sheet/photos.ts';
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
