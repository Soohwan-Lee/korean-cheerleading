import assert from 'node:assert/strict';
import test from 'node:test';
import type { OverlayJointName, OverlayPoint } from '../src/lib/sheet/overlay.ts';
import {
  GREEN_ARM_MAX_DIFF_DEG,
  MIN_BONE_RATIO,
  armAgreesWithShape,
  armBoneRatios,
  armToPhoto,
  extractArm,
  ghostArm,
  isJudgeableShape,
  overlayConfidence,
  pickReference,
  toPhoto,
  wristArrow,
  type OverlayReason,
} from '../src/lib/sheet/ghost-arm.ts';

const JOINTS: readonly OverlayJointName[] = [
  'nose',
  'l_shoulder',
  'r_shoulder',
  'l_elbow',
  'r_elbow',
  'l_wrist',
  'r_wrist',
  'l_middle_tip',
  'r_middle_tip',
  'l_hip',
  'r_hip',
];

function close(a: number, b: number, eps = 1e-6) {
  assert.ok(Math.abs(a - b) <= eps, `expected ${a} ≈ ${b} (diff ${Math.abs(a - b)})`);
}

function closePt(a: readonly [number, number], b: readonly [number, number], eps = 1e-6) {
  close(a[0], b[0], eps);
  close(a[1], b[1], eps);
}

/** Builds normalised overlay points from source-pixel positions. */
function fromPx(
  px: Partial<Record<OverlayJointName, [number, number] | null>>,
  video: { width: number; height: number },
): OverlayPoint[] {
  return JOINTS.map((j) => {
    const p = px[j];
    return p ? [p[0] / video.width, p[1] / video.height] : null;
  });
}

function makeBodyPx(cx: number, cy: number, scale = 1): Record<string, [number, number]> {
  const s = scale;
  return {
    nose: [cx, cy - 30 * s],
    l_shoulder: [cx + 25 * s, cy],
    r_shoulder: [cx - 25 * s, cy],
    l_elbow: [cx + 65 * s, cy - 10 * s],
    r_elbow: [cx - 55 * s, cy + 30 * s],
    l_wrist: [cx + 105 * s, cy - 20 * s],
    r_wrist: [cx - 45 * s, cy + 70 * s],
    l_middle_tip: [cx + 120 * s, cy - 24 * s],
    r_middle_tip: [cx - 40 * s, cy + 84 * s],
    l_hip: [cx + 18 * s, cy + 100 * s],
    r_hip: [cx - 18 * s, cy + 100 * s],
  };
}

test('identical poses produce right == me in source pixels', () => {
  const video = { width: 1920, height: 1080 };
  const body = makeBodyPx(600, 400, 1);
  const pts = fromPx(body, video);

  const res = ghostArm(pts, pts, 'L', JOINTS, video);
  assert.ok(res);
  closePt(res.right.shoulder, res.me.shoulder);
  closePt(res.right.elbow, res.me.elbow);
  closePt(res.right.wrist, res.me.wrist);
  assert.ok(res.me.tip && res.right.tip);
  closePt(res.right.tip, res.me.tip);
});

test('a reference twice as large produces the same directions at half length, attached to my shoulder', () => {
  const video = { width: 1920, height: 1080 };
  const mePx = makeBodyPx(400, 500, 1);
  // Reference is twice as large (torso 200 px vs 100 px -> scale s = 0.5) and holds left arm straight up
  const refPx = makeBodyPx(1200, 500, 2);
  refPx.l_elbow = [refPx.l_shoulder[0], refPx.l_shoulder[1] - 80]; // 80 px up -> 40 px up at s=0.5
  refPx.l_wrist = [refPx.l_elbow[0], refPx.l_elbow[1] - 70]; // 70 px up -> 35 px up at s=0.5
  refPx.l_middle_tip = [refPx.l_wrist[0] + 10, refPx.l_wrist[1] - 20]; // (+10, -20) -> (+5, -10)

  const res = ghostArm(fromPx(mePx, video), fromPx(refPx, video), 'L', JOINTS, video);
  assert.ok(res);
  closePt(res.right.shoulder, mePx.l_shoulder);
  closePt(res.right.elbow, [mePx.l_shoulder[0], mePx.l_shoulder[1] - 40]);
  closePt(res.right.wrist, [mePx.l_shoulder[0], mePx.l_shoulder[1] - 75]);
  assert.ok(res.right.tip);
  closePt(res.right.tip, [mePx.l_shoulder[0] + 5, mePx.l_shoulder[1] - 85]);
});

test('non-square video uses source pixels rather than normalised coordinates for scale and vectors', () => {
  // 2000 x 1000 (2:1 aspect ratio).
  // Compare two bodies with the same 100 px torso length: me standing upright (vertical 100 px),
  // ref tilted 90 deg horizontally (horizontal 100 px). In normalised units their torso lengths
  // differ by 2x (0.10 vs 0.05), but in source pixels both are 100 px so s MUST be 1.0!
  const video = { width: 2000, height: 1000 };
  const mePx: Record<string, [number, number]> = {
    l_shoulder: [520, 400],
    r_shoulder: [480, 400],
    l_hip: [520, 500],
    r_hip: [480, 500],
    l_elbow: [560, 400],
    l_wrist: [600, 400],
  };
  const refPx: Record<string, [number, number]> = {
    l_shoulder: [1200, 380],
    r_shoulder: [1200, 420],
    l_hip: [1300, 380],
    r_hip: [1300, 420],
    l_elbow: [1200, 330], // 50 px up
    l_wrist: [1250, 330], // 50 px right
  };

  const res = ghostArm(fromPx(mePx, video), fromPx(refPx, video), 'L', JOINTS, video);
  assert.ok(res);
  closePt(res.right.shoulder, [520, 400]);
  closePt(res.right.elbow, [520, 350]);
  closePt(res.right.wrist, [570, 350]);
  assert.equal(res.right.tip, undefined);
});

test('picks L vs R side independently and omits optional tip when absent', () => {
  const video = { width: 1280, height: 720 };
  const mePx = makeBodyPx(300, 300, 1);
  const refPx = makeBodyPx(800, 300, 1);
  // Make ref L go up, ref R go down-left
  refPx.l_elbow = [refPx.l_shoulder[0], refPx.l_shoulder[1] - 40];
  refPx.l_wrist = [refPx.l_elbow[0], refPx.l_elbow[1] - 40];
  refPx.r_elbow = [refPx.r_shoulder[0] - 30, refPx.r_shoulder[1] + 20];
  refPx.r_wrist = [refPx.r_elbow[0] - 30, refPx.r_elbow[1] + 20];
  const refNoTip = { ...refPx, r_middle_tip: null };

  const resL = ghostArm(fromPx(mePx, video), fromPx(refNoTip, video), 'L', JOINTS, video);
  const resR = ghostArm(fromPx(mePx, video), fromPx(refNoTip, video), 'R', JOINTS, video);
  assert.ok(resL && resR);

  closePt(resL.me.shoulder, mePx.l_shoulder);
  closePt(resL.right.wrist, [mePx.l_shoulder[0], mePx.l_shoulder[1] - 80]);
  assert.ok(resL.right.tip);

  closePt(resR.me.shoulder, mePx.r_shoulder);
  closePt(resR.right.wrist, [mePx.r_shoulder[0] - 60, mePx.r_shoulder[1] + 40]);
  assert.equal(resR.right.tip, undefined);
});

test('falls back to shoulder width when hips are missing and returns null on missing joints or out-of-range scale', () => {
  const video = { width: 1920, height: 1080 };
  const mePx = makeBodyPx(400, 500, 1);
  const refPx = makeBodyPx(900, 500, 1.5);

  // Drop hips -> falls back to shoulder width ratio (50 / 75 = 2/3)
  const meNoHips = { ...mePx, l_hip: null, r_hip: null };
  const fallbackRes = ghostArm(fromPx(meNoHips, video), fromPx(refPx, video), 'L', JOINTS, video);
  assert.ok(fallbackRes);
  closePt(fallbackRes.right.elbow, mePx.l_elbow);

  // Missing required arm joint -> null
  assert.equal(ghostArm(fromPx({ ...mePx, l_wrist: null }, video), fromPx(refPx, video), 'L', JOINTS, video), null);
  assert.equal(ghostArm(fromPx(mePx, video), fromPx({ ...refPx, l_elbow: null }, video), 'L', JOINTS, video), null);

  // Neither torso nor both shoulders available -> null
  assert.equal(
    ghostArm(fromPx({ ...mePx, l_hip: null, r_shoulder: null }, video), fromPx(refPx, video), 'L', JOINTS, video),
    null,
  );

  // Scale outside 0.5..2 -> null (ref 2.5x larger -> s = 0.4; ref 0.4x -> s = 2.5)
  assert.equal(ghostArm(fromPx(mePx, video), fromPx(makeBodyPx(900, 500, 2.5), video), 'L', JOINTS, video), null);
  assert.equal(ghostArm(fromPx(mePx, video), fromPx(makeBodyPx(900, 500, 0.4), video), 'L', JOINTS, video), null);
});

test('toPhoto and armToPhoto map source pixels into cropped and scaled photo pixels', () => {
  const crop = { x: 100, y: 200, width: 150, height: 300 };
  const out = { width: 240, height: 480 };

  closePt(toPhoto([100, 200], crop, out), [0, 0]);
  closePt(toPhoto([250, 500], crop, out), [240, 480]);
  closePt(toPhoto([175, 350], crop, out), [120, 240]);

  const mapped = armToPhoto(
    { shoulder: [175, 275], elbow: [200, 350], wrist: [225, 425], tip: [235, 440] },
    crop,
    out,
  );
  closePt(mapped.shoulder, [120, 120]);
  closePt(mapped.elbow, [160, 240]);
  closePt(mapped.wrist, [200, 360]);
  assert.ok(mapped.tip);
  closePt(mapped.tip, [216, 384]);
});

test('armBoneRatios takes a high quantile of bone/torso ratios, skipping glitches and sparse sides', () => {
  const video = { width: 1920, height: 1080 };
  const frames: (OverlayPoint[] | null)[] = [];
  // torso 100 px; left upper arm 60 px straight out, foreshortened to 30 px in half the frames
  for (let i = 0; i < 40; i++) {
    const b = makeBodyPx(600, 400, 1);
    const upper = i % 2 === 0 ? 60 : 30;
    b.l_elbow = [b.l_shoulder[0] + upper, b.l_shoulder[1]];
    b.l_wrist = [b.l_elbow[0] + 50, b.l_elbow[1]];
    frames.push(fromPx(b, video));
  }
  // a glitch frame (upper arm 3x torso) and a frame without hips are ignored
  const glitch = makeBodyPx(600, 400, 1);
  glitch.l_elbow = [glitch.l_shoulder[0] + 300, glitch.l_shoulder[1]];
  frames.push(fromPx(glitch, video));
  frames.push(fromPx({ ...makeBodyPx(600, 400, 1), l_hip: null, r_hip: null }, video));
  frames.push(null);
  // right arm visible in too few frames -> null
  const withoutRight = frames.map((pts) => (pts ? pts.map((p, j) => (['r_elbow', 'r_wrist', 'r_middle_tip'].includes(JOINTS[j]!) ? null : p)) : pts));
  withoutRight[0] = frames[0]!;

  const bones = armBoneRatios(withoutRight, JOINTS, video);
  assert.ok(bones.L);
  close(bones.L.upper, 0.6);
  close(bones.L.fore, 0.5);
  assert.equal(bones.R, null);
});

test('with bones each segment keeps the reference direction and foreshortening at my own bone length', () => {
  const video = { width: 1920, height: 1080 };
  const mePx = makeBodyPx(400, 500, 1); // torso 100 px
  const refPx = makeBodyPx(1200, 500, 1); // torso 100 px
  // reference upper arm points straight up at full length (70 px), forearm foreshortened to half (25 of 50 px)
  refPx.l_elbow = [refPx.l_shoulder[0], refPx.l_shoulder[1] - 70];
  refPx.l_wrist = [refPx.l_elbow[0] + 25, refPx.l_elbow[1]];
  delete (refPx as Partial<typeof refPx>).l_middle_tip;
  const bones = {
    me: { L: { upper: 0.6, fore: 0.4 }, R: null }, // my arm: 60 px upper, 40 px fore
    ref: { L: { upper: 0.7, fore: 0.5 }, R: null },
  };
  const res = ghostArm(fromPx(mePx, video), fromPx(refPx, video), 'L', JOINTS, video, bones);
  assert.ok(res);
  closePt(res.right.elbow, [mePx.l_shoulder[0], mePx.l_shoulder[1] - 60], 1e-3);
  closePt(res.right.wrist, [mePx.l_shoulder[0] + 20, mePx.l_shoulder[1] - 60], 1e-3);
  assert.equal(res.right.tip, undefined);

  // missing bones for the side fall back to the whole-arm torso ratio (here 1)
  const fallback = ghostArm(fromPx(mePx, video), fromPx(refPx, video), 'L', JOINTS, video, { me: null, ref: bones.ref });
  assert.ok(fallback);
  closePt(fallback.right.elbow, [mePx.l_shoulder[0], mePx.l_shoulder[1] - 70], 1e-3);
});

test('armBoneRatios rejects persistently foreshortened sides below MIN_BONE_RATIO and keeps valid p90 amid foreshortened samples', () => {
  const video = { width: 1920, height: 1080 };
  const frames: OverlayPoint[][] = [];
  // 40 frames, torso = 100 px:
  // - L: 30 heavily foreshortened frames (15 px = 0.15) + 10 extended frames (60 px = 0.60, fore 50 px = 0.50) -> p90 recovers 0.60 / 0.50
  // - R: ALL 40 frames tiny/foreshortened (20 px = 0.20 < MIN_BONE_RATIO 0.30) -> null (forces torso-ratio fallback)
  for (let i = 0; i < 40; i++) {
    const b = makeBodyPx(600, 400, 1);
    const lUpper = i < 10 ? 60 : 15;
    const lFore = i < 10 ? 50 : 15;
    b.l_elbow = [b.l_shoulder[0] + lUpper, b.l_shoulder[1]];
    b.l_wrist = [b.l_elbow[0] + lFore, b.l_elbow[1]];
    b.r_elbow = [b.r_shoulder[0] - 20, b.r_shoulder[1]];
    b.r_wrist = [b.r_elbow[0] - 20, b.r_elbow[1]];
    frames.push(fromPx(b, video));
  }
  const bones = armBoneRatios(frames, JOINTS, video);
  assert.ok(bones.L);
  assert.ok(bones.L.upper >= MIN_BONE_RATIO);
  close(bones.L.upper, 0.6);
  close(bones.L.fore, 0.5);
  assert.equal(bones.R, null);
});

test('bones + tip handScale matches actual drawn forearm scale and clamps to [0.5, 2]', () => {
  const video = { width: 1920, height: 1080 };
  const mePx = makeBodyPx(400, 500, 1); // torso 100 px
  const refPx = makeBodyPx(1200, 500, 1); // torso 100 px

  // Case 1: ref forearm is LONGER than refFull (80 px vs refFull 40 px -> ratio 2.0, capped at 1.4x) ->
  // transferBone draws 1.4 * meFull (1.4 * 50 = 70 px), so actual forearm scale is 70 / 80 = 0.875.
  refPx.l_elbow = [refPx.l_shoulder[0], refPx.l_shoulder[1] - 50];
  refPx.l_wrist = [refPx.l_elbow[0] + 80, refPx.l_elbow[1]];
  refPx.l_middle_tip = [refPx.l_wrist[0] + 24, refPx.l_wrist[1]]; // hand vec = (+24, 0)
  const res1 = ghostArm(fromPx(mePx, video), fromPx(refPx, video), 'L', JOINTS, video, {
    me: { L: { upper: 0.6, fore: 0.5 }, R: null },
    ref: { L: { upper: 0.5, fore: 0.4 }, R: null },
  });
  assert.ok(res1 && res1.right.tip);
  // Forearm drawn length = 70 px -> handScale = 70 / 80 = 0.875 -> hand vec = 24 * 0.875 = 21 px
  close(res1.right.wrist[0] - res1.right.elbow[0], 70, 1e-4);
  close(res1.right.tip[0] - res1.right.wrist[0], 21, 1e-4);

  // Case 2: extreme ratio where raw |fore drawn| / |foreV| = 42 / 100 = 0.42 (< 0.5) -> handScale clamps to 0.5
  refPx.l_wrist = [refPx.l_elbow[0] + 100, refPx.l_elbow[1]];
  refPx.l_middle_tip = [refPx.l_wrist[0] + 20, refPx.l_wrist[1]];
  const resLow = ghostArm(fromPx(mePx, video), fromPx(refPx, video), 'L', JOINTS, video, {
    me: { L: { upper: 0.5, fore: 0.3 }, R: null },
    ref: { L: { upper: 0.5, fore: 0.4 }, R: null },
  });
  assert.ok(resLow && resLow.right.tip);
  // Raw forearm scale = 42 / 100 = 0.42 -> clamped to 0.5 -> tip offset = 20 * 0.5 = 10
  close(resLow.right.tip[0] - resLow.right.wrist[0], 10, 1e-4);

  // Case 3: extreme ratio where raw |fore drawn| / |foreV| = 1.4 / 0.35 = 4 (> 2) -> handScale clamps to 2
  refPx.l_wrist = [refPx.l_elbow[0] + 20, refPx.l_elbow[1]];
  refPx.l_middle_tip = [refPx.l_wrist[0] + 10, refPx.l_wrist[1]];
  const resHigh = ghostArm(fromPx(mePx, video), fromPx(refPx, video), 'L', JOINTS, video, {
    me: { L: { upper: 1.0, fore: 1.4 }, R: null },
    ref: { L: { upper: 0.5, fore: 0.35 }, R: null },
  });
  assert.ok(resHigh && resHigh.right.tip);
  close(resHigh.right.tip[0] - resHigh.right.wrist[0], 20, 1e-4);
});

test('M1: transferBone target length does not depend on the member\'s own current (wrong) arm length', () => {
  const video = { width: 1920, height: 1080 };
  const refPx = makeBodyPx(1200, 500, 1); // torso 100 px
  refPx.l_elbow = [refPx.l_shoulder[0], refPx.l_shoulder[1] - 75]; // > refFull (60 px), within 1.4x (84 px)
  refPx.l_wrist = [refPx.l_elbow[0], refPx.l_elbow[1] - 60]; // > refFull (50 px), within 1.4x (70 px)

  const meShort = makeBodyPx(400, 500, 1);
  meShort.l_elbow = [meShort.l_shoulder[0] + 10, meShort.l_shoulder[1]];
  meShort.l_wrist = [meShort.l_elbow[0] + 10, meShort.l_elbow[1]];

  const meLong = makeBodyPx(400, 500, 1);
  meLong.l_elbow = [meLong.l_shoulder[0] + 95, meLong.l_shoulder[1]];
  meLong.l_wrist = [meLong.l_elbow[0] + 90, meLong.l_elbow[1]];

  const bones = {
    me: { L: { upper: 0.6, fore: 0.5 }, R: null },
    ref: { L: { upper: 0.6, fore: 0.5 }, R: null },
  };
  const rShort = ghostArm(fromPx(meShort, video), fromPx(refPx, video), 'L', JOINTS, video, bones);
  const rLong = ghostArm(fromPx(meLong, video), fromPx(refPx, video), 'L', JOINTS, video, bones);
  assert.ok(rShort && rLong);
  closePt(rShort.right.elbow, rLong.right.elbow);
  closePt(rShort.right.wrist, rLong.right.wrist);
});

test('identical poses (me == ref) draw green == red even with bones and bent-over foreshortened torso', () => {
  const video = { width: 1920, height: 1080 };
  // Bent-over pose: torso is foreshortened to 75 px in 2D, while 2D upper arm (60 px) and forearm (50 px)
  // exceed typical p90 * torso (0.6*75 = 45 px, 0.5*75 = 37.5 px) by 1.33x (within the 1.4x allowance).
  const bent: Record<string, [number, number]> = {
    nose: [600, 380],
    l_shoulder: [625, 400],
    r_shoulder: [575, 400],
    l_hip: [620, 475],
    r_hip: [580, 475],
    l_elbow: [685, 400], // 60 px > 45 px (1.33x)
    l_wrist: [735, 400], // 50 px > 37.5 px (1.33x)
    l_middle_tip: [755, 400],
    r_elbow: [545, 420],
    r_wrist: [525, 440],
  };
  const pts = fromPx(bent, video);
  const sameBones = { L: { upper: 0.6, fore: 0.5 }, R: { upper: 0.6, fore: 0.5 } };
  const res = ghostArm(pts, pts, 'L', JOINTS, video, { me: sameBones, ref: sameBones });
  assert.ok(res);
  closePt(res.right.shoulder, res.me.shoulder);
  closePt(res.right.elbow, res.me.elbow);
  closePt(res.right.wrist, res.me.wrist);
  assert.ok(res.me.tip && res.right.tip);
  closePt(res.right.tip, res.me.tip);
});

test('extractArm supports timing-only rendering', () => {
  const video = { width: 1920, height: 1080 };
  const body = makeBodyPx(600, 400, 1);
  const arm = extractArm(fromPx(body, video), 'R', JOINTS, video);
  assert.ok(arm);
  closePt(arm.shoulder, body.r_shoulder);
  closePt(arm.wrist, body.r_wrist);
});

test('M2: wristArrow clips along its own true direction at the photo edge and omits arrows outside the rect', () => {
  const out = { width: 320, height: 480 };
  const mkArm = (wx: number, wy: number) => ({
    shoulder: [100, 100] as [number, number],
    elbow: [wx, wy] as [number, number],
    wrist: [wx, wy] as [number, number],
  });

  // Target wrist far outside top-right corner along exact 3:4 slope (dx=300, dy=-400)
  const clipped = wristArrow(mkArm(160, 240), mkArm(460, -160), out, 4);
  assert.ok(clipped);
  const [s, e] = clipped.shaft;
  // Clipped shaft direction must match the exact unclipped unit vector (0.6, -0.8) — no edge bending!
  const sdx = e[0] - s[0];
  const sdy = e[1] - s[1];
  const slen = Math.hypot(sdx, sdy);
  close(sdx / slen, 0.6, 1e-6);
  close(sdy / slen, -0.8, 1e-6);
  // Clipped endpoint lies inside the padded rect
  assert.ok(e[0] >= 4 - 1e-6 && e[0] <= out.width - 4 + 1e-6);
  assert.ok(e[1] >= 4 - 1e-6 && e[1] <= out.height - 4 + 1e-6);

  // Completely outside the photo rect -> null
  assert.equal(wristArrow(mkArm(-100, -100), mkArm(-20, -200), out, 4), null);
});

test('armAgreesWithShape verifies straight in-plane shapes and returns unknown for foreshortened, folded, or missing joints', () => {
  const video = { width: 1920, height: 1080 };
  const bodyWithArmAngle = (side: 'L' | 'R', elevDeg: number, armLen = 90) => {
    const b = makeBodyPx(600, 400, 1); // torso = 100 px
    const sh = side === 'L' ? b.l_shoulder : b.r_shoulder;
    const rad = (elevDeg * Math.PI) / 180;
    const dirX = side === 'L' ? 1 : -1;
    const dx = dirX * Math.cos(rad) * armLen;
    const dy = -Math.sin(rad) * armLen;
    const wr: [number, number] = [sh[0] + dx, sh[1] + dy];
    const el: [number, number] = [sh[0] + dx * 0.5, sh[1] + dy * 0.5];
    if (side === 'L') {
      b.l_elbow = el;
      b.l_wrist = wr;
    } else {
      b.r_elbow = el;
      b.r_wrist = wr;
    }
    return fromPx(b, video);
  };

  // Every straight in-plane shape agrees with itself and disagrees with the opposite
  const cases: [string, number, number][] = [
    ['up', 90, -45],
    ['high diagonal out', 45, -45],
    ['T side', 0, 90],
    ['low diagonal out', -45, 88],
    ['down', -90, 45],
  ];
  for (const [shape, matchDeg, oppositeDeg] of cases) {
    assert.equal(isJudgeableShape(shape), true);
    for (const side of ['L', 'R'] as const) {
      const ok = armAgreesWithShape(bodyWithArmAngle(side, matchDeg), JOINTS, video, side, shape);
      assert.equal(ok.verdict, 'agree', `${shape} ${side} agree`);
      assert.ok(ok.diffDeg !== null && ok.diffDeg < 1e-4, `${shape} ${side} diffDeg ~ 0`);
      const bad = armAgreesWithShape(bodyWithArmAngle(side, oppositeDeg), JOINTS, video, side, shape);
      assert.equal(bad.verdict, 'disagree', `${shape} ${side} disagree`);
      assert.ok(bad.diffDeg !== null && bad.diffDeg > 67.5, `${shape} ${side} diffDeg > 67.5`);
    }
  }

  // Exact boundary check: |elev - label| <= 45 -> agree; (45, 67.5] -> unknown; > 67.5 -> disagree
  const at45 = armAgreesWithShape(bodyWithArmAngle('R', 45), JOINTS, video, 'R', 'T side');
  assert.equal(at45.verdict, 'agree');
  close(at45.diffDeg!, 45, 1e-4);
  const at55 = armAgreesWithShape(bodyWithArmAngle('R', 55), JOINTS, video, 'R', 'T side');
  assert.equal(at55.verdict, 'unknown');
  close(at55.diffDeg!, 55, 1e-4);
  const at675 = armAgreesWithShape(bodyWithArmAngle('R', 67.5), JOINTS, video, 'R', 'T side');
  assert.equal(at675.verdict, 'unknown');
  close(at675.diffDeg!, 67.5, 1e-4);
  const at68 = armAgreesWithShape(bodyWithArmAngle('R', 68), JOINTS, video, 'R', 'T side');
  assert.equal(at68.verdict, 'disagree');
  close(at68.diffDeg!, 68, 1e-4);

  // Foreshortened arm (< 0.35 * torso = 35 px) -> unknown with diffDeg null even when elevation contradicts
  assert.deepEqual(armAgreesWithShape(bodyWithArmAngle('R', 90, 30), JOINTS, video, 'R', 'low diagonal out'), {
    verdict: 'unknown',
    diffDeg: null,
  });
  assert.equal(armAgreesWithShape(bodyWithArmAngle('R', 90, 36), JOINTS, video, 'R', 'low diagonal out').verdict, 'disagree');

  // Non-in-plane / folded / moving shapes -> unknown with diffDeg null
  for (const shape of ['hand on hip', 'fist at chest', 'over face', 'front', 'front high', 'across', 'moving', null, undefined]) {
    assert.equal(isJudgeableShape(shape), false);
    assert.deepEqual(armAgreesWithShape(bodyWithArmAngle('R', 90), JOINTS, video, 'R', shape), {
      verdict: 'unknown',
      diffDeg: null,
    });
  }

  // Missing shoulder, wrist, or hips -> unknown with diffDeg null
  const base = makeBodyPx(600, 400, 1);
  assert.deepEqual(armAgreesWithShape(fromPx({ ...base, r_wrist: null }, video), JOINTS, video, 'R', 'up'), {
    verdict: 'unknown',
    diffDeg: null,
  });
  assert.deepEqual(armAgreesWithShape(fromPx({ ...base, r_shoulder: null }, video), JOINTS, video, 'R', 'up'), {
    verdict: 'unknown',
    diffDeg: null,
  });
  assert.deepEqual(armAgreesWithShape(fromPx({ ...base, l_hip: null }, video), JOINTS, video, 'R', 'up'), {
    verdict: 'unknown',
    diffDeg: null,
  });
});

test('armAgreesWithShape uses outward shoulder sign, rejects crossing arms, handles back-facing, side-on, and bent elbows', () => {
  const video = { width: 1920, height: 1080 };

  // 1. Crossing arm across the chest vs 'T side' -> disagree (previously folded by Math.abs(dx)!)
  // Front-facing: l_shoulder is at +25 (viewer right), r_shoulder at -25 (viewer left).
  const crossL = makeBodyPx(600, 400, 1);
  crossL.l_elbow = [crossL.l_shoulder[0] - 45, crossL.l_shoulder[1]]; // pointing inward (viewer left)
  crossL.l_wrist = [crossL.l_shoulder[0] - 90, crossL.l_shoulder[1]];
  assert.equal(armAgreesWithShape(fromPx(crossL, video), JOINTS, video, 'L', 'T side').verdict, 'disagree');
  assert.equal(armAgreesWithShape(fromPx(crossL, video), JOINTS, video, 'L', 'high diagonal out').verdict, 'disagree');

  const crossR = makeBodyPx(600, 400, 1);
  crossR.r_elbow = [crossR.r_shoulder[0] + 45, crossR.r_shoulder[1]]; // pointing inward (viewer right)
  crossR.r_wrist = [crossR.r_shoulder[0] + 90, crossR.r_shoulder[1]];
  assert.equal(armAgreesWithShape(fromPx(crossR, video), JOINTS, video, 'R', 'T side').verdict, 'disagree');
  assert.equal(armAgreesWithShape(fromPx(crossR, video), JOINTS, video, 'R', 'low diagonal out').verdict, 'disagree');

  // 2. Back-facing dancer (l_shoulder on viewer left, r_shoulder on viewer right) still works
  const back = makeBodyPx(600, 400, 1);
  back.l_shoulder = [575, 400];
  back.r_shoulder = [625, 400];
  // Left arm extending outward (viewer left) -> T side agrees; crossing right -> disagrees
  back.l_elbow = [530, 400];
  back.l_wrist = [485, 400];
  // Right arm extending outward (viewer right) at +45 deg -> high diagonal out agrees
  back.r_elbow = [625 + 35, 400 - 35];
  back.r_wrist = [625 + 70, 400 - 70];
  assert.equal(armAgreesWithShape(fromPx(back, video), JOINTS, video, 'L', 'T side').verdict, 'agree');
  assert.equal(armAgreesWithShape(fromPx(back, video), JOINTS, video, 'R', 'high diagonal out').verdict, 'agree');
  // Back-facing left arm crossing inward (viewer right) -> disagrees with T side
  const backCross = { ...back, l_elbow: [620, 400] as [number, number], l_wrist: [665, 400] as [number, number] };
  assert.equal(armAgreesWithShape(fromPx(backCross, video), JOINTS, video, 'L', 'T side').verdict, 'disagree');

  // 3. Side-on (|lSh.x - rSh.x| < 0.15 * torso = 15 px) -> unknown
  const sideOn = makeBodyPx(600, 400, 1);
  sideOn.l_shoulder = [605, 400];
  sideOn.r_shoulder = [595, 400]; // span = 10 px < 15 px
  sideOn.l_elbow = [650, 400];
  sideOn.l_wrist = [695, 400];
  assert.deepEqual(armAgreesWithShape(fromPx(sideOn, video), JOINTS, video, 'L', 'T side'), {
    verdict: 'unknown',
    diffDeg: null,
  });

  // 4. Bent elbow (< 110 deg inner angle) -> unknown even when shoulder->wrist length >= 0.35 * torso
  const bent90 = makeBodyPx(600, 400, 1);
  bent90.l_elbow = [bent90.l_shoulder[0] + 50, bent90.l_shoulder[1]]; // right 50
  bent90.l_wrist = [bent90.l_elbow[0], bent90.l_elbow[1] - 50]; // up 50 -> inner angle 90 deg, armLen ~70.7 px
  assert.deepEqual(armAgreesWithShape(fromPx(bent90, video), JOINTS, video, 'L', 'high diagonal out'), {
    verdict: 'unknown',
    diffDeg: null,
  });
  assert.deepEqual(armAgreesWithShape(fromPx(bent90, video), JOINTS, video, 'L', 'down'), {
    verdict: 'unknown',
    diffDeg: null,
  });

  // Straight-enough elbow (e.g. 135 deg >= 110 deg) is still judged
  const slightBend = makeBodyPx(600, 400, 1);
  slightBend.l_elbow = [slightBend.l_shoulder[0] + 50, slightBend.l_shoulder[1]];
  slightBend.l_wrist = [slightBend.l_elbow[0] + 35, slightBend.l_elbow[1] - 35]; // inner angle 135 deg
  assert.equal(armAgreesWithShape(fromPx(slightBend, video), JOINTS, video, 'L', 'T side').verdict, 'agree');
  assert.equal(armAgreesWithShape(fromPx(slightBend, video), JOINTS, video, 'L', 'down').verdict, 'disagree');
});

test('overlayConfidence covers every reason and enforces the 30 deg diffDeg threshold', () => {
  const strongRef = { verdict: 'agree' as const, diffDeg: 18 };
  const okOwn = { verdict: 'agree' as const, diffDeg: 12 };

  // 1. drawn
  assert.deepEqual(
    overlayConfidence({ timing: false, target: 'T side', hasRef: true, refCheck: strongRef, ownCheck: okOwn }),
    { drawGreen: true, reason: 'drawn' },
  );
  // Own shape unknown (e.g. hand on hip or bent/foreshortened) does not contradict
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: strongRef,
      ownCheck: { verdict: 'unknown', diffDeg: null },
    }),
    { drawGreen: true, reason: 'drawn' },
  );
  assert.deepEqual(
    overlayConfidence({ timing: false, target: 'up', hasRef: true, refCheck: strongRef, ownCheck: null }),
    { drawGreen: true, reason: 'drawn' },
  );

  // 2. timing
  assert.deepEqual(
    overlayConfidence({ timing: true, target: 'T side', hasRef: true, refCheck: strongRef, ownCheck: okOwn }),
    { drawGreen: false, reason: 'timing' },
  );

  // 3. not-judgeable
  for (const target of ['hand on hip', 'over ear', 'over face', 'fist at chest', 'front', null, undefined]) {
    assert.deepEqual(
      overlayConfidence({ timing: false, target, hasRef: true, refCheck: strongRef, ownCheck: okOwn }),
      { drawGreen: false, reason: 'not-judgeable' },
    );
  }

  // 4. no-ref
  assert.deepEqual(
    overlayConfidence({ timing: false, target: 'T side', hasRef: false, refCheck: null, ownCheck: okOwn }),
    { drawGreen: false, reason: 'no-ref' },
  );

  // 5. ref-weak & exact 30 deg threshold
  assert.equal(GREEN_ARM_MAX_DIFF_DEG, 30);
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: { verdict: 'agree', diffDeg: 30 },
      ownCheck: okOwn,
    }),
    { drawGreen: true, reason: 'drawn' },
  );
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: { verdict: 'agree', diffDeg: 30.1 },
      ownCheck: okOwn,
    }),
    { drawGreen: false, reason: 'ref-weak' },
  );
  // Old 45 deg agree still picks the reference photo, but is too weak for the green arm
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: { verdict: 'agree', diffDeg: 45 },
      ownCheck: okOwn,
    }),
    { drawGreen: false, reason: 'ref-weak' },
  );
  // Unknown reference verdict picks the photo as fallback, never draws a green arm
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: { verdict: 'unknown', diffDeg: null },
      ownCheck: okOwn,
    }),
    { drawGreen: false, reason: 'ref-weak' },
  );
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: { verdict: 'agree', diffDeg: Number.NaN },
      ownCheck: okOwn,
    }),
    { drawGreen: false, reason: 'ref-weak' },
  );
  assert.deepEqual(
    overlayConfidence({ timing: false, target: 'T side', hasRef: true, refCheck: null, ownCheck: okOwn }),
    { drawGreen: false, reason: 'ref-weak' },
  );

  // 6. own-label-contradicts
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'low diagonal out',
      hasRef: true,
      refCheck: strongRef,
      ownCheck: { verdict: 'disagree', diffDeg: 90 },
    }),
    { drawGreen: false, reason: 'own-label-contradicts' },
  );

  // 6b. own-on-target: the member's 2D arm already sits on the target (within 30°), so no green arm;
  // a looser agreement (31°) still draws.
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: strongRef,
      ownCheck: okOwn,
      ownTargetCheck: { verdict: 'agree', diffDeg: 5 },
    }),
    { drawGreen: false, reason: 'own-on-target' },
  );
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: strongRef,
      ownCheck: okOwn,
      ownTargetCheck: { verdict: 'agree', diffDeg: 31 },
    }),
    { drawGreen: true, reason: 'drawn' },
  );

  // 7. transfer-failed
  assert.deepEqual(
    overlayConfidence({
      timing: false,
      target: 'T side',
      hasRef: true,
      refCheck: strongRef,
      ownCheck: okOwn,
      transferOk: false,
    }),
    { drawGreen: false, reason: 'transfer-failed' },
  );

  // End-to-end armAgreesWithShape -> overlayConfidence at 29 deg (drawn) vs 31 deg (ref-weak)
  const video = { width: 1920, height: 1080 };
  const armAt = (elevDeg: number) => {
    const b = makeBodyPx(600, 400, 1);
    const rad = (elevDeg * Math.PI) / 180;
    b.r_elbow = [b.r_shoulder[0] - Math.cos(rad) * 45, b.r_shoulder[1] - Math.sin(rad) * 45];
    b.r_wrist = [b.r_shoulder[0] - Math.cos(rad) * 90, b.r_shoulder[1] - Math.sin(rad) * 90];
    return fromPx(b, video);
  };
  const check29 = armAgreesWithShape(armAt(29), JOINTS, video, 'R', 'T side');
  const check31 = armAgreesWithShape(armAt(31), JOINTS, video, 'R', 'T side');
  assert.equal(check29.verdict, 'agree');
  assert.equal(check31.verdict, 'agree'); // still valid for reference photo selection
  assert.equal(
    overlayConfidence({ timing: false, target: 'T side', hasRef: true, refCheck: check29, ownCheck: null }).reason,
    'drawn',
  );
  assert.equal(
    overlayConfidence({ timing: false, target: 'T side', hasRef: true, refCheck: check31, ownCheck: null }).reason,
    'ref-weak',
  );

  // Exhaustive check that all 8 OverlayReason values were covered
  const seen = new Set<OverlayReason>([
    'drawn',
    'timing',
    'not-judgeable',
    'ref-weak',
    'own-label-contradicts',
    'own-on-target',
    'no-ref',
    'transfer-failed',
  ]);
  assert.equal(seen.size, 8);
});

test('pickReference prefers first agree over unknown, falls back to unknown, and marks all-disagree as rejected', () => {
  assert.deepEqual(
    pickReference(['1', '2', '3'], { '1': 'agree', '2': 'disagree', '3': 'agree' }),
    { member: '1', verdict: 'agree', rejected: false },
  );
  // Prefers agree over an earlier unknown
  assert.deepEqual(
    pickReference(['1', '2', '3'], { '1': 'unknown', '2': 'disagree', '3': 'agree' }),
    { member: '3', verdict: 'agree', rejected: false },
  );
  // Skips disagree and picks first unknown when no agree exists
  assert.deepEqual(
    pickReference(['1', '2', '3'], { '1': 'disagree', '2': 'unknown', '3': 'unknown' }),
    { member: '2', verdict: 'unknown', rejected: false },
  );
  // All disagree -> null + rejected: true
  assert.deepEqual(
    pickReference(['1', '2'], { '1': 'disagree', '2': 'disagree' }),
    { member: null, verdict: null, rejected: true },
  );
  // Mix of disagree and failed/missing meta -> still rejected: true
  assert.deepEqual(
    pickReference(['1', '2'], { '1': 'disagree', '2': null }),
    { member: null, verdict: null, rejected: true },
  );
  // Empty candidates or all missing -> null + rejected: false
  assert.deepEqual(pickReference([], {}), { member: null, verdict: null, rejected: false });
  assert.deepEqual(pickReference(['1'], { '1': null }), { member: null, verdict: null, rejected: false });
});

test('wristArrow uses photo-height minimum threshold and clamps arrowhead barbs to [9, 20] px', () => {
  const out = { width: 320, height: 480 };
  // minLen = max(28, 0.06 * 480) = 28.8 px
  const mkArm = (wx: number, wy: number, ex = wx, ey = wy) => ({
    shoulder: [100, 100] as [number, number],
    elbow: [ex, ey] as [number, number],
    wrist: [wx, wy] as [number, number],
  });

  // Below threshold (20 px < 28.8 px) -> null
  assert.equal(wristArrow(mkArm(100, 200), mkArm(120, 200), out), null);

  // Just above threshold (30 px), even with 0-length foreshortened forearm -> draws arrow with barb clamped to 9 px
  const shortArr = wristArrow(mkArm(100, 200), mkArm(130, 200), out);
  assert.ok(shortArr);
  const shortBarb = Math.hypot(
    shortArr.head[1][0] - shortArr.head[0][0],
    shortArr.head[1][1] - shortArr.head[0][1],
  );
  close(shortBarb, 9, 1e-4);

  // Very long distance (220 px): 0.24 * 220 = 52.8 -> clamped down to 20 px
  const longArr = wristArrow(mkArm(40, 200), mkArm(260, 200), out);
  assert.ok(longArr);
  const longBarb = Math.hypot(
    longArr.head[1][0] - longArr.head[0][0],
    longArr.head[1][1] - longArr.head[0][1],
  );
  close(longBarb, 20, 1e-4);

  // Taller photo (h=900) raises threshold to 0.06 * 900 = 54 px
  assert.equal(wristArrow(mkArm(100, 200), mkArm(145, 200), { width: 600, height: 900 }), null);
  assert.ok(wristArrow(mkArm(100, 200), mkArm(160, 200), { width: 600, height: 900 }));
});

test('overlayConfidence reports own-photo doubts before reference or target problems', () => {
  const disagree = { verdict: 'disagree' as const, diffDeg: 90 };
  const onTarget = { verdict: 'agree' as const, diffDeg: 5 };
  const weakRef = { verdict: 'agree' as const, diffDeg: 34 };
  // ref-weak would win before; the member's own doubt now comes first
  assert.equal(
    overlayConfidence({ timing: false, target: 'T side', hasRef: true, refCheck: weakRef, ownCheck: null, ownTargetCheck: onTarget }).reason,
    'own-on-target',
  );
  // no reference at all
  assert.equal(
    overlayConfidence({ timing: false, target: 'T side', hasRef: false, refCheck: null, ownCheck: disagree }).reason,
    'own-label-contradicts',
  );
  // folded target (not judgeable in 2D) but the member's own straight label is contradicted
  assert.equal(
    overlayConfidence({ timing: false, target: 'hand on hip', hasRef: true, refCheck: null, ownCheck: disagree }).reason,
    'own-label-contradicts',
  );
  // without own doubts the old order holds
  assert.equal(
    overlayConfidence({ timing: false, target: 'hand on hip', hasRef: true, refCheck: null, ownCheck: null }).reason,
    'not-judgeable',
  );
  // timing still wins
  assert.equal(
    overlayConfidence({ timing: true, target: 'T side', hasRef: true, refCheck: null, ownCheck: disagree }).reason,
    'timing',
  );
});
