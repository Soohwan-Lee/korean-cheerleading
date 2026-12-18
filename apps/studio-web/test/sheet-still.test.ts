import assert from 'node:assert/strict';
import test from 'node:test';
import type { KcSheetV1, SheetCell, SheetCount } from '@kc/shared-domain';
import {
  OVERLAY_MISSING,
  OVERLAY_SCALE,
  OVERLAY_SCHEMA,
  decodeOverlay,
  parseOverlayHeader,
  type DecodedOverlay,
  type OverlayPoint,
} from '../src/lib/sheet/overlay.ts';
import { toPhoto } from '../src/lib/sheet/ghost-arm.ts';
import {
  STILL_HEIGHT_DEFAULT,
  STILL_HEIGHT_MAX,
  STILL_HEIGHT_MIN,
  choosePortraitCandidate,
  chooseSharpestFrame,
  computePortraitCrop,
  ffmpegSeekArgs,
  isSafeStillMemberId,
  parseStillCrop,
  parseStillHeight,
  parseStillSide,
  portraitCacheFilename,
  stillCacheFilename,
  stillOutputSize,
} from '../src/lib/sheet/still.ts';

const TEST_JOINTS = [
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
  'l_ankle',
  'r_ankle',
] as const;

function buildOverlay(
  frameData: Record<string, Record<string, [number, number] | null>>[],
  members: string[],
  opts: { fps?: number; t0?: number; width?: number; height?: number } = {},
): DecodedOverlay {
  const fps = opts.fps ?? 30;
  const t0 = opts.t0 ?? 0;
  const width = opts.width ?? 1920;
  const height = opts.height ?? 1080;
  const header = parseOverlayHeader({
    schema: OVERLAY_SCHEMA,
    window: 'clip-01_000-010_f30',
    fps,
    frames: frameData.length,
    t0,
    video: { width, height },
    members,
    joints: [...TEST_JOINTS],
    scale: OVERLAY_SCALE,
    missing: OVERLAY_MISSING,
  });

  const buf = new ArrayBuffer(frameData.length * members.length * TEST_JOINTS.length * 4);
  const dv = new DataView(buf);
  let off = 0;
  for (let fi = 0; fi < frameData.length; fi++) {
    const f = frameData[fi]!;
    for (const m of members) {
      const mPts = f[m] ?? {};
      for (const j of TEST_JOINTS) {
        const pt = mPts[j];
        if (!pt) {
          dv.setInt16(off, OVERLAY_MISSING, true);
          dv.setInt16(off + 2, OVERLAY_MISSING, true);
        } else {
          dv.setInt16(off, Math.round(pt[0] * OVERLAY_SCALE), true);
          dv.setInt16(off + 2, Math.round(pt[1] * OVERLAY_SCALE), true);
        }
        off += 4;
      }
    }
  }
  return decodeOverlay(buf, header);
}

function standingPose(cx: number, cy = 0.7, opts: { shoulderHalf?: number; handSpread?: number; elbowShift?: number; dropJoints?: string[] } = {}): Record<string, [number, number] | null> {
  const sh = opts.shoulderHalf ?? 0.025;
  const hs = opts.handSpread ?? 0.04;
  const es = opts.elbowShift ?? 0;
  const pose: Record<string, [number, number] | null> = {
    nose: [cx, cy - 0.14],
    l_shoulder: [cx + sh, cy - 0.11],
    r_shoulder: [cx - sh, cy - 0.11],
    l_elbow: [cx + hs * 0.7 + es, cy - 0.06],
    r_elbow: [cx - hs * 0.7 + es, cy - 0.06],
    l_wrist: [cx + hs + es, cy - 0.02],
    r_wrist: [cx - hs + es, cy - 0.02],
    l_middle_tip: [cx + hs * 1.1 + es, cy - 0.01],
    r_middle_tip: [cx - hs * 1.1 + es, cy - 0.01],
    l_hip: [cx + sh * 0.7, cy - 0.01],
    r_hip: [cx - sh * 0.7, cy - 0.01],
    l_ankle: [cx + sh * 0.6, cy + 0.13],
    r_ankle: [cx - sh * 0.6, cy + 0.13],
  };
  for (const j of opts.dropJoints ?? []) pose[j] = null;
  return pose;
}

test('parseStillHeight defaults, clamps to 240..900, and rejects bad values', () => {
  assert.equal(parseStillHeight(null), STILL_HEIGHT_DEFAULT);
  assert.equal(parseStillHeight(''), STILL_HEIGHT_DEFAULT);
  assert.equal(parseStillHeight('480'), 480);
  assert.equal(parseStillHeight('100'), STILL_HEIGHT_MIN);
  assert.equal(parseStillHeight('1500'), STILL_HEIGHT_MAX);
  assert.equal(parseStillHeight('512.4'), 512);
  assert.equal(parseStillHeight('0'), null);
  assert.equal(parseStillHeight('-10'), null);
  assert.equal(parseStillHeight('abc'), null);
  assert.equal(parseStillHeight('Infinity'), null);
});

test('cache filenames, member id validation, and ffmpeg two-stage seek args', () => {
  assert.equal(isSafeStillMemberId('4'), true);
  assert.equal(isSafeStillMemberId('member_1'), true);
  assert.equal(isSafeStillMemberId('../1'), false);
  assert.equal(isSafeStillMemberId('1/2'), false);
  assert.equal(stillCacheFilename(12.5674, '4', 480), '12.567_4_480.jpg');
  assert.equal(stillCacheFilename(12.5674, '4', 480, 'upper'), '12.567_4_480_upper.jpg');
  assert.equal(stillCacheFilename(12.5674, '4', 480, 'upper', 'R'), '12.567_4_480_upper_R.jpg');
  assert.equal(stillCacheFilename(12.5674, '4', 480, 'full', 'L'), '12.567_4_480_L.jpg');
  assert.equal(portraitCacheFilename('4', 480), 'portrait_4_480.jpg');

  assert.equal(parseStillCrop(null), 'full');
  assert.equal(parseStillCrop(''), 'full');
  assert.equal(parseStillCrop('full'), 'full');
  assert.equal(parseStillCrop('upper'), 'upper');
  assert.equal(parseStillCrop('UPPER'), null);
  assert.equal(parseStillCrop('head'), null);

  assert.equal(parseStillSide(null), undefined);
  assert.equal(parseStillSide(''), undefined);
  assert.equal(parseStillSide('L'), 'L');
  assert.equal(parseStillSide('R'), 'R');
  assert.equal(parseStillSide('left'), null);

  assert.deepEqual(ffmpegSeekArgs(28.333), {
    preInput: ['-ss', '26.333'],
    postInput: ['-ss', '2.000'],
  });
  assert.deepEqual(ffmpegSeekArgs(0.75), {
    preInput: ['-ss', '0.000'],
    postInput: ['-ss', '0.750'],
  });

  // crop + scale=-2:<h> aligns odd crop dimensions down to even on YUV420p and rounds width to even
  assert.deepEqual(stillOutputSize({ width: 150, height: 200 }, 480), { width: 360, height: 480 });
  assert.deepEqual(stillOutputSize({ width: 189, height: 428 }, 480), { width: 210, height: 480 });
  assert.deepEqual(stillOutputSize({ width: 149, height: 251 }, 480), { width: 284, height: 480 });
  assert.deepEqual(stillOutputSize({ width: 213, height: 301 }, 480), { width: 340, height: 480 });
});

test('chooseSharpestFrame selects lowest mean wrist+elbow speed within +-2 frames', () => {
  // 9 frames at 10 fps (t = 0.0 .. 0.8). Query at t = 0.4 (centerFi = 4, candidates = 2..6).
  // Frames 0..3 move fast, frame 4 moves moderately, frame 5..7 are rock-steady -> frame 6 has 0 speed!
  const shifts = [0.0, 0.04, 0.08, 0.11, 0.13, 0.14, 0.14, 0.14, 0.25];
  const frames = shifts.map((shift) => ({ '1': standingPose(0.5, 0.7, { elbowShift: shift }) }));
  const ov = buildOverlay(frames, ['1'], { fps: 10, t0: 0 });

  const pick = chooseSharpestFrame(ov, '1', 0.4, 2);
  assert.ok(pick);
  assert.equal(pick.fi, 6);
  assert.ok(Math.abs(pick.t - 0.6) < 1e-9);
  assert.equal(pick.speed, 0);

  // Tie-break: if frames 3, 4, 5 all have 0 speed, centerFi (4) wins
  const staticFrames = Array.from({ length: 9 }, () => ({ '1': standingPose(0.5) }));
  const staticOv = buildOverlay(staticFrames, ['1'], { fps: 10, t0: 0 });
  const centerPick = chooseSharpestFrame(staticOv, '1', 0.4, 2);
  assert.equal(centerPick?.fi, 4);

  // Unknown member or out-of-range time -> null
  assert.equal(chooseSharpestFrame(ov, '99', 0.4), null);
  assert.equal(chooseSharpestFrame(ov, '1', 99), null);
});

test('computePortraitCrop keeps hands in with 25% padding, caps width near the body but never cuts the hands, and stays inside frame', () => {
  const video = { width: 1920, height: 1080 };
  const toPoints = (rec: Record<string, [number, number] | null>): OverlayPoint[] =>
    TEST_JOINTS.map((j) => rec[j] ?? null);

  // 1) Normal pose: hands comfortably inside padded portrait box
  const normal = standingPose(0.5, 0.6, { shoulderHalf: 0.02, handSpread: 0.045 });
  const crop1 = computePortraitCrop(toPoints(normal), TEST_JOINTS, video);
  assert.ok(crop1);
  assert.ok(crop1.height >= crop1.width, 'crop must be portrait');
  const lTipX = normal.l_middle_tip![0] * video.width;
  const rTipX = normal.r_middle_tip![0] * video.width;
  assert.ok(crop1.x <= rTipX && crop1.x + crop1.width >= lTipX, 'hands must be fully inside crop');
  // Torso height = (0.59 - 0.49) * 1080 = 108 px -> 2x = 216 px
  const torsoH = (normal.l_hip![1] - normal.l_shoulder![1]) * video.height;
  assert.ok(crop1.width <= 2 * torsoH + 1e-6, `width ${crop1.width} must not exceed 2x torso ${2 * torsoH}`);

  // 2) Extreme wide spread (arms out in a T): the hands stay in even past 2x the torso, with little extra margin
  const wide = standingPose(0.5, 0.6, { shoulderHalf: 0.02, handSpread: 0.14 });
  const crop2 = computePortraitCrop(toPoints(wide), TEST_JOINTS, video);
  assert.ok(crop2);
  const wl = wide.l_middle_tip![0] * video.width;
  const wr = wide.r_middle_tip![0] * video.width;
  assert.ok(crop2.x <= Math.min(wl, wr) && crop2.x + crop2.width >= Math.max(wl, wr), 'wide hands must be inside crop');
  assert.ok(crop2.width <= Math.abs(wl - wr) * 1.25 + 2, `wide crop ${crop2.width} has too much margin`);
  assert.ok(crop2.height >= crop2.width);

  // 3) Near frame corner: clamped strictly inside [0, W] x [0, H]
  const corner = standingPose(0.02, 0.92, { shoulderHalf: 0.02, handSpread: 0.04 });
  const crop3 = computePortraitCrop(toPoints(corner), TEST_JOINTS, video);
  assert.ok(crop3);
  assert.ok(crop3.x >= 0 && crop3.y >= 0);
  assert.ok(crop3.x + crop3.width <= video.width);
  assert.ok(crop3.y + crop3.height <= video.height);

  // 4) Missing keypoints falls back to sheet box; missing both returns null
  const fallback = computePortraitCrop(null, TEST_JOINTS, video, [0.4, 0.5, 0.5, 0.8]);
  assert.ok(fallback);
  assert.ok(fallback.height >= fallback.width);
  assert.equal(computePortraitCrop(null, TEST_JOINTS, video, null), null);
});

test('choosePortraitCandidate picks held frontal unoccluded count with all arm keypoints confident', () => {
  // 4 counts at 10 fps (t = 0.0, 0.1, 0.2, 0.3)
  // - frame 0: sideways (narrow shoulders 0.008), all arms ok
  // - frame 1: very wide shoulders (0.04), BUT r_wrist is missing (occluded!) -> must NOT win
  // - frame 2: wide shoulders (0.032), all arm keypoints present, BOTH arms held -> WINNER
  // - frame 3: wide shoulders (0.036), all arm keypoints present, BUT arms are 'moving' -> lower tier than frame 2
  const frames = [
    { '1': standingPose(0.3, 0.65, { shoulderHalf: 0.008 }), '2': standingPose(0.7, 0.65) },
    { '1': standingPose(0.3, 0.65, { shoulderHalf: 0.04, dropJoints: ['r_wrist'] }), '2': standingPose(0.7, 0.65) },
    { '1': standingPose(0.3, 0.65, { shoulderHalf: 0.032 }), '2': standingPose(0.7, 0.65) },
    { '1': standingPose(0.3, 0.65, { shoulderHalf: 0.036 }), '2': standingPose(0.7, 0.65) },
  ];
  const ov = buildOverlay(frames, ['1', '2'], { fps: 10, t0: 0 });

  const makeCell = (over: Partial<SheetCell> = {}): SheetCell => ({
    L: 'hand on hip',
    R: 'hand on hip',
    refL: 'hand on hip',
    refR: 'hand on hip',
    relL: 'match',
    relR: 'match',
    box: [0.22, 0.5, 0.38, 0.8],
    ...over,
  });

  const counts: SheetCount[] = [
    { t: 0.0, bar: 1, count: 1, cells: { '1': makeCell(), '2': makeCell({ box: [0.62, 0.5, 0.78, 0.8] }) } },
    { t: 0.1, bar: 1, count: 2, cells: { '1': makeCell(), '2': makeCell({ box: [0.62, 0.5, 0.78, 0.8] }) } },
    { t: 0.2, bar: 1, count: 3, cells: { '1': makeCell(), '2': makeCell({ box: [0.62, 0.5, 0.78, 0.8] }) } },
    {
      t: 0.3,
      bar: 1,
      count: 4,
      cells: {
        '1': makeCell({ L: 'moving', R: 'moving', relL: null, relR: null }),
        '2': makeCell({ box: [0.62, 0.5, 0.78, 0.8] }),
      },
    },
  ];

  const sheet: KcSheetV1 = {
    schema: 'kc-sheet-v1',
    window: 'clip-01_000-010_f30',
    fps: 10,
    refMember: null,
    video: { width: 1920, height: 1080 },
    members: ['1', '2'],
    counts,
    parts: {},
    summary: {},
  };

  const pick = choosePortraitCandidate(sheet, ov, '1');
  assert.ok(pick);
  assert.equal(pick.count, 3);
  assert.equal(pick.fi, 2);
  assert.ok(pick.frontality !== null && pick.frontality > 0.3);

  // Unknown member returns null
  assert.equal(choosePortraitCandidate(sheet, ov, '99'), null);

  // Fallback without overlay still returns a held count
  const noOvPick = choosePortraitCandidate(sheet, null, '1');
  assert.ok(noOvPick);
  assert.equal(noOvPick.fi, null);
  assert.notEqual(noOvPick.count, 4);

  // A kneeling count has a shorter box (inflating shoulder/height), so standing must rank ahead of kneeling
  sheet.counts[2].cells['1'].leg = 'kneel';
  sheet.counts[2].cells['1'].box = [0.22, 0.62, 0.38, 0.8]; // shorter kneeling box -> higher raw ratio
  sheet.counts[0].cells['1'].leg = 'stand';
  const standPick = choosePortraitCandidate(sheet, ov, '1');
  assert.equal(standPick?.count, 1);
});

test('computePortraitCrop returns even x/y/width/height on odd video and odd keypoint inputs', () => {
  const oddVideos = [
    { width: 641, height: 481 },
    { width: 1281, height: 721 },
    { width: 1919, height: 1079 },
  ];
  const toPoints = (rec: Record<string, [number, number] | null>): OverlayPoint[] =>
    TEST_JOINTS.map((j) => rec[j] ?? null);

  for (const video of oddVideos) {
    const pose = standingPose(0.503, 0.617, { shoulderHalf: 0.021, handSpread: 0.043 });
    for (const opts of [
      undefined,
      { mode: 'upper' as const, side: 'R' as const },
      { mode: 'upper' as const },
      { mode: 'full' as const, side: 'L' as const },
    ]) {
      const crop = computePortraitCrop(toPoints(pose), TEST_JOINTS, video, null, opts);
      assert.ok(crop);
      assert.equal(crop.x % 2, 0, `x=${crop.x} must be even`);
      assert.equal(crop.y % 2, 0, `y=${crop.y} must be even`);
      assert.equal(crop.width % 2, 0, `width=${crop.width} must be even`);
      assert.equal(crop.height % 2, 0, `height=${crop.height} must be even`);
      assert.ok(crop.x >= 0 && crop.y >= 0);
      assert.ok(crop.width >= 2 && crop.height >= 2);
      assert.ok(crop.x + crop.width <= video.width);
      assert.ok(crop.y + crop.height <= video.height);
      assert.ok(crop.height >= crop.width);
    }

    // Odd fallback box also yields even crop coordinates
    const fb = computePortraitCrop(null, TEST_JOINTS, video, [0.333, 0.211, 0.517, 0.789], { mode: 'upper' });
    assert.ok(fb);
    assert.equal(fb.x % 2, 0);
    assert.equal(fb.y % 2, 0);
    assert.equal(fb.width % 2, 0);
    assert.equal(fb.height % 2, 0);
    assert.ok(fb.x + fb.width <= video.width && fb.y + fb.height <= video.height);
  }
});

test('upper crop excludes legs, includes full arm reach around shoulder, and stays consistent between still and still-meta', () => {
  const video = { width: 1920, height: 1080 };
  // Arms tucked tightly against the body (like hand on hip), legs extending far down
  const tucked = standingPose(0.5, 0.6, { shoulderHalf: 0.02, handSpread: 0.025 });
  tucked.l_ankle = [0.51, 0.85];
  tucked.r_ankle = [0.49, 0.85];
  const pts: OverlayPoint[] = TEST_JOINTS.map((j) => tucked[j] ?? null);

  const fullCrop = computePortraitCrop(pts, TEST_JOINTS, video);
  const upperCrop = computePortraitCrop(pts, TEST_JOINTS, video, null, { mode: 'upper', side: 'R' });
  assert.ok(fullCrop && upperCrop);

  // Upper crop is tighter vertically (excludes lower legs) and remains portrait & even
  assert.ok(upperCrop.height < fullCrop.height, `upper height ${upperCrop.height} should be < full ${fullCrop.height}`);
  assert.ok(upperCrop.height >= upperCrop.width);
  assert.equal(upperCrop.x % 2, 0);
  assert.equal(upperCrop.y % 2, 0);
  assert.equal(upperCrop.width % 2, 0);
  assert.equal(upperCrop.height % 2, 0);

  // Full arm reach (>= 1.25 * torso) around right shoulder is contained in all 4 directions
  const torsoPx = (tucked.l_hip![1] - tucked.l_shoulder![1]) * video.height;
  const rShX = tucked.r_shoulder![0] * video.width;
  const rShY = tucked.r_shoulder![1] * video.height;
  const minReach = 1.25 * torsoPx;
  assert.ok(upperCrop.x <= rShX - minReach, 'left reach included');
  assert.ok(upperCrop.x + upperCrop.width >= rShX + minReach, 'right reach included');
  assert.ok(upperCrop.y <= rShY - minReach, 'top reach included');
  assert.ok(upperCrop.y + upperCrop.height >= rShY + minReach, 'bottom reach included');

  // Longer clip-wide bones expand reach further (0.8 + 0.7 + 0.25 = 1.75 * torso)
  const longBonesCrop = computePortraitCrop(pts, TEST_JOINTS, video, null, {
    mode: 'upper',
    side: 'R',
    bones: { L: null, R: { upper: 0.8, fore: 0.7 } },
  });
  assert.ok(longBonesCrop);
  const longReach = 1.75 * torsoPx;
  assert.ok(longBonesCrop.x <= rShX - longReach);
  assert.ok(longBonesCrop.x + longBonesCrop.width >= rShX + longReach);
  assert.ok(longBonesCrop.y <= rShY - longReach);
  assert.ok(longBonesCrop.y + longBonesCrop.height >= rShY + longReach);

  // Pure still <-> still-meta consistency: even crop -> stillOutputSize has zero odd truncation, toPhoto maps corners & shoulder cleanly
  const out = stillOutputSize(upperCrop, 480);
  assert.equal(out.height, 480);
  assert.equal(out.width % 2, 0);
  const [tlX, tlY] = toPhoto([upperCrop.x, upperCrop.y], upperCrop, out);
  const [brX, brY] = toPhoto([upperCrop.x + upperCrop.width, upperCrop.y + upperCrop.height], upperCrop, out);
  assert.ok(Math.abs(tlX) < 1e-9 && Math.abs(tlY) < 1e-9);
  assert.ok(Math.abs(brX - out.width) < 1e-9 && Math.abs(brY - out.height) < 1e-9);
  const [shPx, shPy] = toPhoto([rShX, rShY], upperCrop, out);
  assert.ok(shPx > 0 && shPx < out.width && shPy > 0 && shPy < out.height);
});
