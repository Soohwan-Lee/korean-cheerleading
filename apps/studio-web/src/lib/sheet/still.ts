import type { KcSheetV1, SheetShape } from '@kc/shared-domain';
import type { BodyBones } from './ghost-arm.ts';
import type { DecodedOverlay, OverlayJointName, OverlayPoint } from './overlay.ts';

/**
 * Pure frame-selection, portrait-crop, and front-facing portrait-picking math for the
 * `/api/library/[clipId]/still` and `/api/library/[clipId]/portrait` routes (no fs/ffmpeg/React).
 */

export const STILL_HEIGHT_DEFAULT = 480;
export const STILL_HEIGHT_MIN = 240;
export const STILL_HEIGHT_MAX = 900;

export type StillCropMode = 'full' | 'upper';
export type StillSide = 'L' | 'R';

export interface PortraitCropOptions {
  /** `'full'` (default) keeps the whole body; `'upper'` frames head, arms, and hips for arm coaching. */
  mode?: StillCropMode;
  /** Corrected arm side whose full reach around the shoulder must stay inside the crop. */
  side?: StillSide | null;
  /** Optional clip-wide arm bone ratios for tighter reach sizing around the shoulder. */
  bones?: BodyBones | null;
}

const SAFE_MEMBER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SPEED_JOINTS = ['l_elbow', 'r_elbow', 'l_wrist', 'r_wrist'] as const;
const ARM_JOINTS = ['l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist'] as const;
const TORSO_JOINTS = ['l_shoulder', 'r_shoulder', 'l_hip', 'r_hip'] as const;
const UPPER_JOINTS = new Set<string>([
  'nose',
  'l_eye',
  'r_eye',
  'l_ear',
  'r_ear',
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
]);

/** Minimum arm reach (upper + fore + hand) as a multiple of torso length around the shoulder. */
const DEFAULT_ARM_REACH_RATIO = 1.25;
const HAND_TORSO_RATIO = 0.25;
const MAX_ARM_REACH_RATIO = 2.0;
const ARM_REACH_BREATH = 1.04;

function floorEven(v: number): number {
  return Math.floor(v / 2) * 2;
}

function ceilEven(v: number): number {
  return Math.ceil(v / 2) * 2;
}

function roundEven(v: number): number {
  return Math.round(v / 2) * 2;
}

export interface PixelCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SharpFramePick {
  fi: number;
  t: number;
  /** Mean wrist+elbow speed in pixels/frame at `fi`, or `null` when unavailable. */
  speed: number | null;
}

export interface PortraitCandidate {
  t: number;
  fi: number | null;
  bar: number;
  count: number;
  /** 2D shoulder width / box height (higher = more frontal), or `null` when overlay is absent. */
  frontality: number | null;
}

/** True when `member` is safe to embed in a cache filename (`<t>_<m>_<h>.jpg`). */
export function isSafeStillMemberId(member: string): boolean {
  return SAFE_MEMBER_ID.test(member);
}

/**
 * Parses the optional `h` query param: defaults to 480, clamps finite positive values to `240..900`,
 * and returns `null` for invalid inputs (non-numeric, `<= 0`, NaN, Infinity).
 */
export function parseStillHeight(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return STILL_HEIGHT_DEFAULT;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(Math.min(STILL_HEIGHT_MAX, Math.max(STILL_HEIGHT_MIN, n)));
}

/** Parses the optional `crop` query param: defaults to `'full'`, accepts `'full'` | `'upper'`, else `null`. */
export function parseStillCrop(raw: string | null | undefined): StillCropMode | null {
  if (raw === null || raw === undefined || raw === '') return 'full';
  if (raw === 'full' || raw === 'upper') return raw;
  return null;
}

/** Parses the optional `side` query param: `undefined` when omitted, `'L'` | `'R'` when valid, else `null`. */
export function parseStillSide(raw: string | null | undefined): StillSide | null | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (raw === 'L' || raw === 'R') return raw;
  return null;
}

/** Deterministic disk cache filename under `library/<clipId>/stills/`. */
export function stillCacheFilename(
  t: number,
  member: string,
  height: number,
  crop: StillCropMode = 'full',
  side?: StillSide | null,
): string {
  const suffix = [crop !== 'full' ? crop : null, side ?? null].filter(Boolean).join('_');
  return suffix ? `${t.toFixed(3)}_${member}_${height}_${suffix}.jpg` : `${t.toFixed(3)}_${member}_${height}.jpg`;
}

/** Deterministic disk cache filename for a member's picker portrait. */
export function portraitCacheFilename(member: string, height: number): string {
  return `portrait_${member}_${height}.jpg`;
}

/**
 * Output JPEG pixel dimensions produced by ffmpeg's `crop=...,scale=-2:<height>` on YUV420p video:
 * ffmpeg aligns odd crop dimensions down to even for 4:2:0 chroma, then sets height to `height`
 * and rounds width to the nearest even positive integer (>= 2).
 */
export function stillOutputSize(
  crop: Pick<PixelCrop, 'width' | 'height'>,
  height: number,
): { width: number; height: number } {
  const effW = Math.max(2, Math.floor(crop.width / 2) * 2);
  const effH = Math.max(2, Math.floor(crop.height / 2) * 2);
  const rawW = (effW * height) / effH;
  const width = Math.max(2, Math.round(rawW / 2) * 2);
  return { width, height };
}

/** Two-stage ffmpeg seek arguments (`-ss` before `-i` + accurate `-ss` after `-i`). */
export function ffmpegSeekArgs(t: number, leadSec = 2): { preInput: [string, string]; postInput: [string, string] } {
  const safeT = Math.max(0, t);
  const coarse = Math.max(0, safeT - leadSec);
  const fine = Math.max(0, safeT - coarse);
  return {
    preInput: ['-ss', coarse.toFixed(3)],
    postInput: ['-ss', fine.toFixed(3)],
  };
}

function jointSpeedPx(
  overlay: DecodedOverlay,
  fi: number,
  mIdx: number,
  jIdx: number,
  width: number,
  height: number,
): number | null {
  const prev = fi > 0 ? overlay.joint(fi - 1, mIdx, jIdx) : null;
  const cur = overlay.joint(fi, mIdx, jIdx);
  const next = fi + 1 < overlay.frames ? overlay.joint(fi + 1, mIdx, jIdx) : null;
  if (prev && next) {
    return Math.hypot((next[0] - prev[0]) * width, (next[1] - prev[1]) * height) / 2;
  }
  if (prev && cur) {
    return Math.hypot((cur[0] - prev[0]) * width, (cur[1] - prev[1]) * height);
  }
  if (cur && next) {
    return Math.hypot((next[0] - cur[0]) * width, (next[1] - cur[1]) * height);
  }
  return null;
}

function meanArmSpeedPx(overlay: DecodedOverlay, fi: number, mIdx: number, speedIndices: readonly number[]): number | null {
  const { width, height } = overlay.header.video;
  let sum = 0;
  let count = 0;
  for (const jIdx of speedIndices) {
    if (jIdx < 0) continue;
    const v = jointSpeedPx(overlay, fi, mIdx, jIdx, width, height);
    if (v !== null) {
      sum += v;
      count++;
    }
  }
  return count > 0 ? sum / count : null;
}

/**
 * Picks the sharpest frame within `±radius` frames of `t` for `memberId`:
 * lowest mean wrist+elbow speed in pixels/frame from the stored overlay keypoints.
 * Ties prefer the frame closest to `t`. Returns `null` if the member or time is outside `overlay`.
 */
export function chooseSharpestFrame(
  overlay: DecodedOverlay,
  memberId: string,
  t: number,
  radius = 2,
): SharpFramePick | null {
  const mIdx = overlay.memberIndex(memberId);
  if (mIdx < 0) return null;
  const centerFi = overlay.frameIndexAt(t);
  if (centerFi < 0) return null;

  const speedIndices = SPEED_JOINTS.map((name) => overlay.jointIndex(name));
  const lo = Math.max(0, centerFi - Math.max(0, Math.floor(radius)));
  const hi = Math.min(overlay.frames - 1, centerFi + Math.max(0, Math.floor(radius)));

  let bestFi = centerFi;
  let bestSpeed: number | null = null;
  let bestHasPoints = false;

  for (let fi = lo; fi <= hi; fi++) {
    const pts = overlay.memberFrame(fi, mIdx);
    const validCount = pts ? pts.filter((p) => p !== null).length : 0;
    if (validCount < 2) continue;

    const speed = meanArmSpeedPx(overlay, fi, mIdx, speedIndices);
    const dist = Math.abs(fi - centerFi);
    const bestDist = Math.abs(bestFi - centerFi);

    if (!bestHasPoints) {
      bestHasPoints = true;
      bestFi = fi;
      bestSpeed = speed;
      continue;
    }

    if (speed !== null && bestSpeed === null) {
      bestFi = fi;
      bestSpeed = speed;
    } else if (speed !== null && bestSpeed !== null) {
      if (speed < bestSpeed - 1e-9 || (Math.abs(speed - bestSpeed) <= 1e-9 && dist < bestDist)) {
        bestFi = fi;
        bestSpeed = speed;
      }
    } else if (speed === null && bestSpeed === null && dist < bestDist) {
      bestFi = fi;
    }
  }

  return {
    fi: bestFi,
    t: overlay.frameTime(bestFi),
    speed: bestSpeed,
  };
}

/**
 * Computes an even-aligned portrait pixel crop around a member's 2D keypoints:
 * - In `'full'` mode includes all detected keypoints with 25% padding; in `'upper'` mode frames
 *   head, shoulders, arms, hand tips, and hips.
 * - When `side` is given (or in `'upper'` mode), guarantees full arm reach around the shoulder
 *   (at least `1.25 * torso`, or `bones.upper + bones.fore + hand` when provided) in every
 *   direction, clamped inside the video frame.
 * - Returns even `x, y, width, height` so ffmpeg YUV420p crop, `stillOutputSize`, and `toPhoto`
 *   agree with zero rounding drift.
 * - Falls back to `fallbackBox` (normalised `[x0, y0, x1, y1]`) when keypoints are unavailable.
 */
export function computePortraitCrop(
  points: readonly OverlayPoint[] | null,
  joints: readonly OverlayJointName[],
  video: { width: number; height: number },
  fallbackBox?: [number, number, number, number] | null,
  opts?: PortraitCropOptions,
): PixelCrop | null {
  const W = video.width;
  const H = video.height;
  if (!(W >= 2 && H >= 2)) return null;
  const maxW = floorEven(W);
  const maxH = floorEven(H);
  if (!(maxW >= 2 && maxH >= 2)) return null;

  const mode: StillCropMode = opts?.mode ?? 'full';
  const validPx: [number, number][] = [];
  const upperPx: [number, number][] = [];
  const byName = new Map<string, [number, number]>();
  if (points) {
    for (let i = 0; i < points.length && i < joints.length; i++) {
      const p = points[i];
      if (!p) continue;
      const px: [number, number] = [p[0] * W, p[1] * H];
      validPx.push(px);
      const name = joints[i]!;
      byName.set(name, px);
      if (UPPER_JOINTS.has(name)) upperPx.push(px);
    }
  }

  const chosenPx = mode === 'upper' && upperPx.length >= 2 ? upperPx : validPx;

  let x0: number;
  let y0: number;
  let x1: number;
  let y1: number;
  let maxTorsoWidthCap: number | null = null;
  let torsoLen: number | null = null;

  if (chosenPx.length >= 2) {
    x0 = Math.min(...chosenPx.map((p) => p[0]));
    x1 = Math.max(...chosenPx.map((p) => p[0]));
    y0 = Math.min(...chosenPx.map((p) => p[1]));
    y1 = Math.max(...chosenPx.map((p) => p[1]));

    // Reserve headroom above the nose when arms are lower than the head.
    const nose = byName.get('nose');
    if (nose) {
      const rawSpanY = Math.max(y1 - y0, 20);
      y0 = Math.min(y0, nose[1] - 0.14 * rawSpanY);
    }

    // Shoulder-to-hip torso scale for width capping and arm-reach sizing.
    const lSh = byName.get('l_shoulder');
    const rSh = byName.get('r_shoulder');
    const lHip = byName.get('l_hip');
    const rHip = byName.get('r_hip');
    const torsoPts = TORSO_JOINTS.map((n) => byName.get(n)).filter((p): p is [number, number] => p !== undefined);
    const hasShoulder = Boolean(lSh || rSh);
    const hasHip = Boolean(lHip || rHip);
    if (hasShoulder && hasHip && torsoPts.length >= 2) {
      const tW = Math.max(...torsoPts.map((p) => p[0])) - Math.min(...torsoPts.map((p) => p[0]));
      const tH = Math.max(...torsoPts.map((p) => p[1])) - Math.min(...torsoPts.map((p) => p[1]));
      const torsoBoxSize = Math.max(tW, tH);
      if (torsoBoxSize >= 8) {
        maxTorsoWidthCap = 2 * torsoBoxSize;
        torsoLen = torsoBoxSize;
      }
    }
    if (lSh && rSh && lHip && rHip) {
      const midLen = Math.hypot((lSh[0] + rSh[0] - lHip[0] - rHip[0]) * 0.5, (lSh[1] + rSh[1] - lHip[1] - rHip[1]) * 0.5);
      if (midLen >= 8) torsoLen = midLen;
    } else if (torsoLen === null && lSh && rSh) {
      const shW = Math.hypot(lSh[0] - rSh[0], lSh[1] - rSh[1]);
      if (shW >= 4) torsoLen = shW * 2;
    }
  } else if (fallbackBox) {
    x0 = fallbackBox[0] * W;
    y0 = fallbackBox[1] * H;
    x1 = fallbackBox[2] * W;
    y1 = mode === 'upper' ? y0 + (fallbackBox[3] - fallbackBox[1]) * H * 0.6 : fallbackBox[3] * H;
  } else {
    return null;
  }

  const spanX = Math.max(x1 - x0, 12);
  const spanY = Math.max(y1 - y0, 20);
  let cx = (x0 + x1) / 2;
  let cy = (y0 + y1) / 2;

  // 25% padding around the keypoint bounds (12.5% per side -> 1.25x span).
  let cropW = spanX * 1.25;
  let cropH = spanY * 1.25;

  // The cap keeps neighbours out, but never cuts the member's own hands: arm photos are useless without them.
  if (maxTorsoWidthCap !== null) {
    maxTorsoWidthCap = Math.max(maxTorsoWidthCap, spanX * 1.12);
    cropW = Math.min(cropW, maxTorsoWidthCap);
  }

  // Keep a sensible minimum portrait width when arms are tucked close to the body, without breaking the 2x cap.
  const minW = Math.min(cropH * 0.45, maxTorsoWidthCap ?? Number.POSITIVE_INFINITY);
  cropW = Math.max(cropW, minW);

  // Include full arm reach around the corrected shoulder (or both shoulders in upper mode without a side)
  // so transferred green arms and wrist arrows are not clipped by the crop edge.
  const reachSides: StillSide[] = opts?.side ? [opts.side] : mode === 'upper' ? ['L', 'R'] : [];
  let reqX0 = Number.POSITIVE_INFINITY;
  let reqX1 = Number.NEGATIVE_INFINITY;
  let reqY0 = Number.POSITIVE_INFINITY;
  let reqY1 = Number.NEGATIVE_INFINITY;
  if (reachSides.length > 0 && torsoLen !== null && torsoLen >= 8) {
    for (const s of reachSides) {
      const sh = byName.get(s === 'L' ? 'l_shoulder' : 'r_shoulder');
      if (!sh) continue;
      const bone = opts?.bones?.[s] ?? null;
      const boneSum = bone && Number.isFinite(bone.upper) && Number.isFinite(bone.fore) ? bone.upper + bone.fore + HAND_TORSO_RATIO : 0;
      const reachRatio = Math.min(MAX_ARM_REACH_RATIO, Math.max(DEFAULT_ARM_REACH_RATIO, boneSum));
      const reach = reachRatio * torsoLen * ARM_REACH_BREATH;
      reqX0 = Math.min(reqX0, Math.max(0, sh[0] - reach));
      reqX1 = Math.max(reqX1, Math.min(maxW, sh[0] + reach));
      reqY0 = Math.min(reqY0, Math.max(0, sh[1] - reach));
      reqY1 = Math.max(reqY1, Math.min(maxH, sh[1] + reach));
    }
  }
  const hasReach = reqX0 < reqX1 && reqY0 < reqY1;
  if (hasReach) {
    const boxX0 = Math.min(Math.max(0, cx - cropW / 2), reqX0);
    const boxX1 = Math.max(Math.min(maxW, cx + cropW / 2), reqX1);
    const boxY0 = Math.min(Math.max(0, cy - cropH / 2), reqY0);
    const boxY1 = Math.max(Math.min(maxH, cy + cropH / 2), reqY1);
    cx = (boxX0 + boxX1) / 2;
    cy = (boxY0 + boxY1) / 2;
    cropW = boxX1 - boxX0;
    cropH = boxY1 - boxY0;
    // Arm reach takes precedence over the 2x-torso width cap so extended green arms never clip.
    maxTorsoWidthCap = null;
  }

  // Portrait orientation: height strictly >= width (at least 1.1x width where frame height permits).
  if (cropH < cropW * 1.1) {
    cropH = cropW * 1.1;
  }

  let width = Math.min(maxW, Math.max(2, roundEven(cropW)));
  if (maxTorsoWidthCap !== null) {
    width = Math.min(width, Math.max(2, floorEven(maxTorsoWidthCap)));
  }
  let height = Math.min(maxH, Math.max(2, roundEven(cropH)));

  if (hasReach) {
    const reqEvenX0 = Math.max(0, floorEven(reqX0));
    const reqEvenX1 = Math.min(maxW, ceilEven(reqX1));
    const reqEvenY0 = Math.max(0, floorEven(reqY0));
    const reqEvenY1 = Math.min(maxH, ceilEven(reqY1));
    width = Math.min(maxW, Math.max(width, reqEvenX1 - reqEvenX0));
    height = Math.min(maxH, Math.max(height, reqEvenY1 - reqEvenY0, ceilEven(width * 1.1)));
  }

  // If frame height constrained `height`, ensure portrait (`width <= height`) unless video itself is shorter.
  if (width > height) {
    width = Math.max(2, height);
  }

  let x = roundEven(Math.min(Math.max(cx - width / 2, 0), maxW - width));
  let y = roundEven(Math.min(Math.max(cy - height / 2, 0), maxH - height));
  x = Math.min(Math.max(0, x), maxW - width);
  y = Math.min(Math.max(0, y), maxH - height);

  if (hasReach) {
    const reqEvenX0 = Math.max(0, floorEven(reqX0));
    const reqEvenX1 = Math.min(maxW, ceilEven(reqX1));
    const minX = Math.max(0, reqEvenX1 - width);
    const maxX = Math.min(maxW - width, reqEvenX0);
    if (minX <= maxX) x = Math.min(Math.max(x, minX), maxX);

    const reqEvenY0 = Math.max(0, floorEven(reqY0));
    const reqEvenY1 = Math.min(maxH, ceilEven(reqY1));
    const minY = Math.max(0, reqEvenY1 - height);
    const maxY = Math.min(maxH - height, reqEvenY0);
    if (minY <= maxY) y = Math.min(Math.max(y, minY), maxY);
  }

  return { x, y, width, height };
}

function isArmHeld(shape: SheetShape | null): boolean {
  return shape !== null && shape !== 'moving';
}

function pointInBox(pt: [number, number], box: [number, number, number, number]): boolean {
  return pt[0] >= box[0] && pt[0] <= box[2] && pt[1] >= box[1] && pt[1] <= box[3];
}

/**
 * Chooses one clear, front-facing held count for `memberId` to use as their picker portrait:
 * - Prefers held counts where all 6 arm keypoints (+ nose) are confident and unoccluded.
 * - Ranks by largest `2D shoulder width / box height` (most frontal), breaking ties by
 *   more visible joints, lower wrist+elbow speed, and earlier time.
 */
export function choosePortraitCandidate(
  sheet: KcSheetV1,
  overlay: DecodedOverlay | null,
  memberId: string,
): PortraitCandidate | null {
  if (!sheet.members.includes(memberId)) return null;

  const mIdx = overlay ? overlay.memberIndex(memberId) : -1;
  const armIndices = overlay ? ARM_JOINTS.map((n) => overlay.jointIndex(n)) : [];
  const speedIndices = overlay ? SPEED_JOINTS.map((n) => overlay.jointIndex(n)) : [];
  const noseIdx = overlay ? overlay.jointIndex('nose') : -1;
  const lShIdx = overlay ? overlay.jointIndex('l_shoulder') : -1;
  const rShIdx = overlay ? overlay.jointIndex('r_shoulder') : -1;
  const W = overlay?.header.video.width ?? sheet.video.width;
  const H = overlay?.header.video.height ?? sheet.video.height;

  interface Scored {
    tier: number;
    unoccluded: boolean;
    frontality: number;
    visibleJoints: number;
    speed: number;
    candidate: PortraitCandidate;
  }

  const scored: Scored[] = [];

  for (const cnt of sheet.counts) {
    const cell = cnt.cells[memberId];
    if (!cell) continue;
    const bothHeld = isArmHeld(cell.L) && isArmHeld(cell.R);
    const oneHeld = isArmHeld(cell.L) || isArmHeld(cell.R);
    const inMainRoutine = !cnt.phase;

    if (overlay && mIdx >= 0) {
      const fi = overlay.frameIndexAt(cnt.t);
      if (fi < 0) continue;
      const pts = overlay.memberFrame(fi, mIdx);
      if (!pts) continue;
      const validPts = pts.filter((p): p is [number, number] => p !== null);
      if (validPts.length < 2) continue;

      const allArmsConfident = armIndices.every((j) => j >= 0 && pts[j] !== null);
      const hasNose = noseIdx >= 0 && pts[noseIdx] !== null;
      const lSh = lShIdx >= 0 ? pts[lShIdx] : null;
      const rSh = rShIdx >= 0 ? pts[rShIdx] : null;
      if (!lSh || !rSh) continue;

      const shoulderWidthPx = Math.hypot((lSh[0] - rSh[0]) * W, (lSh[1] - rSh[1]) * H);
      const kpMinY = Math.min(...validPts.map((p) => p[1]));
      const kpMaxY = Math.max(...validPts.map((p) => p[1]));
      const boxHeightPx = cell.box ? (cell.box[3] - cell.box[1]) * H : (kpMaxY - kpMinY) * H;
      if (!(boxHeightPx > 1)) continue;

      const frontality = shoulderWidthPx / boxHeightPx;
      const shMid: [number, number] = [(lSh[0] + rSh[0]) / 2, (lSh[1] + rSh[1]) / 2];
      let occludedByNeighbour = false;
      for (const [otherId, otherCell] of Object.entries(cnt.cells)) {
        if (otherId === memberId || !otherCell.box) continue;
        if (pointInBox(shMid, otherCell.box)) {
          occludedByNeighbour = true;
          break;
        }
      }

      const isStanding = cell.leg === 'stand' || (!cell.leg && cell.refLeg === 'stand');
      const notCrouched = cell.leg !== 'kneel' && cell.leg !== 'squat' && cell.leg !== 'lunge';

      let tier = 0;
      if (inMainRoutine && bothHeld && allArmsConfident && hasNose && isStanding) tier = 6;
      else if (inMainRoutine && bothHeld && allArmsConfident && hasNose && notCrouched) tier = 5;
      else if (inMainRoutine && bothHeld && allArmsConfident && hasNose) tier = 4;
      else if (inMainRoutine && oneHeld && allArmsConfident && hasNose) tier = 3;
      else if (oneHeld && allArmsConfident) tier = 2;
      else if (allArmsConfident) tier = 1;

      const speed = meanArmSpeedPx(overlay, fi, mIdx, speedIndices) ?? Number.POSITIVE_INFINITY;
      scored.push({
        tier,
        unoccluded: !occludedByNeighbour,
        frontality,
        visibleJoints: validPts.length,
        speed,
        candidate: {
          t: overlay.frameTime(fi),
          fi,
          bar: cnt.bar,
          count: cnt.count,
          frontality,
        },
      });
    } else if (cell.box) {
      // Fallback when overlay.bin is absent: prefer held non-phase counts with largest visible box.
      const area = (cell.box[2] - cell.box[0]) * (cell.box[3] - cell.box[1]);
      const tier = inMainRoutine && bothHeld ? 2 : oneHeld ? 1 : 0;
      scored.push({
        tier,
        unoccluded: true,
        frontality: area,
        visibleJoints: 0,
        speed: 0,
        candidate: {
          t: cnt.t,
          fi: null,
          bar: cnt.bar,
          count: cnt.count,
          frontality: null,
        },
      });
    }
  }

  if (scored.length === 0) return null;
  scored.sort(
    (a, b) =>
      b.tier - a.tier ||
      Number(b.unoccluded) - Number(a.unoccluded) ||
      b.frontality - a.frontality ||
      b.visibleJoints - a.visibleJoints ||
      a.speed - b.speed ||
      a.candidate.t - b.candidate.t,
  );
  return scored[0]!.candidate;
}
