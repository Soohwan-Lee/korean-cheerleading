import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyIds, makeDemoAnalysis, type IdUncertainSpan } from '@kc/shared-domain';
import { activeIdSpans, idReasonText, idSpanMembers, idSpanRows, isIdUncertain } from '../src/lib/analysis/id-uncertain.ts';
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
