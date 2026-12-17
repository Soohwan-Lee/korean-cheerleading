import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KcSheetV1 } from '@kc/shared-domain';
import { sheetDigest } from '../src/lib/sheet/digest.ts';

const cell = (rel: 'match' | 'off' | null) => ({ L: null, R: null, refL: null, refR: null, relL: rel, relR: rel, box: [0, 0, 1, 1] as [number, number, number, number] });

function sheet(bars: ('match' | 'off')[][]): KcSheetV1 {
  const counts = bars.flatMap((rels, b) =>
    rels.map((rel, k) => ({ t: b * 4 + k * 0.5, bar: b + 1, count: k + 1, cells: { '1': cell(rel), '2': cell('match') } })),
  );
  return { members: ['1', '2'], counts } as unknown as KcSheetV1;
}

test('sheetDigest grades each 8-count and finds the worst one', () => {
  const d = sheetDigest(sheet([Array(8).fill('match'), [...Array(4).fill('off'), ...Array(4).fill('match')]]));
  assert.equal(d.members, 2);
  assert.deepEqual(
    d.bars.map((b) => b.grade),
    ['good', 'weak'] // 8 of 32 arms off = 75%,
  );
  assert.equal(d.worstBar, 2);
  assert.equal(d.score, 1 - 8 / 64);
  assert.equal(d.seconds, 4 + 3.5);
});

test('sheetDigest skips thinly judged 8-counts when picking the worst', () => {
  const d = sheetDigest(sheet([Array(8).fill('match'), ['off']]));
  assert.equal(d.worstBar, 1);
});

test('sheetDigest excludes role-exempt members from team score while keeping total member count', () => {
  const sh = sheet([Array(8).fill('off')]);
  sh.roleExempt = ['1'];
  const d = sheetDigest(sh);
  assert.equal(d.members, 2);
  assert.equal(d.score, 1);
  assert.equal(d.bars[0].grade, 'good');
});
