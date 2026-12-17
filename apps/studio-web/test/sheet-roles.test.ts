import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { KcSheetV1 } from '@kc/shared-domain';
import { readPosebenchRoleExempt, reconcileSheetWithRoles } from '../src/lib/server/sheet-roles.ts';

function sampleSheet(): KcSheetV1 {
  const box: [number, number, number, number] = [0.1, 0.2, 0.3, 0.8];
  return {
    schema: 'kc-sheet-v1',
    window: 'clip-01_000-020',
    canonVersion: 3,
    fps: 15,
    refMember: '3',
    video: { width: 1280, height: 720 },
    members: ['1', '2', '3', '4'],
    counts: [
      {
        t: 0.5,
        bar: 1,
        count: 1,
        cells: {
          '1': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box, leg: 'stand', refLeg: 'stand', legGrade: 'match' },
          '2': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box, leg: 'stand', refLeg: 'stand', legGrade: 'match' },
          '3': { L: 'up', R: 'up', refL: 'T side', refR: 'T side', relL: 'off', relR: 'off', box, leg: 'kneel', refLeg: 'stand', legGrade: 'off' },
          '4': { L: 'T side', R: 'T side', refL: 'T side', refR: 'T side', relL: 'match', relR: 'match', box, leg: 'stand', refLeg: 'stand', legGrade: 'match' },
        },
      },
    ],
    parts: {},
    summary: {
      '1': { judged: 2, match: 1, matchOrNear: 1 },
      '2': { judged: 2, match: 1, matchOrNear: 1 },
      '3': { judged: 2, match: 0, matchOrNear: 0 },
      '4': { judged: 2, match: 1, matchOrNear: 1 },
    },
  };
}

test('readPosebenchRoleExempt handles missing, empty, malformed JSON, and normalises legacy IDs (M2/M3)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kc-roles-'));
  try {
    assert.deepEqual(await readPosebenchRoleExempt('w', path.join(dir, 'missing.json')), []);

    const emptyFile = path.join(dir, 'empty.json');
    await writeFile(emptyFile, '   \n', 'utf8');
    assert.deepEqual(await readPosebenchRoleExempt('w', emptyFile), []);

    const badFile = path.join(dir, 'bad.json');
    await writeFile(badFile, '{broken', 'utf8');
    assert.deepEqual(await readPosebenchRoleExempt('w', badFile), []);

    const legacyFile = path.join(dir, 'legacy.json');
    await writeFile(
      legacyFile,
      JSON.stringify({ w: { roleExempt: ['m3', '04', 'M05', 'bad', 0, true, 2] } }),
      'utf8',
    );
    assert.deepEqual(await readPosebenchRoleExempt('w', legacyFile), ['2', '3', '4', '5']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('reconcileSheetWithRoles flags stale sheets when roles.json changes and clears newly exempt member grades (M5)', () => {
  const base = sampleSheet();
  const same = reconcileSheetWithRoles(base, []);
  assert.equal(same.stale, false);
  assert.equal(same.sheet, base);

  const updated = reconcileSheetWithRoles(base, ['3']);
  assert.equal(updated.stale, true);
  assert.deepEqual(updated.sheet.roleExempt, ['3']);
  assert.equal(updated.sheet.refMember, null);
  assert.equal('3' in updated.sheet.summary, false);
  assert.equal(updated.sheet.counts[0].cells['3'].relL, null);
  assert.equal(updated.sheet.counts[0].cells['3'].relR, null);
  assert.equal(updated.sheet.counts[0].cells['3'].legGrade, 'none');
  assert.equal(updated.sheet.counts[0].cells['3'].L, 'up'); // decoded label kept
});
