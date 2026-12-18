import assert from 'node:assert/strict';
import test from 'node:test';
import type { KcSheetV1 } from '@kc/shared-domain';
import type { TeamMoment } from '../src/lib/sheet/feedback.ts';
import { countLabel, describeMoment, memberRefCandidates, whyLine, type Doer } from '../src/components/sheet/team-card.ts';

const HIP = 'hand on hip';
const T = 'T side';

/** cell holding `l` on the left arm (the part wants T on both arms) */
function cell(l: string, x: number) {
  const ok = l === T;
  return { L: l, R: T, refL: T, refR: T, relL: ok ? 'match' : 'off', relR: 'match', box: [x, 0.2, x + 0.1, 0.8] };
}

/** one 8-count; `left[m][count-1]` is member m's left arm at that count */
function sheetOf(left: Record<string, string[]>, xs: Record<string, number>, parts?: string[][]): KcSheetV1 {
  const members = Object.keys(left);
  const counts = Array.from({ length: 8 }, (_, i) => ({
    t: 10 + i * 0.5,
    bar: 1,
    count: i + 1,
    cells: Object.fromEntries(members.map((m) => [m, cell(left[m][i], xs[m])])),
  }));
  return {
    schema: 'kc-sheet-v1',
    window: 'w',
    fps: 30,
    refMember: null,
    video: { width: 1280, height: 720 },
    members,
    counts,
    parts: parts ? { '1': { parts } } : {},
    summary: {},
  } as unknown as KcSheetV1;
}

const all = (s: string) => Array.from({ length: 8 }, () => s);
const with_ = (k: number, s: string) => all(T).map((x, i) => (i === k - 1 ? s : x));

function moment(members: string[], refMember: string | null): TeamMoment {
  return {
    bar: 1,
    counts: [2, 3],
    members,
    what: { side: 'L', from: HIP, to: T },
    refMember,
    t: 11,
    mainCount: 3,
    instruction: '',
    timing: null,
  } as unknown as TeamMoment;
}

test('each count gets its own reference at that instant, even if the only candidate slipped at another count', () => {
  const s = sheetOf({ '1': with_(3, HIP), '2': with_(2, HIP) }, { '1': 0.1, '2': 0.3 });
  const m = describeMoment(s, moment(['1', '2'], null));
  assert.deepEqual(
    m.groups.map((g) => [g.count, g.ref, g.t, g.doers.map((d) => d.member)]),
    [
      [3, '2', 11, ['1']],
      [2, '1', 10.5, ['2']],
    ],
  );
  assert.deepEqual(m.whatCounts, [2, 3]);
});

test('a member who never made the slip is preferred, and the moment reference is kept across counts', () => {
  const s = sheetOf({ '1': with_(3, HIP), '2': with_(2, HIP), '3': all(T), '4': all(T) }, { '1': 0.1, '2': 0.3, '3': 0.9, '4': 0.5 });
  const m = describeMoment(s, moment(['1', '2'], '3'));
  assert.deepEqual(m.groups.map((g) => g.ref), ['3', '3']);
  // without a moment reference: the nearest clean member on screen
  const n = describeMoment(s, moment(['1', '2'], null));
  assert.deepEqual(n.groups.map((g) => g.ref), ['4', '4']);
});

test('the reference comes from the same part as the members who slipped', () => {
  const s = sheetOf({ '1': with_(3, HIP), '2': all(T), '3': all(T) }, { '1': 0.1, '2': 0.7, '3': 0.2 }, [['1', '2'], ['3']]);
  const m = describeMoment(s, moment(['1'], null));
  assert.equal(m.groups[0].ref, '2');
});

test('no reference when nobody holds the shape', () => {
  const s = sheetOf({ '1': with_(3, HIP), '2': with_(3, HIP) }, { '1': 0.1, '2': 0.3 });
  const m = describeMoment(s, moment(['1', '2'], null));
  assert.equal(m.groups.length, 1);
  assert.equal(m.groups[0].ref, null);
});

test('whyLine names late and early members together', () => {
  const d = (member: string, timing: Doer['timing']): Doer => ({ member, t: 0, count: 1, timing });
  const line = whyLine([d('1', 'late'), d('2', 'early'), d('3', null)], HIP);
  assert.match(line, /그중 1명은 앞 카운트 동작이 남은 것 같아요/);
  assert.match(line, /1명은 다음 동작을 미리 한 것 같아요/);
});

test('countLabel', () => {
  assert.equal(countLabel([3]), '3카운트');
  assert.equal(countLabel([2, 3, 4]), '2~4카운트');
  assert.equal(countLabel([2, 6]), '2·6카운트');
});

test('refCandidates exposes ordered same-part candidates capped at 4 for both team cards and member cards', () => {
  const s = sheetOf(
    {
      '1': with_(3, HIP),
      '2': all(T),
      '3': all(T),
      '4': all(T),
      '5': all(T),
      '6': all(T),
    },
    { '1': 0.1, '2': 0.2, '3': 0.3, '4': 0.4, '5': 0.5, '6': 0.6 },
  );
  // Make '2' have other arm (R) 'near' -> strict=1 (ranks after strict=2 members '3','4','5','6')
  s.counts[2].cells['2'].relR = 'near';
  const m = describeMoment(s, moment(['1'], '5'));
  // '5' preferred (mo.refMember), then nearest strict=2 ('3', '4', '6'), capped at 4
  assert.deepEqual(m.groups[0].refCandidates, ['5', '3', '4', '6']);
  assert.equal(m.groups[0].ref, '5');

  // memberRefCandidates keeps preferredRef first, then strict=2 members, then strict=1, capped at 4
  const cands = memberRefCandidates(s, 2, '1', 'L', T, '4', 4);
  assert.deepEqual(cands, ['4', '3', '5', '6']);
  // When only 3 teammates exist, strict=1 ('2') appears after strict=2 ('4','3')
  const small = sheetOf(
    { '1': with_(3, HIP), '2': all(T), '3': all(T), '4': all(T) },
    { '1': 0.1, '2': 0.2, '3': 0.3, '4': 0.4 },
  );
  small.counts[2].cells['2'].relR = 'near';
  assert.deepEqual(memberRefCandidates(small, 2, '1', 'L', T, '4', 4), ['4', '3', '2']);
});
