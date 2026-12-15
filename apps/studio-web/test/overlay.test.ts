import assert from 'node:assert/strict';
import test from 'node:test';
import { makeDemoAnalysis, emptyIds, type AnalysisFrame, type FramePerson } from '@kc/shared-domain';
import { backingSize, containRect, hitTestBoxes, toNormalized, toScreen } from '../src/lib/overlay/geometry.ts';
import { GRADE_COLORS, GRADE_PAINT, MEMBER_PALETTE, memberColorAt, withMemberPalette, gradeColor, gradeFromScore, scoreColor, withAlpha, worseGrade } from '../src/lib/overlay/grades.ts';
import { interpolatePeople } from '../src/lib/overlay/interpolate.ts';
import { computeBars, findBestBar } from '../src/lib/analysis/bars.ts';
import { resolveId, withExclude, withMerge, withSplit, nextMemberId, memberName } from '../src/lib/analysis/ids.ts';
import { buildModel, windowAt, neighbourCountTime, liveRanking } from '../src/lib/analysis/model.ts';
import { describeIssue, worstMoments } from '../src/lib/analysis/drill.ts';
import { floorIndex } from '../src/lib/analysis/search.ts';
import { formatTime, formatBarCount } from '../src/lib/analysis/format.ts';
import { parseRange } from '../src/lib/server/range.ts';

const person = (id: string, x: number): FramePerson => ({
  id,
  kp: Array.from({ length: 17 }, (): [number, number, number] => [x, 0.5, 0.9]),
  box: [x - 0.1, 0.2, x + 0.1, 0.9],
  floor: [x * 10, 2],
  occluded: false,
});

test('containRect letterboxes and pillarboxes like object-fit: contain', () => {
  const sq = containRect(1000, 1000, 1920, 1080);
  assert.ok(Math.abs(sq.w - 1000) < 1e-9 && Math.abs(sq.h - 562.5) < 1e-9 && Math.abs(sq.y - 218.75) < 1e-9 && Math.abs(sq.x) < 1e-9);
  const tall = containRect(500, 1000, 1920, 1080);
  assert.ok(Math.abs(tall.w - 500) < 1e-9);
  const wide = containRect(2000, 500, 1920, 1080);
  assert.ok(Math.abs(wide.h - 500) < 1e-9 && Math.abs(wide.w - 888.888) < 0.01 && Math.abs(wide.x - (2000 - wide.w) / 2) < 1e-9);
  assert.deepEqual(containRect(0, 100, 10, 10), { x: 0, y: 0, w: 0, h: 0 });
});

test('toScreen / toNormalized are inverse and respect the letterbox offset', () => {
  const r = containRect(1000, 800, 1920, 1080);
  const [px, py] = toScreen(r, 0.25, 0.75);
  assert.ok(Math.abs(px - (r.x + 0.25 * r.w)) < 1e-9);
  const [nx, ny] = toNormalized(r, px, py);
  assert.ok(Math.abs(nx - 0.25) < 1e-9 && Math.abs(ny - 0.75) < 1e-9);
  assert.deepEqual(toNormalized({ x: 0, y: 0, w: 0, h: 0 }, 5, 5), [0, 0]);
});

test('backingSize honours devicePixelRatio and never returns zero', () => {
  assert.deepEqual(backingSize(400.4, 300, 2), [801, 600]);
  assert.deepEqual(backingSize(0, 0, 0), [1, 1]);
});

test('hitTestBoxes prefers the smallest containing box', () => {
  const items = [{ id: 'big', box: [0, 0, 1, 1] as const }, { id: 'small', box: [0.4, 0.4, 0.6, 0.9] as const }];
  assert.equal(hitTestBoxes(items, 0.5, 0.5)?.id, 'small');
  assert.equal(hitTestBoxes(items, 0.1, 0.1)?.id, 'big');
  assert.equal(hitTestBoxes(items, 2, 2), null);
});

test('grade colours and thresholds', () => {
  assert.equal(GRADE_COLORS.PERFECT, '#13795B');
  assert.notEqual(GRADE_PAINT.PERFECT, GRADE_COLORS.PERFECT);
  assert.equal(memberColorAt(0), MEMBER_PALETTE[0]);
  assert.equal(memberColorAt(MEMBER_PALETTE.length), MEMBER_PALETTE[0]);
  assert.deepEqual(withMemberPalette({ members: [{ color: '#000000' }, { color: '#000000' }] }).members.map((m) => m.color), [MEMBER_PALETTE[0], MEMBER_PALETTE[1]]);
  assert.equal(gradeColor('MISS'), GRADE_COLORS.MISS);
  assert.notEqual(gradeColor(null), GRADE_COLORS.PERFECT);
  assert.equal(gradeFromScore(95), 'PERFECT');
  assert.equal(gradeFromScore(89.9), 'GREAT');
  assert.equal(gradeFromScore(60), 'GOOD');
  assert.equal(gradeFromScore(10), 'MISS');
  assert.equal(gradeFromScore(null), null);
  assert.equal(scoreColor(95), GRADE_COLORS.PERFECT);
  assert.equal(worseGrade('GREAT', 'MISS'), 'MISS');
  assert.equal(worseGrade(null, 'GOOD'), 'GOOD');
  assert.equal(withAlpha('#3CCB7F', 0.5), 'rgba(60,203,127,0.5)');
});

test('floorIndex binary search', () => {
  const t = [0, 1, 2, 3];
  assert.equal(floorIndex(t, -1), -1);
  assert.equal(floorIndex(t, 0), 0);
  assert.equal(floorIndex(t, 2.5), 2);
  assert.equal(floorIndex(t, 99), 3);
});

test('interpolatePeople blends matching ids and holds people missing from the next frame', () => {
  const frames: AnalysisFrame[] = [
    { t: 0, people: [person('m1', 0.2), person('m2', 0.6)] },
    { t: 0.1, people: [person('m1', 0.4)] },
    { t: 5, people: [person('m1', 0.9)] },
  ];
  const times = frames.map((f) => f.t);
  const mid = interpolatePeople(frames, times, 0.05);
  assert.equal(mid.length, 2);
  const m1 = mid.find((p) => p.id === 'm1')!;
  assert.ok(Math.abs(m1.kp[0][0] - 0.3) < 1e-9);
  assert.ok(Math.abs(m1.alpha - 0.5) < 1e-9);
  assert.ok(Math.abs(m1.floor![0] - 3) < 1e-9);
  assert.ok(Math.abs(mid.find((p) => p.id === 'm2')!.kp[0][0] - 0.6) < 1e-9);
  // Big gap -> no blending across it, nothing drawn once it is clearly stale.
  assert.equal(interpolatePeople(frames, times, 2).length, 0);
  assert.equal(interpolatePeople(frames, times, 0.1 + 0.2).length, 1, 'holds the last sample briefly across a gap');
  assert.equal(interpolatePeople(frames, times, 0.1 + 0.7).length, 0);
  assert.equal(interpolatePeople([], [], 1).length, 0);
  assert.equal(interpolatePeople(frames, times, 5.2).length, 1);
});

test('best bar ignores stubs and ties go to the earliest bar', () => {
  const a = makeDemoAnalysis();
  const bars = computeBars(a.judgements.windows);
  assert.ok(bars.length >= 6);
  const best = findBestBar(bars);
  assert.equal(typeof best, 'number');
  const full = bars.filter((b) => b.scored >= 12 && b.mean !== null);
  assert.equal(best, full.reduce((x, y) => (y.mean! > x.mean! + 1e-9 ? y : x)).bar);
  const synthetic = [
    { bar: 0, t0: 0, t1: 1, mean: 90, scored: 16, windows: 16 },
    { bar: 1, t0: 1, t1: 2, mean: 99, scored: 3, windows: 3 },
    { bar: 2, t0: 2, t1: 3, mean: 90, scored: 16, windows: 16 },
  ];
  assert.equal(findBestBar(synthetic), 0);
  assert.equal(findBestBar([]), null);
});

test('ids overrides: split -> merge -> exclude', () => {
  let ids = emptyIds();
  ids = withMerge(ids, 't17', 'm3');
  assert.deepEqual(resolveId('t17', 1, ids), { id: 'm3', excluded: false });
  ids = withExclude(ids, 't40', true);
  assert.equal(resolveId('t40', 0, ids).excluded, true);
  ids = withExclude(ids, 't40', false);
  assert.equal(resolveId('t40', 0, ids).excluded, false);
  ids = withSplit(ids, 'm2', 10, 'm6');
  assert.equal(resolveId('m2', 9.9, ids).id, 'm2');
  assert.equal(resolveId('m2', 10, ids).id, 'm6');
  assert.equal(nextMemberId(['m1', 'm5', 't3']), 'm6');
  assert.equal(memberName({ id: 'm1', name: null, label: '1' }, ids), '1번');
  assert.equal(memberName({ id: 'm1', name: '가', label: '1' }, { ...ids, rename: { m1: '나' } }), '나');
  // merge cycles terminate
  const cyc = { ...emptyIds(), merge: [['a', 'b'], ['b', 'a']] as [string, string][] };
  assert.ok(['a', 'b'].includes(resolveId('a', 0, cyc).id));
});

test('model: window lookup, live ranking, count navigation, combo', () => {
  const a = makeDemoAnalysis();
  const model = buildModel(a);
  assert.equal(windowAt(model, 0.1), -1);
  const w0 = a.judgements.windows[0];
  assert.equal(windowAt(model, w0.t0 + 0.01), 0);
  assert.equal(windowAt(model, a.judgements.windows[10].t0 + 0.001), 10);
  const rank = liveRanking(model, 40);
  assert.equal(rank.length, 5);
  assert.ok(rank[0].score! >= rank[4].score!);
  assert.equal(neighbourCountTime(model, 0.4, 1), a.audio.counts[0].t);
  assert.equal(neighbourCountTime(model, a.audio.counts[3].t, -1), a.audio.counts[2].t);
  assert.equal(neighbourCountTime(model, a.audio.counts[0].t, -1), null);
  assert.ok(model.combo[0] >= 1);
  assert.equal(model.bestBar, a.summary.bestBar);
});

test('drill cards: worst moments are separated and describe arm / timing errors', () => {
  const model = buildModel(makeDemoAnalysis());
  const cards = worstMoments(model, 'm4');
  assert.equal(cards.length, 3);
  assert.ok(cards[0].total <= cards[1].total && cards[1].total <= cards[2].total);
  for (let i = 1; i < cards.length; i++) assert.ok(Math.abs(cards[i].t - cards[0].t) >= 1.0 || Math.abs(cards[i].t - cards[1].t) >= 1.0);
  assert.match(cards[0].where, /^\d+마디 \d+카운트$/);
  const w = model.windows.find((x) => x.members.m4?.timingErrSec && x.members.m4.timingErrSec > 0.1 && x.members.m4.armErrDeg! < -15)!;
  assert.ok(w, 'designed m4 slip exists');
  const text = describeIssue(model, w.members.m4);
  assert.match(text, /팔 \d+° 낮음/);
  assert.match(text, /초 늦음/);
});

test('formatting helpers', () => {
  assert.equal(formatTime(75.34), '1:15.3');
  assert.equal(formatTime(5.04, 0), '0:05');
  assert.equal(formatBarCount(2, 5), '3마디 5카운트');
});

test('parseRange handles open, bounded, suffix and invalid ranges', () => {
  assert.deepEqual(parseRange(null, 100), { kind: 'full' });
  assert.deepEqual(parseRange('bytes=0-9', 100), { kind: 'partial', start: 0, end: 9 });
  assert.deepEqual(parseRange('bytes=90-', 100), { kind: 'partial', start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', 100), { kind: 'partial', start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=50-500', 100), { kind: 'partial', start: 50, end: 99 });
  assert.deepEqual(parseRange('bytes=100-', 100), { kind: 'unsatisfiable' });
  assert.deepEqual(parseRange('bytes=9-3', 100), { kind: 'unsatisfiable' });
  assert.deepEqual(parseRange('bytes=0-1,5-6', 100), { kind: 'full' });
  assert.deepEqual(parseRange('items=0-1', 100), { kind: 'full' });
});
