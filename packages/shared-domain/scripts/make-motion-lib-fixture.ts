/**
 * Writes the tiny SYNTHETIC `kc-motion-lib-v1` fixture used by tests (poses built from the 16-pose angle table,
 * not from real people):
 *
 *   node --experimental-strip-types packages/shared-domain/scripts/make-motion-lib-fixture.ts
 */
import { writeFileSync } from 'node:fs';
import {
  POSE_ARM_ANGLES,
  parseMotionLib,
  snapEaseOut,
  interpolateAngleDeg,
  type MotionFrame,
  type MotionLibrary,
  type MotionMove,
  type RoutinePose,
} from '../src/index.ts';

const STEPS = 12;
const rad = (deg: number) => (deg * Math.PI) / 180;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

interface Arms { lu: number; lf: number; ru: number; rf: number }

/** Frontal skeleton in torso units (hip mid = origin, y up). `l*` = viewer-left arm, which is COCO "right_*". */
function frame(arms: Arms, sway: number): MotionFrame {
  const sh = 0.4;
  const hip = 0.26;
  const up = 0.62;
  const fore = 0.5;
  const lS: [number, number] = [-sh + sway, 1];
  const rS: [number, number] = [sh + sway, 1];
  const end = (s: [number, number], deg: number, len: number): [number, number] => [s[0] + Math.cos(rad(deg)) * len, s[1] + Math.sin(rad(deg)) * len];
  const lE = end(lS, arms.lu, up);
  const rE = end(rS, arms.ru, up);
  const lW = end(lE, arms.lf, fore);
  const rW = end(rE, arms.rf, fore);
  const kp = (p: [number, number]) => [r3(p[0]), r3(p[1]), 0.95] as [number, number, number];
  const j: Record<string, [number, number]> = {
    nose: [sway, 1.42], leye: [-0.07 + sway, 1.47], reye: [0.07 + sway, 1.47], lear: [-0.15 + sway, 1.44], rear: [0.15 + sway, 1.44],
    lS, rS, lE, rE, lW, rW,
    lH: [-hip, 0], rH: [hip, 0], lK: [-hip - 0.02, -0.9], rK: [hip + 0.02, -0.9], lA: [-hip - 0.03, -1.78], rA: [hip + 0.03, -1.78],
  };
  // COCO order; viewer-left joints are the performer's right (COCO right_*)
  return [
    kp(j.nose), kp(j.reye), kp(j.leye), kp(j.rear), kp(j.lear),
    kp(j.rS), kp(j.lS), kp(j.rE), kp(j.lE), kp(j.rW), kp(j.lW),
    kp(j.rH), kp(j.lH), kp(j.rK), kp(j.lK), kp(j.rA), kp(j.lA),
  ];
}

const anglesOf = (pose: RoutinePose): Arms => {
  const a = POSE_ARM_ANGLES[pose];
  return { lu: a.leftUpper, lf: a.leftForearm, ru: a.rightUpper, rf: a.rightForearm };
};

function snippet(pose: RoutinePose, variant: number): MotionMove['snippets'][number] {
  const from = anglesOf('neutral');
  const to = anglesOf(pose);
  const snapAt = variant === 0 ? 0.25 : 0.33;
  const frames: MotionFrame[] = [];
  for (let f = 0; f <= STEPS; f++) {
    const s = snapEaseOut(Math.min(1, f / (snapAt * STEPS)));
    const mix = (a: number, b: number) => a + interpolateAngleDeg(a, b, s) - a;
    const arms: Arms = { lu: mix(from.lu, to.lu), lf: mix(from.lf, to.lf), ru: mix(from.ru, to.ru), rf: mix(from.rf, to.rf) };
    frames.push(frame(arms, 0.01 * Math.sin((f + variant) * 0.8)));
  }
  return {
    id: `fixture:${pose}:${variant}`,
    clipId: 'fixture',
    member: `m${variant + 1}`,
    t0: variant * 10,
    t1: variant * 10 + 0.38,
    quality: variant === 0 ? 0.9 : 0.7,
    snapAt,
    kp: frames,
  };
}

const pairs: Record<string, string> = { 'diagonal-left': 'diagonal-right', 'diagonal-right': 'diagonal-left' };
const LABEL: Partial<Record<RoutinePose, string>> = { 'high-v': '하이 V', t: 'T 자세', dagger: '대거', neutral: '기본 자세', 'diagonal-left': '왼쪽 대각', 'diagonal-right': '오른쪽 대각' };
const poses: RoutinePose[] = ['neutral', 'high-v', 't', 'dagger', 'diagonal-left', 'diagonal-right'];

const moves: MotionMove[] = poses.map((pose) => ({
  id: `${pose}-hold`,
  label: LABEL[pose] ?? pose,
  pose,
  kind: 'hold',
  beats: 1,
  mirrorOf: pairs[pose] ? `${pairs[pose]}-hold` : null,
  snippets: [snippet(pose, 0), snippet(pose, 1)],
}));

const lib: MotionLibrary = {
  schema: 'kc-motion-lib-v1',
  createdAt: '2026-12-13T00:00:00Z',
  stepsPerBeat: STEPS,
  sources: [{ clipId: 'fixture', title: 'synthetic fixture (not real people)', bpm: 150 }],
  moves,
  transitions: [
    { from: 'neutral-hold', to: 'high-v-hold', count: 5 },
    { from: 'high-v-hold', to: 't-hold', count: 4 },
    { from: 't-hold', to: 'dagger-hold', count: 3 },
  ],
};
parseMotionLib(lib);
const out = new URL('../test/fixtures/motion-lib.min.json', import.meta.url);
writeFileSync(out, JSON.stringify(lib));
console.log(`wrote ${out.pathname} (${moves.length} moves)`);
