import assert from 'node:assert/strict';
import test from 'node:test';
import { generateSongRoutine, defaultMemberNames } from '@kc/gen';
import { estimateBeats } from '../src/lib/create/estimate.ts';
import { peaksPerSlice } from '../src/lib/create/decode.ts';
import { regenerateBar, restoreLocked, setPose, setStep, toggleCountLock, toggleFlag, locksOf, type LockMap } from '../src/lib/create/edit.ts';
import { parseBeats, slugify, isValidSongId } from '../src/lib/server/songs-core.ts';

function clickTrack(bpm: number, offset: number, seconds: number, sr = 22050): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sr));
  const period = 60 / bpm;
  for (let t = offset; t < seconds; t += period) {
    const start = Math.floor(t * sr);
    // accent every 8th click so the count-1 guess has something to find
    const gain = Math.round((t - offset) / period) % 8 === 0 ? 1 : 0.6;
    for (let i = 0; i < 400 && start + i < out.length; i++) out[start + i] = gain * Math.sin(i * 0.9) * Math.exp(-i / 90);
  }
  return out;
}

test('estimateBeats recovers tempo and phase of a click track', () => {
  const sr = 22050;
  const audio = estimateBeats(clickTrack(150, 0.37, 30, sr), sr);
  assert.ok(audio);
  assert.ok(Math.abs(audio.bpm - 150) < 2, `bpm ${audio.bpm}`);
  const first = audio.counts.find((c) => c.count === 1)!;
  const nearest = Math.round((first.t - 0.37) / 0.4) * 0.4 + 0.37;
  assert.ok(Math.abs(first.t - nearest) < 0.03, `phase ${first.t} vs ${nearest}`);
  assert.equal(audio.counts[0].count, 1);
  assert.equal(estimateBeats(new Float32Array(1000), sr), null);
});

test('peaksPerSlice normalises to the loudest slice', () => {
  const samples = new Float32Array(400);
  samples[10] = 0.2;
  samples[210] = 0.8;
  assert.deepEqual(peaksPerSlice(samples, 100, [0, 2], 4).map((p) => Math.round(p * 100) / 100), [0.25, 1]);
});

const grid = (bars = 8) => {
  const counts = [];
  for (let k = 0; k < bars * 8; k++) counts.push({ t: 1 + k * 0.38, bar: Math.floor(k / 8), count: (k % 8) + 1 });
  return { bpm: 158, counts };
};
const energy = [0.1, 0.2, 0.3, 0.9, 0.95, 0.3, 0.9, 0.92];
const make = (seed: string) => generateSongRoutine(grid(), { title: 't', energy, seed, members: defaultMemberNames(6) }).routine;

test('manual edits lock the count and propagate to bars sharing the motif', () => {
  const routine = make('a');
  const chorus = routine.bars.findIndex((b) => b.motifId === 'M1');
  const twin = routine.bars.findIndex((b, i) => i > chorus && b.motifId === 'M1');
  assert.ok(chorus >= 0 && twin > chorus);
  const edited = setPose(routine, {}, chorus, 3, 'touchdown');
  assert.equal(edited.routine.bars[chorus].upper[2], 'touchdown');
  assert.equal(edited.routine.bars[twin].upper[2], 'touchdown');
  assert.deepEqual(locksOf(edited.locks, chorus).upper, [3]);
  const solo = setPose(routine, {}, chorus, 3, 'touchdown', false);
  assert.equal(solo.routine.bars[twin].upper[2], routine.bars[twin].upper[2]);
  const step = setStep(routine, {}, 0, 2, 'jump');
  assert.equal(step.routine.bars[0].lower[1], 'jump');
  assert.deepEqual(locksOf(step.locks, 0).lower, [2]);
});

test('regenerating one bar keeps locked counts and does not touch other bars', () => {
  const routine = make('b');
  let locks: LockMap = toggleCountLock({}, 1, 'upper', 2);
  locks = toggleCountLock(locks, 1, 'upper', 5);
  locks = toggleFlag(locks, 1, 'formation');
  const next = regenerateBar(routine, locks, 1, 'again', 'beginner');
  assert.equal(next.bars[1].upper[1], routine.bars[1].upper[1]);
  assert.equal(next.bars[1].upper[4], routine.bars[1].upper[4]);
  assert.equal(next.bars[1].formation, routine.bars[1].formation);
  assert.notDeepEqual(next.bars[1].upper, routine.bars[1].upper);
  for (const i of [0, 2, 5]) assert.deepEqual(next.bars[i], routine.bars[i]);
  assert.equal(regenerateBar(routine, toggleFlag({}, 1, 'bar'), 1, 'x', 'beginner'), routine);
});

test('restoreLocked puts locked counts, flags and whole bars back after a full regenerate', () => {
  const old = make('c');
  const fresh = make('d');
  let locks: LockMap = toggleCountLock({}, 2, 'upper', 4);
  locks = toggleFlag(locks, 3, 'bar');
  locks = toggleFlag(locks, 4, 'pattern');
  const restored = restoreLocked(fresh, old, locks);
  assert.equal(restored.bars[2].upper[3], old.bars[2].upper[3]);
  assert.deepEqual(restored.bars[3], old.bars[3]);
  assert.equal(restored.bars[4].pattern, old.bars[4].pattern);
  assert.equal(restoreLocked(fresh, null, locks), fresh);
  // changing the head-count keeps locked counts too
  const bigger = generateSongRoutine(grid(), { title: 't', energy, seed: 'd', members: defaultMemberNames(12) }).routine;
  const kept = restoreLocked(bigger, old, locks);
  assert.equal(kept.bars[2].upper[3], old.bars[2].upper[3]);
  assert.equal(kept.members.length, 12);
});

test('beats.json parsing and song ids reject bad input', () => {
  const ok = parseBeats({ bpm: 120, beats: [1, 2], counts: [{ t: 1, bar: 0, count: 1 }], sections: [{ start: 0, end: 1, label: 'A' }] });
  assert.equal(ok.counts.length, 1);
  assert.throws(() => parseBeats({ bpm: 0, beats: [], counts: [] }), /bpm/);
  assert.throws(() => parseBeats({ bpm: 120, beats: [], counts: [{ t: 1, bar: 0, count: 9 }] }), /counts\[0\]/);
  assert.equal(slugify('푸른함성 (Live).mp3'.replace('.mp3', '')), '푸른함성-live');
  assert.equal(isValidSongId('푸른함성'), true);
  assert.equal(isValidSongId('../etc'), false);
});

test('fitBpm recovers the tempo from beat times and refuses drifting or short grids', async () => {
  const { fitBpm } = await import('../src/lib/create/grid.ts');
  const period = 60 / 157;
  const beats = Array.from({ length: 64 }, (_, i) => 3.1 + i * period + (i % 3 === 0 ? 0.004 : -0.002));
  assert.ok(Math.abs((fitBpm(beats) ?? 0) - 157) < 0.1);
  assert.equal(fitBpm(beats.slice(0, 8)), null);
  assert.equal(fitBpm(beats.map((t, i) => (i > 32 ? t + 0.3 : t))), null);
});
