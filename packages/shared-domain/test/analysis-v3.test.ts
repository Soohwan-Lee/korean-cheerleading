import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  AnalysisParseError,
  applyHomography,
  emptyIds,
  homographyFromPoints,
  makeDemoAnalysis,
  parseAnalysisV3,
  parseIdsV1,
} from '../src/index.ts';

const fixture: unknown = JSON.parse(readFileSync(new URL('./fixtures/analysis-v3.min.json', import.meta.url), 'utf8'));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

test('parses the minimal fixture and round-trips through JSON', () => {
  const parsed = parseAnalysisV3(fixture);
  assert.equal(parsed.members.length, 3);
  assert.ok(parsed.frames.length >= 20, 'about 2 seconds of frames');
  assert.ok(parsed.frames.at(-1)!.t >= 2);
  assert.equal(parsed.frames[0].people[2].floor, null);
  assert.equal(parsed.judgements.windows[3].members.m3.abstain, 'occluded');
  assert.equal(parsed.judgements.windows[3].members.m3.total, null);
  assert.deepEqual(parseAnalysisV3(JSON.parse(JSON.stringify(parsed))), parsed);
});

test('rejects malformed analyses with a readable JSON path', () => {
  const cases: [string, (a: any) => void, RegExp][] = [
    ['wrong schema', (a) => { a.schema = 'kc-analysis-v2'; }, /schema/],
    ['NaN number', (a) => { a.audio.bpm = Number.NaN; }, /audio\.bpm/],
    ['null (not NaN) is not a bpm', (a) => { a.audio.bpm = null; }, /audio\.bpm/],
    ['short keypoint list', (a) => { a.frames[2].people[0].kp.pop(); }, /frames\[2\]\.people\[0\]\.kp/],
    ['bad keypoint triple', (a) => { a.frames[0].people[0].kp[4] = [0.1, 0.2]; }, /kp\[4\]/],
    ['unknown grade', (a) => { a.judgements.windows[0].team.grade = 'SUPER'; }, /team\.grade/],
    ['unknown member in window', (a) => { a.judgements.windows[0].members.zz = a.judgements.windows[0].members.m1; }, /members\.zz/],
    ['duplicate member', (a) => { a.members[1].id = 'm1'; }, /duplicate member id/],
    ['unsorted frames', (a) => { a.frames[3].t = -1; }, /sorted/],
    ['bad count', (a) => { a.audio.counts[0].count = 9; }, /counts\[0\]\.count/],
    ['bad abstain', (a) => { a.judgements.windows[3].members.m3.abstain = 'sleepy'; }, /abstain/],
    ['floor point mismatch', (a) => { a.floor.stagePoints.pop(); }, /floor/],
  ];
  for (const [name, mutate, pattern] of cases) {
    const bad: any = clone(fixture);
    mutate(bad);
    assert.throws(() => parseAnalysisV3(bad), (error: unknown) => error instanceof AnalysisParseError && pattern.test(error.message), name);
  }
  assert.throws(() => parseAnalysisV3(null), AnalysisParseError);
  assert.throws(() => parseAnalysisV3([]), AnalysisParseError);
});

test('accepts a null floor calibration and missing optional fields', () => {
  const a: any = clone(fixture);
  a.floor = null;
  delete a.audio.sections;
  delete a.source.title;
  const parsed = parseAnalysisV3(a);
  assert.equal(parsed.floor, null);
  assert.equal(parsed.audio.sections, undefined);
});

test('demo generator is deterministic and valid', () => {
  const a = makeDemoAnalysis();
  const b = makeDemoAnalysis();
  assert.deepEqual(a, b);
  assert.deepEqual(parseAnalysisV3(JSON.parse(JSON.stringify(a))), a);
  assert.equal(a.members.length, 5);
  assert.ok(a.source.duration >= 20 && a.source.duration < 22);
  assert.ok(Math.abs(a.audio.bpm - 158) < 1e-9);
  assert.equal(a.events.waves.length, 1);
  assert.equal(a.events.transitions.length, 1);
  assert.ok(a.floor);
  assert.ok(a.frames.every((f) => f.people.every((p) => p.floor !== null)));
  const grades = new Set(a.judgements.windows.map((w) => w.team.grade));
  assert.ok(grades.has('PERFECT') && grades.has('GREAT'), 'varied team grades');
  const memberGrades = new Set(a.judgements.windows.flatMap((w) => Object.values(w.members).map((m) => m.grade)));
  for (const g of ['PERFECT', 'GREAT', 'GOOD', 'MISS']) assert.ok(memberGrades.has(g as never), `member grade ${g} present`);
  assert.ok(a.judgements.windows.some((w) => w.pattern === 'wave'));
  assert.ok(a.judgements.windows.some((w) => w.pattern === 'transition'));
  assert.ok(a.frames.some((f) => f.people.some((p) => /^t\d+$/.test(p.id))), 'has an unassigned tracklet');
  assert.equal(Object.values(a.summary.gradeCounts).reduce((x, y) => x + y, 0), a.judgements.windows.filter((w) => w.team.grade).length);
  assert.equal(typeof a.summary.bestBar, 'number');
});

test('different seeds give different data', () => {
  assert.notDeepEqual(makeDemoAnalysis({ seed: 1 }).judgements.windows[5], makeDemoAnalysis({ seed: 2 }).judgements.windows[5]);
});

test('kc-ids-v1 parser fills defaults and validates', () => {
  assert.deepEqual(parseIdsV1(emptyIds()), emptyIds());
  const ids = parseIdsV1({ schema: 'kc-ids-v1', merge: [['t17', 'm3']], rename: { m3: '지민' }, split: [{ id: 'm2', at: 41.2, newId: 'm6' }], exclude: ['t40'] });
  assert.deepEqual(ids.merge, [['t17', 'm3']]);
  assert.equal(ids.rename.m3, '지민');
  assert.equal(parseIdsV1({ schema: 'kc-ids-v1' }).exclude.length, 0);
  assert.throws(() => parseIdsV1({ schema: 'nope' }), AnalysisParseError);
  assert.throws(() => parseIdsV1({ schema: 'kc-ids-v1', merge: [['t17']] }), /merge\[0\]/);
  assert.throws(() => parseIdsV1({ schema: 'kc-ids-v1', split: [{ id: 'm1', at: 'x', newId: 'm9' }] }), /split\[0\]\.at/);
});

test('homography maps the four calibration corners and is invertible', () => {
  const stage: [number, number][] = [[-4, 0], [4, 0], [4, 5], [-4, 5]];
  const image: [number, number][] = [[0.02, 0.97], [0.98, 0.97], [0.8, 0.5], [0.2, 0.5]];
  const h = homographyFromPoints(stage, image)!;
  stage.forEach(([x, y], i) => {
    const [u, v] = applyHomography(h, x, y)!;
    assert.ok(Math.abs(u - image[i][0]) < 1e-9 && Math.abs(v - image[i][1]) < 1e-9);
  });
  const inv = homographyFromPoints(image, stage)!;
  const [u, v] = applyHomography(h, 1.5, 2.5)!;
  const [x, y] = applyHomography(inv, u, v)!;
  assert.ok(Math.abs(x - 1.5) < 1e-6 && Math.abs(y - 2.5) < 1e-6);
  assert.equal(homographyFromPoints([[0, 0], [1, 1], [2, 2], [3, 3]], image), null);
});

test('events.roleExempt (additive): parsed with evidence, optional evidence, strict status', () => {
  const a = clone(fixture) as any;
  assert.equal(parseAnalysisV3(a).events.roleExempt, undefined, 'absent stays absent');
  a.events.roleExempt = [
    { member: 'm3', status: 'suggested', frac: 0.576, othersMedian: 0.204, windows: 205, excludedFrac: 0.507, medianErrDeg: 24.6, othersMedianErrDeg: 19.8 },
    { member: 'm1', status: 'confirmed' },
  ];
  const parsed = parseAnalysisV3(a);
  assert.deepEqual(parsed.events.roleExempt?.[0], { member: 'm3', status: 'suggested', frac: 0.576, othersMedian: 0.204, windows: 205, excludedFrac: 0.507, medianErrDeg: 24.6, othersMedianErrDeg: 19.8 });
  assert.equal(parsed.events.roleExempt?.[1].frac, null);
  assert.deepEqual(parseAnalysisV3(JSON.parse(JSON.stringify(parsed))), parsed);
  a.events.roleExempt[0].status = 'maybe';
  assert.throws(() => parseAnalysisV3(a), /events\.roleExempt\[0\]\.status/);
});

test('identity confidence (additive): events.idUncertain, window members[*].idConfidence, people[*].idConfidence', () => {
  const a = clone(fixture) as any;
  const base = parseAnalysisV3(a);
  assert.equal(base.events.idUncertain, undefined, 'absent stays absent');
  assert.equal('idConfidence' in base.frames[0].people[0], false);
  assert.equal('idConfidence' in base.judgements.windows[0].members.m1, false);
  a.events.idUncertain = [{ member: 'm1', t0: 1.5, t1: 2.5, reason: 'ambiguous-stitch', minConfidence: 0.35 }];
  a.frames[2].people[0].idConfidence = 0.35;
  a.judgements.windows[0].members.m1.idConfidence = 0.92;
  const parsed = parseAnalysisV3(a);
  assert.deepEqual(parsed.events.idUncertain, [{ member: 'm1', t0: 1.5, t1: 2.5, reason: 'ambiguous-stitch', minConfidence: 0.35 }]);
  assert.equal(parsed.frames[2].people[0].idConfidence, 0.35);
  assert.equal(parsed.judgements.windows[0].members.m1.idConfidence, 0.92);
  assert.deepEqual(parseAnalysisV3(JSON.parse(JSON.stringify(parsed))), parsed);
  a.events.idUncertain[0].t1 = 1.5;
  assert.throws(() => parseAnalysisV3(a), /events\.idUncertain\[0\]\.t1/);
  a.events.idUncertain[0].t1 = 2.5;
  a.frames[2].people[0].idConfidence = 'low';
  assert.throws(() => parseAnalysisV3(a), /people\[0\]\.idConfidence/);
});

test('kc-ids-v1 roleExempt / roleInclude survive parsing (they used to be dropped) and stay absent when absent', () => {
  const ids = parseIdsV1({ schema: 'kc-ids-v1', roleExempt: ['m6'], roleInclude: ['m2'] });
  assert.deepEqual(ids.roleExempt, ['m6']);
  assert.deepEqual(ids.roleInclude, ['m2']);
  assert.equal('roleExempt' in parseIdsV1({ schema: 'kc-ids-v1' }), false);
  assert.deepEqual(parseIdsV1(JSON.parse(JSON.stringify(ids))), ids);
  assert.throws(() => parseIdsV1({ schema: 'kc-ids-v1', roleExempt: [''] }), /roleExempt\[0\]/);
  assert.throws(() => parseIdsV1({ schema: 'kc-ids-v1', roleInclude: 'm1' }), /roleInclude/);
});

test('summary.coverage is optional and strictly validated when present', () => {
  const base = parseAnalysisV3(fixture);
  assert.equal('coverage' in base.summary, false);
  const a: any = clone(fixture);
  a.summary.coverage = { judged: 12, total: 40, arm: 10, ratio: 0.3, sufficient: true };
  const parsed = parseAnalysisV3(a);
  assert.deepEqual(parsed.summary.coverage, { judged: 12, total: 40, arm: 10, ratio: 0.3, sufficient: true });
  assert.deepEqual(parseAnalysisV3(JSON.parse(JSON.stringify(parsed))), parsed);

  a.summary.coverage.sufficient = 1;
  assert.throws(() => parseAnalysisV3(a), /summary\.coverage\.sufficient/);
});
