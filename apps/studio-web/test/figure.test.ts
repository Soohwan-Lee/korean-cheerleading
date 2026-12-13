import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyIds, makeDemoAnalysis, mirrorMotionFrame, type MotionFrame } from '@kc/shared-domain';
import { figureAt, groupTarget, limbDistance, medoid, referenceTarget, toTorsoFrame } from '../src/lib/analysis/figure.ts';

const demo = makeDemoAnalysis({ memberCount: 5, duration: 10 });
const times = Float64Array.from(demo.frames, (f) => f.t);
const ids = emptyIds();

/** a front-facing standing frame in torso units with the left arm (joints 5, 7, 9) at the given direction */
function frame(leftArmDeg: number, rightArmDeg = 90): MotionFrame {
  const f: MotionFrame = Array.from({ length: 17 }, () => [0, 0, 1]);
  const set = (i: number, x: number, y: number) => (f[i] = [x, y, 1]);
  set(5, -0.4, 1);
  set(6, 0.4, 1);
  set(11, -0.2, 0);
  set(12, 0.2, 0);
  const arm = (s: number, e: number, w: number, deg: number) => {
    const sx = f[s][0];
    const sy = f[s][1];
    const r = (deg * Math.PI) / 180;
    set(e, sx + Math.cos(r) * 0.6, sy + Math.sin(r) * 0.6);
    set(w, sx + Math.cos(r) * 1.2, sy + Math.sin(r) * 1.2);
  };
  arm(5, 7, 9, leftArmDeg);
  arm(6, 8, 10, rightArmDeg);
  set(0, 0, 1.5);
  set(13, -0.2, -0.9);
  set(15, -0.2, -1.8);
  set(14, 0.2, -0.9);
  set(16, 0.2, -1.8);
  return f;
}

test('toTorsoFrame: hip-mid at the origin, torso length 1, y up, aspect ratio respected; hidden torso -> null', () => {
  const kp = Array.from({ length: 17 }, () => [0.5, 0.5, 0.9]);
  kp[5] = [0.4, 0.3, 0.9];
  kp[6] = [0.6, 0.3, 0.9];
  kp[11] = [0.45, 0.5, 0.9];
  kp[12] = [0.55, 0.5, 0.9];
  const f = toTorsoFrame(kp, 1000, 500)!;
  // shoulders are 0.2 * 500 = 100 px above the hips: torso = 100 px
  assert.ok(Math.abs((f[5][1] + f[6][1]) / 2 - 1) < 1e-9);
  assert.ok(Math.abs(f[11][1]) < 1e-9 && Math.abs(f[11][0] + f[12][0]) < 1e-9);
  assert.ok(Math.abs(f[12][0] - 0.5) < 1e-9, 'half the hip width (0.1 * 1000 px) over a 100 px torso');
  kp[5] = [0.4, 0.3, 0.1];
  assert.equal(toTorsoFrame(kp, 1000, 500), null);
  assert.equal(toTorsoFrame(kp.slice(0, 5), 1000, 500), null);
});

test('figureAt finds the member at the nearest sample and honours the maximum gap', () => {
  const t = times[40];
  const id = demo.members[1].id;
  const f = figureAt(demo, times, ids, id, t + 0.01)!;
  assert.ok(f && f.id === id && f.frame.length === 17);
  assert.ok(Math.abs(f.t - t) < 0.04);
  assert.equal(figureAt(demo, times, ids, id, 500), null);
  assert.equal(figureAt(demo, times, ids, 'nobody', t), null);
  // a limb with a keypoint below the confidence threshold cannot be shown
  assert.equal(figureAt({ ...demo, frames: demo.frames.map((fr) => ({ ...fr, people: fr.people.map((p) => ({ ...p, kp: p.kp.map((k, i) => (i === 9 ? [k[0], k[1], 0.05] : k)) })) })) }, times, ids, id, t, ['lArm']), null);
});

test('limbDistance is the mean angle between the segments of the chosen limbs only', () => {
  const a = frame(90);
  const b = frame(60);
  assert.ok(Math.abs(limbDistance(a, b, ['lArm']) - 30) < 1e-6);
  assert.equal(limbDistance(a, b, ['rArm']), 0);
  assert.ok(Math.abs(limbDistance(a, b, ['lArm', 'rArm']) - 15) < 1e-6);
});

test('medoid: the most typical dancer stands for the group, ties and tiny groups are fine', () => {
  const mk = (id: string, deg: number) => ({ id, frame: frame(deg), t: 1 });
  const pick = medoid([mk('a', 88), mk('b', 90), mk('c', 92), mk('e', 91), mk('d', 20)], ['lArm'])!;
  assert.equal(pick.id, 'b');
  assert.equal(pick.flipped, false);
  assert.equal(medoid([mk('solo', 10)], ['lArm'])!.id, 'solo');
  assert.equal(medoid([], ['lArm']), null);
  // mirror windows: a candidate that matches the member much better flipped is flipped
  const own = frame(60, 90);
  const mirrored = { id: 'm', frame: mirrorMotionFrame(own), t: 1 };
  const aligned = medoid([mirrored], ['lArm', 'rArm'], own)!;
  assert.equal(aligned.flipped, true);
  assert.ok(limbDistance(aligned.frame, own, ['lArm', 'rArm']) < 1e-6);
});

test('groupTarget never uses the member itself or excluded members; reference target uses the partner or the consensus', () => {
  const t = times[60];
  const own = demo.members[0].id;
  const exclude = new Set([own, demo.members[1].id]);
  const target = groupTarget(demo, times, ids, t, ['lArm', 'rArm'], null, { exclude, mirror: false })!;
  assert.ok(target && !exclude.has(target.id));
  const all = new Set(demo.members.map((m) => m.id));
  assert.equal(groupTarget(demo, times, ids, t, ['lArm'], null, { exclude: all, mirror: false }), null);
  const partner = demo.members[3].id;
  const viaPartner = referenceTarget(demo, times, t, ['lArm'], { refMembers: [], partner }, false)!;
  assert.equal(viaPartner.id, partner);
  const viaConsensus = referenceTarget(demo, times, t, ['lArm'], { refMembers: [demo.members[2].id, demo.members[4].id], partner: null }, false)!;
  assert.ok([demo.members[2].id, demo.members[4].id].includes(viaConsensus.id));
  const flippedRef = referenceTarget(demo, times, t, ['lArm'], { refMembers: [], partner }, true)!;
  assert.equal(flippedRef.flipped, true);
  assert.ok(Math.abs(flippedRef.frame[5][0] + viaPartner.frame[6][0]) < 1e-9, 'the left shoulder of the mirror is the old right one, mirrored');
});
