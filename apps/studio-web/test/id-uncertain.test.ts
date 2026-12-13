import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyIds, makeDemoAnalysis, type IdUncertainSpan } from '@kc/shared-domain';
import { activeIdSpans, groupIdSpansByMember, idReasonText, idSpanMembers, idSpanPriority, idSpanRows, isIdUncertain, prioritizeIdSpans } from '../src/lib/analysis/id-uncertain.ts';
import { buildModel } from '../src/lib/analysis/model.ts';
import { buildScene } from '../src/lib/analysis/scene.ts';
import { interpolatePeople } from '../src/lib/overlay/interpolate.ts';

const span = (member: string, t0: number, t1: number, reason: string, minConfidence = 0.3): IdUncertainSpan => ({ member, t0, t1, reason, minConfidence });

test('threshold: only a reported confidence below 0.5 counts (absent = confident)', () => {
  assert.equal(isIdUncertain(undefined), false);
  assert.equal(isIdUncertain(null), false);
  assert.equal(isIdUncertain(0.5), false);
  assert.equal(isIdUncertain(0.49), true);
  assert.equal(isIdUncertain(0), true);
});

test('reasons are plain Korean; unknown tokens fall back instead of leaking the token', () => {
  for (const r of ['ambiguous-stitch', 'crossing', 'long-gap', 'weak-continuity']) {
    assert.match(idReasonText(r), /[가-힣]/);
    assert.ok(!idReasonText(r).includes(r), r);
  }
  assert.equal(idReasonText('something-new'), idReasonText('low-confidence'));
});

test('rows: sorted by time, named via rename, unknown members kept, active spans found', () => {
  const analysis = makeDemoAnalysis();
  const [a, b] = analysis.members;
  const ids = { ...emptyIds(), rename: { [a.id]: '지민' } };
  const rows = idSpanRows([span(b.id, 20, 21.5, 'crossing'), span(a.id, 10, 11, 'ambiguous-stitch'), span('m99', 15, 16, 'long-gap')], analysis.members, ids);
  assert.deepEqual(rows.map((r) => r.t0), [10, 15, 20]);
  assert.equal(rows[0].name, '지민');
  assert.equal(rows[1].name, 'm99');
  assert.equal(rows[1].color, null);
  assert.equal(new Set(rows.map((r) => r.key)).size, 3);
  assert.equal(idSpanMembers(rows), 3);
  assert.deepEqual(activeIdSpans(rows, 15.5).map((r) => r.memberId), ['m99']);
  assert.deepEqual(activeIdSpans(rows, 12), []);
  assert.deepEqual(idSpanRows(undefined, analysis.members, ids), []);
  assert.deepEqual(idSpanRows([], analysis.members, ids), []);
});

test('interpolation keeps the lower idConfidence of the two frames and stays absent when neither reports one', () => {
  const analysis = makeDemoAnalysis();
  const frames = structuredClone(analysis.frames);
  const times = Float64Array.from(frames, (f) => f.t);
  const id = frames[0].people[0].id;
  const mid = (frames[0].t + frames[1].t) / 2;
  assert.equal('idConfidence' in interpolatePeople(frames, times, mid)[0], false);
  frames[1].people.find((p) => p.id === id)!.idConfidence = 0.3;
  const got = interpolatePeople(frames, times, mid).find((p) => p.id === id)!;
  assert.equal(got.idConfidence, 0.3);
});

test('scene: a re-labelled person is decided by the user, so the analyzer doubt is dropped', () => {
  const analysis = makeDemoAnalysis();
  const model = buildModel(analysis);
  const t = analysis.frames[2].t;
  const target = analysis.frames[2].people.find((p) => model.memberById.has(p.id))!;
  target.idConfidence = 0.3;
  const plain = buildScene(model, emptyIds(), t).people.find((p) => p.rawId === target.id)!;
  assert.equal(plain.idConfidence, 0.3);
  const other = model.members.find((m) => m.id !== target.id)!.id;
  const renamed = buildScene(model, { ...emptyIds(), merge: [[target.id, other]] }, t).people.find((p) => p.rawId === target.id)!;
  assert.equal(renamed.id, other);
  assert.equal(renamed.idConfidence, null);
});

import { excludedSpans, isSpanExcluded, withSpanExcluded, withSpanRestored } from '../src/lib/analysis/id-exclude.ts';
import { resolveId, withSplit } from '../src/lib/analysis/ids.ts';
import { idReasonLabel } from '../src/lib/analysis/id-uncertain.ts';

test('reason labels are short Korean words', () => {
  assert.equal(idReasonLabel('crossing'), '엇갈림');
  assert.equal(idReasonLabel('weak-continuity'), '연속성 약함');
  assert.match(idReasonLabel('whatever'), /[가-힣]/);
});

// the same three steps as services/analyzer identity.apply_overrides (split in file order -> merge -> exclude) on one member's frames
function survivors(ids: ReturnType<typeof emptyIds>, member: string, times: number[]): number[] {
  return times.filter((t) => {
    const r = resolveId(member, t, ids);
    return r.id === member && !r.excluded;
  });
}

test('exclude span: only the member frames inside the span disappear; chained splits behave like the analyzer', () => {
  const times = Array.from({ length: 40 }, (_, i) => 10 + i / 15);
  const t0 = times[10];
  const t1 = times[20] + 1 / 15; // span = frames 10..20
  const ids = withSpanExcluded(emptyIds(), 'm1', t0, t1);
  assert.equal(ids.exclude.length, 1);
  assert.equal(ids.split.length, 2);
  const kept = survivors(ids, 'm1', times);
  assert.deepEqual(kept, [...times.slice(0, 10), ...times.slice(21)]);
  // other members untouched
  assert.equal(survivors(ids, 'm2', times).length, times.length);
  // applying the same overrides again on already-processed frames (after a reapply) changes nothing
  assert.deepEqual(survivors(ids, 'm1', kept), kept);
  assert.ok(isSpanExcluded(ids, 'm1', t0 + 0.02, t1 - 0.02));
  assert.deepEqual(excludedSpans(ids).map((s) => [s.member, s.t0, s.t1]), [['m1', Math.round(t0 * 1000) / 1000, Math.round(t1 * 1000) / 1000]]);
  // same span twice is a no-op; a second span gets its own parked id
  assert.equal(withSpanExcluded(ids, 'm1', t0, t1), ids);
  const two = withSpanExcluded(ids, 'm1', times[30], times[35]);
  assert.equal(excludedSpans(two).length, 2);
  assert.equal(new Set(excludedSpans(two).map((s) => s.parkedId)).size, 2);
  // undo restores exactly the previous ids
  const back = withSpanRestored(two, excludedSpans(two)[1].parkedId);
  assert.deepEqual(back, ids);
  assert.deepEqual(withSpanRestored(ids, excludedSpans(ids)[0].parkedId), emptyIds());
});

test('exclude span keeps other decisions and does not mistake a plain ID-swap split for an excluded span', () => {
  const base = withSplit({ ...emptyIds(), rename: { m1: '지민' }, exclude: ['t40'], roleExempt: ['m3'] }, 'm2', 41.2, 'm6');
  assert.deepEqual(excludedSpans(base), []);
  const next = withSpanExcluded(base, 'm1', 5, 6);
  assert.deepEqual([next.rename, next.roleExempt, next.exclude.includes('t40')], [{ m1: '지민' }, ['m3'], true]);
  assert.deepEqual(withSpanRestored(next, excludedSpans(next)[0].parkedId), base);
  assert.equal(withSpanExcluded(base, 'm1', 6, 5), base, 'empty span ignored');
});

test('a second split of an already re-labelled id now chains (m2 -> m6 at 10, m6 -> m7 at 30)', () => {
  let ids = withSplit(emptyIds(), 'm2', 10, 'm6');
  ids = withSplit(ids, 'm6', 30, 'm7');
  assert.deepEqual([5, 20, 35].map((t) => resolveId('m2', t, ids).id), ['m2', 'm6', 'm7']);
});

test('top spans: (1 - minConfidence) x duration decides, decided spans give up their slot, groups follow the best span', () => {
  const analysis = makeDemoAnalysis();
  const [a, b, c] = analysis.members;
  const rows = idSpanRows(
    [
      span(a.id, 1, 1.5, 'crossing', 0.4), // 0.3
      span(a.id, 5, 7, 'long-gap', 0.1), // 1.8  (long and unsure)
      span(b.id, 2, 2.2, 'ambiguous-stitch', 0.05), // 0.19
      span(b.id, 9, 11, 'crossing', 0.3), // 1.4
      span(c.id, 3, 3.4, 'crossing', 0.45), // 0.22
      span(c.id, 12, 12.3, 'crossing', 0.2), // 0.24
      span(c.id, 14, 14.5, 'crossing', 0.35), // 0.325
    ],
    analysis.members,
    emptyIds(),
  );
  assert.ok(idSpanPriority(rows.find((r) => r.t0 === 5)!) > idSpanPriority(rows.find((r) => r.t0 === 9)!));
  const { top, rest } = prioritizeIdSpans(rows, 3);
  assert.deepEqual(top.map((r) => r.t0), [5, 9, 14], 'three most important, in time order');
  assert.equal(top.length + rest.length, rows.length);
  assert.deepEqual(rest.map((r) => r.t0), [1, 2, 3, 12]);
  // a decided span stops competing for a slot
  const decided = new Set([rows.find((r) => r.t0 === 5)!.key]);
  assert.ok(!prioritizeIdSpans(rows, 3, decided).top.some((r) => r.t0 === 5));
  assert.ok(prioritizeIdSpans(rows, 3, decided).rest.some((r) => r.t0 === 5), 'but it is still listed under "more"');
  // groups: member with the single most important span first, rows by time inside
  const groups = groupIdSpansByMember(top);
  assert.deepEqual(groups.map((g) => g.memberId), [a.id, b.id, c.id]);
  assert.deepEqual(groups[0].rows.map((r) => r.t0), [5]);
});
