import assert from 'node:assert/strict';
import test from 'node:test';
import type { KcSheetV1, SheetCell, SheetWave } from '@kc/shared-domain';
import { sheetDigest } from '../src/lib/sheet/digest.ts';
import { memberHabits, teamMoments } from '../src/lib/sheet/feedback.ts';
import { barScore } from '../src/lib/sheet/grade.ts';
import { partitionBarMembers } from '../src/lib/sheet/photos.ts';
import { barLead, barsOf } from '../src/lib/sheet/shapes.ts';
import {
  WAVE_OFF_MIN_BEATS,
  WAVE_UNSEEN_TEXT,
  memberWaveBars,
  memberWaveNote,
  waveBarNote,
  waveDirectionKo,
  waveMemberNotes,
  waveOf,
  waveSummary,
} from '../src/lib/sheet/wave.ts';

function waveSheet(waves?: SheetWave[], roleExempt?: string[]): KcSheetV1 {
  const members = ['1', '2', '3', '4'];
  const mkCell = (neutral: boolean): SheetCell => ({
    L: 'high diagonal out',
    R: 'high diagonal out',
    refL: neutral ? null : 'high diagonal out',
    refR: neutral ? null : 'high diagonal out',
    relL: neutral ? null : 'match',
    relR: neutral ? null : 'match',
    box: [0.2, 0.4, 0.3, 0.9],
  });
  const counts = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((count) => [
    {
      t: count * 0.4,
      bar: 18,
      count,
      cells: Object.fromEntries(members.map((m) => [m, mkCell(false)])),
    },
    {
      t: 65 + count * 0.4,
      bar: 19,
      count,
      cells: Object.fromEntries(members.map((m) => [m, mkCell(true)])),
    },
  ]);
  counts.sort((a, b) => a.t - b.t);
  return {
    schema: 'kc-sheet-v1',
    window: 'clip-36_000-129',
    fps: 15,
    refMember: '1',
    video: { width: 1920, height: 1080 },
    members,
    ...(roleExempt ? { roleExempt } : {}),
    counts,
    parts: {},
    ...(waves !== undefined ? { waves } : {}),
    summary: {
      '1': { judged: 16, match: 1, matchOrNear: 1 },
      '2': { judged: 16, match: 1, matchOrNear: 1 },
      '3': { judged: 16, match: 1, matchOrNear: 1 },
      '4': { judged: 16, match: 1, matchOrNear: 1 },
    },
  };
}

test('waveBarNote formats left_to_right and right_to_left waves in plain Korean', () => {
  const lr: SheetWave = {
    bar: 19,
    direction: 'left_to_right',
    stepBeats: 1.23,
    order: ['1', '2', '3', '4'],
    offBeats: { '1': 0, '2': 0.53, '3': 0.53, '4': 0.35 },
  };
  const rl: SheetWave = {
    bar: 32,
    direction: 'right_to_left',
    stepBeats: -0.83,
    order: ['4', '3', '2', '1'],
    offBeats: { '4': 0, '3': -0.2, '2': 0.1, '1': -0.62 },
  };
  assert.equal(waveDirectionKo('left_to_right'), '왼쪽 → 오른쪽');
  assert.equal(waveDirectionKo('right_to_left'), '오른쪽 → 왼쪽');
  assert.equal(waveBarNote(lr), '이 8카운트는 파도타기예요 (왼쪽 → 오른쪽, 한 사람씩 약 1.2박 늦게).');
  assert.equal(waveBarNote(rl), '이 8카운트는 파도타기예요 (오른쪽 → 왼쪽, 한 사람씩 약 0.8박 늦게).');

  const sheet = waveSheet([lr]);
  assert.equal(waveOf(sheet, 19), lr);
  assert.equal(waveOf(sheet, 18), null);
  assert.equal(barLead(sheet, 19), '이 8카운트는 파도타기예요 (왼쪽 → 오른쪽, 한 사람씩 약 1.2박 늦게).');
  assert.equal(barLead(sheet, 18), '모두 같은 동작을 하는 8카운트예요.');
});

test('memberWaveNote fires only when |offBeats| >= 0.5 in orange tone and distinguishes late vs early', () => {
  assert.equal(WAVE_OFF_MIN_BEATS, 0.5);
  const w: SheetWave = {
    bar: 19,
    direction: 'left_to_right',
    stepBeats: 1.23,
    order: ['1', '2', '3', '4'],
    offBeats: { '1': 0, '2': 0.53, '3': -0.62, '4': 0.49 },
  };
  assert.equal(memberWaveNote(w, '1'), null);
  assert.equal(memberWaveNote(w, '4'), null);

  const m2 = memberWaveNote(w, '2');
  assert.ok(m2);
  assert.equal(m2.tone, 'orange');
  assert.equal(m2.text, '파도를 약 0.5박 늦게 받았어요');
  assert.equal(m2.short, '약 0.5박 늦음');

  const m3 = memberWaveNote(w, '3');
  assert.ok(m3);
  assert.equal(m3.tone, 'orange');
  assert.equal(m3.text, '파도를 약 0.6박 일찍 받았어요');
  assert.equal(m3.short, '약 0.6박 빠름');

  // Boundary at exact +-0.5 fires
  const edge: SheetWave = { ...w, offBeats: { '1': 0.5, '2': -0.5, '3': 0, '4': 0 } };
  assert.equal(memberWaveNote(edge, '1')?.text, '파도를 약 0.5박 늦게 받았어요');
  assert.equal(memberWaveNote(edge, '2')?.text, '파도를 약 0.5박 일찍 받았어요');

  // Role-exempt members are skipped
  const sheet = waveSheet([w], ['2']);
  assert.equal(memberWaveNote(w, '2', sheet), null);
  assert.deepEqual(
    waveMemberNotes(sheet, w).map((x) => x.member),
    ['3'],
  );
  assert.deepEqual(memberWaveBars(sheet, '2'), []);
  assert.equal(memberWaveBars(sheet, '3').length, 1);
  assert.equal(memberWaveBars(sheet, '3')[0]!.bar, 19);
});

test('neutralized wave bar produces 0 off cells and never triggers red moments, habits, or worstBar', () => {
  const w: SheetWave = {
    bar: 19,
    direction: 'left_to_right',
    stepBeats: 1.23,
    order: ['1', '2', '3', '4'],
    offBeats: { '1': 0, '2': 0.53, '3': 0.53, '4': 0.35 },
  };
  const sheet = waveSheet([w]);
  const bar19 = barsOf(sheet).find((b) => b.bar === 19)!;
  assert.deepEqual(barScore(sheet, bar19, null), { score: null, judged: 0, off: 0 });
  assert.deepEqual(teamMoments(sheet), []);
  assert.deepEqual(memberHabits(sheet, '2').arms, []);
  const digest = sheetDigest(sheet);
  assert.equal(digest.bars.find((b) => b.bar === 19)?.grade, 'none');
  assert.notEqual(digest.worstBar, 19);

  // Even if a legacy sheet has a stray legGrade='off' in a wave bar, partitionBarMembers emits 0 slip rows
  sheet.counts.filter((c) => c.bar === 19).forEach((c) => {
    c.cells['2']!.legGrade = 'off';
  });
  const part = partitionBarMembers(sheet, bar19, sheet.members);
  assert.deepEqual(part.rows, []);
});

test('waveSummary handles team view, on-time/off members, unseen members missing from order, and role-exempt', () => {
  const cleanWave: SheetWave = {
    bar: 19,
    direction: 'left_to_right',
    stepBeats: 1.23,
    order: ['1', '2', '4'], // '3' was missing / not seen enough
    offBeats: { '1': -0.44, '2': 0.09, '4': -0.09 },
  };
  const sheetClean = waveSheet([cleanWave]);

  assert.equal(waveSummary(sheetClean, 18, null), null);

  // Team view on clean wave -> neutral slate tone, no timingLine
  const teamClean = waveSummary(sheetClean, 19, null)!;
  assert.equal(teamClean.tone, 'neutral');
  assert.deepEqual(teamClean.notes, []);
  assert.equal(teamClean.timingLine, null);
  assert.equal(teamClean.unseen, false);

  // Member 2 seen & on time -> neutral tone, on-time praise
  const m2 = waveSummary(sheetClean, 19, '2')!;
  assert.equal(m2.tone, 'neutral');
  assert.equal(m2.unseen, false);
  assert.equal(m2.statusLine, '2번은 파도 박자에 맞게 따라갔어요.');

  // Member 3 missing from wave.order -> neutral unseen wording, NOT praise
  const m3 = waveSummary(sheetClean, 19, '3')!;
  assert.equal(m3.tone, 'neutral');
  assert.equal(m3.unseen, true);
  assert.equal(m3.timingLine, null);
  assert.equal(m3.statusLine, WAVE_UNSEEN_TEXT);
  assert.equal(m3.statusLine, '이 구간에서는 파도 박자를 판정할 만큼 잘 보이지 않았어요.');

  // Off-beat wave -> orange tone for team and off member, neutral for on-time member
  const offWave: SheetWave = {
    bar: 19,
    direction: 'right_to_left',
    stepBeats: -1.5,
    order: ['1', '2', '4'],
    offBeats: { '1': 0.67, '2': 0, '4': 0 },
  };
  const sheetOff = waveSheet([offWave], ['3']);
  const teamOff = waveSummary(sheetOff, 19, null)!;
  assert.equal(teamOff.tone, 'orange');
  assert.equal(teamOff.notes.length, 1);
  assert.equal(teamOff.timingLine, '1번: 파도를 약 0.7박 늦게 받았어요');

  const m1Off = waveSummary(sheetOff, 19, '1')!;
  assert.equal(m1Off.tone, 'orange');
  assert.equal(m1Off.timingLine, '1번: 파도를 약 0.7박 늦게 받았어요');

  const m2Clean = waveSummary(sheetOff, 19, '2')!;
  assert.equal(m2Clean.tone, 'neutral');
  assert.equal(m2Clean.timingLine, null);

  // Role-exempt member ('3') -> neutral exempt status, unseen=false
  const m3Ex = waveSummary(sheetOff, 19, '3')!;
  assert.equal(m3Ex.tone, 'neutral');
  assert.equal(m3Ex.unseen, false);
  assert.deepEqual(m3Ex.notes, []);
});
