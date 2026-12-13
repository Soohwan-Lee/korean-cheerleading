import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseMotionLib, type MotionFrame, type MotionLibrary, type MotionMove, type RoutinePose } from '@kc/shared-domain';
import { barPickKey, flipBarPick, defaultMemberNames, generateSongRoutine, planPhrases } from '@kc/gen';
import { applyPhraseLabels } from '@kc/gen';
import { barInfos, countViews, legsText, flipOverride, keepFixed, nextCandidate, pinnedOf, runLengthLabel, sourceText, toggleFixed } from '../src/lib/create/phrases.ts';
import { bakeBar, clearBarLocks, locksOf, setPose, toggleCountLock, withDirectLocks, type LockMap } from '../src/lib/create/edit.ts';

const fixture = parseMotionLib(JSON.parse(readFileSync(new URL('../../../packages/shared-domain/test/fixtures/motion-lib.min.json', import.meta.url), 'utf8')));
const hold = (pose: string): MotionFrame => fixture.moves.find((m) => m.pose === pose)!.snippets[0].kp[12];

function phrase(id: string, poses: string[], clip: string): MotionMove {
  const beats = poses.length;
  const kp: MotionFrame[] = [];
  for (let i = 0; i <= beats * 12; i++) kp.push(hold(poses[Math.min(beats - 1, Math.max(0, Math.round(i / 12 - 0.25)))]));
  return {
    id, label: id, pose: null, kind: 'phrase', beats, mirrorOf: null,
    snippets: [{ id: `${clip}:m1:${id}`, clipId: clip, member: 'm1', t0: 12.34, t1: 15, quality: 0.85, snapAt: 0.25, labels: poses as RoutinePose[], legs: 'mixed', legsByBeat: poses.map(() => 'stand'), changes: 2, agree: 2, weakBeats: [], kp }],
  };
}
const names = ['neutral', 'high-v', 't', 'dagger', 'diagonal-left', 'diagonal-right'];
const library: MotionLibrary = {
  ...fixture,
  moves: [
    ...fixture.moves,
    ...names.map((a, i) => phrase(`p${i}`, [a, a, names[(i + 1) % 6], names[(i + 1) % 6], names[(i + 2) % 6], names[(i + 2) % 6], a, a], `c${i}`)),
  ],
};

function setup(bars = 6) {
  const counts = Array.from({ length: bars * 8 }, (_, i) => ({ t: 1 + i * 0.4, bar: Math.floor(i / 8), count: (i % 8) + 1 }));
  const sr = generateSongRoutine({ bpm: 150, counts }, { seed: 'u', members: defaultMemberNames(6), title: 't' });
  const infos = barInfos(sr.routine, null, {});
  return { sr, infos };
}

test('runLengthLabel folds equal neighbours and uses the Korean pose names', () => {
  assert.equal(runLengthLabel(['high-v', 'high-v', 't', 'high-v']), '하이 V×2 → T 자세 → 하이 V');
  assert.equal(runLengthLabel(['neutral']), '기본 자세');
});

test('sourceText shows clip, member and start time', () => {
  assert.equal(sourceText({ clipId: 'abc', member: 'm3', t0: 55.91 }), 'abc · m3 · 55.9초');
});

test('barInfos blocks 8-counts with hand-edited poses and keeps sections', () => {
  const { sr } = setup(4);
  const locks: LockMap = toggleCountLock({}, 2, 'upper', 3);
  const infos = barInfos(sr.routine, [0.1, 0.2, 0.3, 0.4], locks);
  assert.equal(infos.length, 4);
  assert.deepEqual(infos.map((i) => i.blocked), [false, false, true, false]);
  assert.ok(infos[3].energy >= 0 && infos[3].energy <= 1);
});

test('nextCandidate walks the ranked list, keeps the lock, and a flip survives it', () => {
  const { infos } = setup(5);
  const plan = planPhrases(library, infos, { seed: 'u' });
  const auto = barPickKey(plan.bars[2]!.pick);
  let o = nextCandidate(library, infos, {}, 2, 'u', false);
  assert.notEqual(barPickKey(o[2].pick), auto);
  assert.equal(o[2].alt, 1);
  const first = barPickKey(o[2].pick);
  o = nextCandidate(library, infos, o, 2, 'u', false);
  assert.equal(o[2].alt, 2);
  assert.notEqual(barPickKey(o[2].pick), first);
  assert.notEqual(barPickKey(o[2].pick), auto);
  // fixing keeps the pick; regenerate-all keeps only fixed cards
  o = toggleFixed(o, 2, o[2].pick);
  const other = nextCandidate(library, infos, o, 3, 'u', false);
  assert.deepEqual(Object.keys(keepFixed(other)), ['2']);
  assert.equal(nextCandidate(library, infos, o, 2, 'u', false)[2].locked, true);
  // the plan honours the overrides
  const pinned = planPhrases(library, infos, { seed: 'u', pinned: pinnedOf(o) });
  assert.equal(barPickKey(pinned.bars[2]!.pick), barPickKey(o[2].pick));
  assert.equal(pinned.bars[2]!.origin, 'pinned');
});

test('flipOverride mirrors the card and toggles back', () => {
  const { infos } = setup(3);
  const plan = planPhrases(library, infos, { seed: 'f' });
  const cur = plan.bars[1]!.pick;
  const once = flipOverride({}, 1, cur);
  assert.notEqual(barPickKey(once[1].pick), barPickKey(cur));
  assert.equal(barPickKey(flipOverride(once, 1, cur)[1].pick), barPickKey(cur));
  assert.equal(once[1].locked, false);
});

test('countViews gives each count of a real-phrase bar its recorded frame, pose and leg class (mirrored when flipped)', () => {
  const { infos } = setup(4);
  const plan = planPhrases(library, infos, { seed: 'u' });
  const views = countViews(plan, library)!;
  assert.equal(views.length, 4);
  const bp = plan.bars[1]!;
  const row = views[1]!;
  assert.equal(row.length, 8);
  row.forEach((v, c) => {
    assert.ok(v, `count ${c + 1}`);
    assert.equal(v!.frame.length, 17);
    assert.equal(v!.pose, bp.slots.find((sl) => c >= sl.offset && c < sl.offset + sl.beats)!.labels[c - bp.slots.find((sl) => c >= sl.offset && c < sl.offset + sl.beats)!.offset]);
  });
  assert.equal(countViews(null, library), null);
  // a flipped pick mirrors the frame
  const flipped = planPhrases(library, infos, { seed: 'u', pinned: { 1: flipBarPick(bp.pick) } });
  const fv = countViews(flipped, library)![1]!;
  assert.notDeepEqual(fv[0]!.frame, row[0]!.frame);
});

test('legsText names the lower-body class, unknown stays a dash', () => {
  assert.equal(legsText('stand'), '서기');
  assert.equal(legsText('step-L'), '좌스텝');
  assert.equal(legsText(null), '—');
});

test('barInfos blocks directly edited 8-counts too', () => {
  const { sr } = setup(4);
  const infos = barInfos(sr.routine, null, {}, new Set([1]));
  assert.deepEqual(infos.map((i) => i.blocked), [false, true, false, false]);
});

const toggleFlagLock = (l: LockMap): LockMap => ({ ...l, 1: { ...locksOf(l, 1), pattern: true } });

test('editing a phrase bar: bakeBar keeps what was shown, only the edited count changes, and reverting clears the locks', () => {
  const { sr, infos } = setup(4);
  const plan = planPhrases(library, infos, { seed: 'u' });
  const shown = applyPhraseLabels(sr.routine, plan);
  assert.notDeepEqual(shown.bars[1].upper, sr.routine.bars[1].upper, 'phrase labels differ from the generated poses');
  const baked = bakeBar(sr.routine, shown, 1);
  assert.deepEqual(baked.bars[1].upper, shown.bars[1].upper);
  assert.deepEqual(baked.bars[1].lower, shown.bars[1].lower);
  assert.deepEqual(baked.bars[0], sr.routine.bars[0], 'other bars untouched');
  const edited = setPose(baked, {}, 1, 3, 'dagger', false);
  assert.equal(edited.routine.bars[1].upper[2], 'dagger');
  assert.deepEqual(edited.routine.bars[1].upper.filter((_, i) => i !== 2), shown.bars[1].upper.filter((_, i) => i !== 2));
  assert.deepEqual(locksOf(edited.locks, 1).upper, [3]);
  // blocked -> the plan leaves that bar alone and the baked poses stay
  const blocked = barInfos(edited.routine, null, edited.locks, new Set([1]));
  const plan2 = planPhrases(library, blocked, { seed: 'u' });
  assert.equal(plan2.bars[1], null);
  assert.deepEqual(applyPhraseLabels(edited.routine, plan2).bars[1].upper, edited.routine.bars[1].upper);
  // regenerate keeps it like a whole-bar lock; revert drops the count locks
  assert.equal(locksOf(withDirectLocks({}, [1]), 1).bar, true);
  const back = clearBarLocks(toggleFlagLock(edited.locks), 1);
  assert.deepEqual(locksOf(back, 1).upper, []);
  assert.equal(locksOf(back, 1).pattern, true, 'pattern / formation / whole-bar locks are not touched by the revert');
});
