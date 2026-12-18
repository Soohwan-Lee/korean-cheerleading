import type { OverlayJointName, OverlayPoint } from './overlay.ts';
import type { PixelCrop } from './still.ts';

/**
 * Pure 2D arm-transfer geometry for feedback photo overlays (no React/DOM).
 *
 * Converts normalised overlay coordinates into source pixels first so all distances, ratios, and
 * arm vectors are computed in square-pixel geometry, then rescales a reference teammate's arm
 * directions to the target member's body proportions and attaches them at the member's shoulder.
 */

export type Point2D = [number, number];

export interface Arm {
  shoulder: Point2D;
  elbow: Point2D;
  wrist: Point2D;
  tip?: Point2D;
}

export interface GhostArmResult {
  me: Arm;
  right: Arm;
}

/** Upper-arm and forearm length as a ratio of torso length (shoulder-mid to hip-mid). */
export interface ArmBones {
  upper: number;
  fore: number;
}

/** One member's typical arm bone ratios over a clip, per side (`null` when too few clean frames). */
export interface BodyBones {
  L: ArmBones | null;
  R: ArmBones | null;
}

export interface WristArrow {
  shaft: [Point2D, Point2D];
  head: [Point2D, Point2D, Point2D];
}

export type ShapeVerdict = 'agree' | 'disagree' | 'unknown';

export interface ShapeCheckResult {
  verdict: ShapeVerdict;
  /** Circular elevation difference in degrees `[0, 180]` when 2D geometry is measurable, else `null`. */
  diffDeg: number | null;
}

export type OverlayReason =
  | 'drawn'
  | 'timing'
  | 'not-judgeable'
  | 'ref-weak'
  | 'own-label-contradicts'
  | 'own-on-target'
  | 'no-ref'
  | 'transfer-failed';

export interface OverlayConfidenceInput {
  timing: boolean;
  target: string | null | undefined;
  /** Whether a usable reference member was found (false when no candidates, all rejected, or ref meta missing). */
  hasRef: boolean;
  /** 2D check of the chosen reference's arm against `target`, or `null` when no reference was evaluated. */
  refCheck: ShapeCheckResult | null;
  /** 2D check of the member's own arm against their own sheet label (`cell.L` / `cell.R`), or `null` when unavailable. */
  ownCheck: ShapeCheckResult | null;
  /**
   * 2D check of the member's own arm against `target` (omitted or `null` when unavailable). When it
   * already agrees within `GREEN_ARM_MAX_DIFF_DEG`, the photo shows no visible slip, and a green arm
   * drawn over a near-identical red one would only confuse.
   */
  ownTargetCheck?: ShapeCheckResult | null;
  /** Whether `ghostArm` succeeded in transferring the reference arm onto the member (defaults to `true`). */
  transferOk?: boolean;
}

export interface OverlayConfidenceResult {
  drawGreen: boolean;
  reason: OverlayReason;
}

export interface PickReferenceResult {
  member: string | null;
  verdict: ShapeVerdict | null;
  /** True when at least one candidate was evaluated and every evaluated candidate disagreed. */
  rejected: boolean;
}

const BONE_QUANTILE = 0.9;
const MIN_BONE_SAMPLES = 15;
/** Ratios below this are persistently foreshortened or glitched (fall back to torso-ratio scaling). */
export const MIN_BONE_RATIO = 0.3;
/** Ratios above this are keypoint glitches (an upper arm is never 1.5x the torso). */
export const MAX_BONE_RATIO = 1.5;
/** Maximum stretch of a reference bone relative to its typical length (bent-over torso allowance). */
const MAX_BONE_STRETCH = 1.4;

/** Straight, in-plane arm shapes whose 2D shoulder->wrist elevation can be verified against the label. */
const STRAIGHT_IN_PLANE_ELEVATION_DEG: Readonly<Record<string, number>> = {
  up: 90,
  'high diagonal out': 45,
  'T side': 0,
  'low diagonal out': -45,
  down: -90,
};

const FORESHORTENED_ARM_RATIO = 0.35;
const SIDE_ON_SHOULDER_RATIO = 0.15;
const MIN_STRAIGHT_ELBOW_DEG = 110;
const SHAPE_AGREE_DEG = 45;
const SHAPE_DISAGREE_DEG = 67.5;
/** Strict 2D angle tolerance required on the chosen reference before drawing a green arm overlay. */
export const GREEN_ARM_MAX_DIFF_DEG = 30;

const MIN_SCALE = 0.5;
const MAX_SCALE = 2;
const EPS = 1e-6;

const ARROW_MIN_PX = 28;
const ARROW_MIN_HEIGHT_FRACTION = 0.06;
const ARROW_HEAD_FRACTION = 0.24;
const ARROW_HEAD_MIN_PX = 9;
const ARROW_HEAD_MAX_PX = 20;

function isValidArmBones(bones: ArmBones | null | undefined): bones is ArmBones {
  return Boolean(
    bones &&
      Number.isFinite(bones.upper) &&
      Number.isFinite(bones.fore) &&
      bones.upper >= MIN_BONE_RATIO &&
      bones.upper < MAX_BONE_RATIO &&
      bones.fore >= MIN_BONE_RATIO &&
      bones.fore < MAX_BONE_RATIO,
  );
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function mid(a: Point2D, b: Point2D): Point2D {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

function toSourceMap(
  points: readonly OverlayPoint[],
  joints: readonly OverlayJointName[],
  width: number,
  height: number,
): Map<string, Point2D> {
  const map = new Map<string, Point2D>();
  const n = Math.min(points.length, joints.length);
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (!p) continue;
    const x = p[0] * width;
    const y = p[1] * height;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    map.set(joints[i]!, [x, y]);
  }
  return map;
}

function readArm(byName: Map<string, Point2D>, side: 'L' | 'R'): Arm | null {
  const prefix = side === 'L' ? 'l_' : 'r_';
  const shoulder = byName.get(`${prefix}shoulder`);
  const elbow = byName.get(`${prefix}elbow`);
  const wrist = byName.get(`${prefix}wrist`);
  if (!shoulder || !elbow || !wrist) return null;
  const tip = byName.get(`${prefix}middle_tip`);
  return tip ? { shoulder, elbow, wrist, tip } : { shoulder, elbow, wrist };
}

function torsoLength(byName: Map<string, Point2D>): number | null {
  const lSh = byName.get('l_shoulder');
  const rSh = byName.get('r_shoulder');
  const lHip = byName.get('l_hip');
  const rHip = byName.get('r_hip');
  if (!lSh || !rSh || !lHip || !rHip) return null;
  const len = dist(mid(lSh, rSh), mid(lHip, rHip));
  return len > EPS ? len : null;
}

function shoulderWidth(byName: Map<string, Point2D>): number | null {
  const lSh = byName.get('l_shoulder');
  const rSh = byName.get('r_shoulder');
  if (!lSh || !rSh) return null;
  const len = dist(lSh, rSh);
  return len > EPS ? len : null;
}

function bodyScaleRatio(meMap: Map<string, Point2D>, refMap: Map<string, Point2D>): number | null {
  const meTorso = torsoLength(meMap);
  const refTorso = torsoLength(refMap);
  if (meTorso !== null && refTorso !== null) {
    return meTorso / refTorso;
  }
  const meSh = shoulderWidth(meMap);
  const refSh = shoulderWidth(refMap);
  if (meSh !== null && refSh !== null) {
    return meSh / refSh;
  }
  return null;
}

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[idx]!;
}

/**
 * Extracts one member's own arm in source video pixels without requiring a reference pose
 * (used for timing-only overlays).
 */
export function extractArm(
  points: readonly OverlayPoint[],
  side: 'L' | 'R',
  joints: readonly OverlayJointName[],
  video: { width: number; height: number },
): Arm | null {
  const { width, height } = video;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return readArm(toSourceMap(points, joints, width, height), side);
}

function readPtPx(
  pts: readonly OverlayPoint[],
  idx: number,
  w: number,
  h: number,
): Point2D | null {
  if (idx < 0 || idx >= pts.length) return null;
  const p = pts[idx];
  if (!p) return null;
  const x = p[0] * w;
  const y = p[1] * h;
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

/**
 * Typical (p90) upper-arm and forearm length of one member, each as a ratio of the torso length in
 * the same frame. A 2D arm is shorter than its true length whenever it points toward the camera, so
 * a high quantile over the whole clip approximates the un-foreshortened bone length.
 */
export function armBoneRatios(
  frames: Iterable<readonly OverlayPoint[] | null>,
  joints: readonly OverlayJointName[],
  video: { width: number; height: number },
): BodyBones {
  const { width: w, height: h } = video;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { L: null, R: null };
  }
  const jIdx = (name: string) => joints.indexOf(name);
  const iLSh = jIdx('l_shoulder');
  const iRSh = jIdx('r_shoulder');
  const iLHip = jIdx('l_hip');
  const iRHip = jIdx('r_hip');
  if (iLSh < 0 || iRSh < 0 || iLHip < 0 || iRHip < 0) {
    return { L: null, R: null };
  }
  const iLEl = jIdx('l_elbow');
  const iLWr = jIdx('l_wrist');
  const iREl = jIdx('r_elbow');
  const iRWr = jIdx('r_wrist');

  const upperL: number[] = [];
  const foreL: number[] = [];
  const upperR: number[] = [];
  const foreR: number[] = [];

  for (const pts of frames) {
    if (!pts) continue;
    const lSh = readPtPx(pts, iLSh, w, h);
    const rSh = readPtPx(pts, iRSh, w, h);
    const lHip = readPtPx(pts, iLHip, w, h);
    const rHip = readPtPx(pts, iRHip, w, h);
    if (!lSh || !rSh || !lHip || !rHip) continue;
    const torso = Math.hypot((lSh[0] + rSh[0] - lHip[0] - rHip[0]) * 0.5, (lSh[1] + rSh[1] - lHip[1] - rHip[1]) * 0.5);
    if (!(torso > EPS)) continue;

    if (iLEl >= 0 && iLWr >= 0) {
      const el = readPtPx(pts, iLEl, w, h);
      const wr = readPtPx(pts, iLWr, w, h);
      if (el && wr) {
        const u = Math.hypot(lSh[0] - el[0], lSh[1] - el[1]) / torso;
        const f = Math.hypot(el[0] - wr[0], el[1] - wr[1]) / torso;
        if (u > EPS && u < MAX_BONE_RATIO) upperL.push(u);
        if (f > EPS && f < MAX_BONE_RATIO) foreL.push(f);
      }
    }
    if (iREl >= 0 && iRWr >= 0) {
      const el = readPtPx(pts, iREl, w, h);
      const wr = readPtPx(pts, iRWr, w, h);
      if (el && wr) {
        const u = Math.hypot(rSh[0] - el[0], rSh[1] - el[1]) / torso;
        const f = Math.hypot(el[0] - wr[0], el[1] - wr[1]) / torso;
        if (u > EPS && u < MAX_BONE_RATIO) upperR.push(u);
        if (f > EPS && f < MAX_BONE_RATIO) foreR.push(f);
      }
    }
  }

  const pick = (upper: number[], fore: number[]): ArmBones | null => {
    if (upper.length < MIN_BONE_SAMPLES || fore.length < MIN_BONE_SAMPLES) return null;
    const uq = quantile(upper, BONE_QUANTILE);
    const fq = quantile(fore, BONE_QUANTILE);
    if (uq < MIN_BONE_RATIO || fq < MIN_BONE_RATIO) return null;
    return { upper: uq, fore: fq };
  };
  return { L: pick(upperL, foreL), R: pick(upperR, foreR) };
}

/** True when `shape` is one of the five straight, in-plane arm shapes that 2D elevation can verify. */
export function isJudgeableShape(shape: string | null | undefined): boolean {
  return Boolean(shape && Object.prototype.hasOwnProperty.call(STRAIGHT_IN_PLANE_ELEVATION_DEG, shape));
}

/** Circular angular difference in `[0, 180]` degrees. */
function circularAngleDiffDeg(a: number, b: number): number {
  return Math.abs(((((a - b) % 360) + 540) % 360) - 180);
}

/**
 * Checks whether a member's 2D arm keypoints agree with a straight, in-plane target shape.
 *
 * - Only the five straight in-plane shapes are judged (`up` 90°, `high diagonal out` 45°,
 *   `T side` 0°, `low diagonal out` -45°, `down` -90°); everything else returns
 *   `{ verdict: 'unknown', diffDeg: null }`.
 * - Side-on poses (`|l_shoulder.x - r_shoulder.x| < 0.15 * torso`), foreshortened 2D arms
 *   (`|wrist - shoulder| < 0.35 * torso`), bent elbows (2D inner angle < 110°), or missing joints
 *   return `{ verdict: 'unknown', diffDeg: null }`.
 * - Uses outward-signed horizontal offset from the shoulders so an arm crossing the chest does not
 *   masquerade as `T side` / `diagonal out`, and handles back-facing dancers automatically.
 * - Circular difference `<= 45°` -> `'agree'`; `> 67.5°` -> `'disagree'`; in between -> `'unknown'`
 *   (with `diffDeg` reported whenever geometry was measurable).
 */
export function armAgreesWithShape(
  points: readonly OverlayPoint[],
  joints: readonly OverlayJointName[],
  video: { width: number; height: number },
  side: 'L' | 'R',
  shape: string | null | undefined,
): ShapeCheckResult {
  if (!shape || !Object.prototype.hasOwnProperty.call(STRAIGHT_IN_PLANE_ELEVATION_DEG, shape)) {
    return { verdict: 'unknown', diffDeg: null };
  }
  const targetDeg = STRAIGHT_IN_PLANE_ELEVATION_DEG[shape]!;
  const { width, height } = video;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { verdict: 'unknown', diffDeg: null };
  }
  const byName = toSourceMap(points, joints, width, height);
  const lSh = byName.get('l_shoulder');
  const rSh = byName.get('r_shoulder');
  const torso = torsoLength(byName);
  const prefix = side === 'L' ? 'l_' : 'r_';
  const shoulder = side === 'L' ? lSh : rSh;
  const wrist = byName.get(`${prefix}wrist`);
  if (!lSh || !rSh || !shoulder || !wrist || torso === null) {
    return { verdict: 'unknown', diffDeg: null };
  }
  if (Math.abs(lSh[0] - rSh[0]) < SIDE_ON_SHOULDER_RATIO * torso) {
    return { verdict: 'unknown', diffDeg: null };
  }
  const dx = wrist[0] - shoulder[0];
  const dy = wrist[1] - shoulder[1];
  const armLen = Math.hypot(dx, dy);
  if (armLen < FORESHORTENED_ARM_RATIO * torso) {
    return { verdict: 'unknown', diffDeg: null };
  }
  const elbow = byName.get(`${prefix}elbow`);
  if (elbow) {
    const ux = shoulder[0] - elbow[0];
    const uy = shoulder[1] - elbow[1];
    const vx = wrist[0] - elbow[0];
    const vy = wrist[1] - elbow[1];
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu > EPS && lv > EPS) {
      const cosTheta = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)));
      const elbowDeg = (Math.acos(cosTheta) * 180) / Math.PI;
      if (elbowDeg < MIN_STRAIGHT_ELBOW_DEG) {
        return { verdict: 'unknown', diffDeg: null };
      }
    }
  }
  const outSign = side === 'L' ? Math.sign(lSh[0] - rSh[0]) : Math.sign(rSh[0] - lSh[0]);
  const outDx = dx * outSign;
  const elevDeg = (Math.atan2(-dy, outDx) * 180) / Math.PI;
  const diff = circularAngleDiffDeg(elevDeg, targetDeg);
  if (diff <= SHAPE_AGREE_DEG) return { verdict: 'agree', diffDeg: diff };
  if (diff > SHAPE_DISAGREE_DEG) return { verdict: 'disagree', diffDeg: diff };
  return { verdict: 'unknown', diffDeg: diff };
}

/**
 * Decides whether a feedback photo is confident enough to draw the transferred green reference arm.
 *
 * Reference photo selection stays permissive (`pickReference`: first non-`'disagree'` candidate),
 * while drawing the green arm requires all of (own-photo doubts are reported before the others):
 * - non-timing slip;
 * - target shape is one of the five straight, in-plane shapes verifiable in 2D;
 * - a usable reference exists whose 2D check is `'agree'` with `diffDeg <= GREEN_ARM_MAX_DIFF_DEG` (30°);
 * - the member's own 2D arm does not contradict their own sheet label (`ownCheck.verdict !== 'disagree'`);
 * - the member's own 2D arm is not already on the target (`ownTargetCheck` agree within 30°);
 * - 2D transfer (`ghostArm`) succeeded.
 */
export function overlayConfidence(input: OverlayConfidenceInput): OverlayConfidenceResult {
  if (input.timing) {
    return { drawGreen: false, reason: 'timing' };
  }
  // Doubts about our own reading of the member's photo come first: they hold whatever the
  // reference or the target shape is (the photo then gets the neutral "check the video" look).
  if (input.ownCheck?.verdict === 'disagree') {
    return { drawGreen: false, reason: 'own-label-contradicts' };
  }
  if (
    input.ownTargetCheck?.verdict === 'agree' &&
    input.ownTargetCheck.diffDeg !== null &&
    input.ownTargetCheck.diffDeg <= GREEN_ARM_MAX_DIFF_DEG
  ) {
    return { drawGreen: false, reason: 'own-on-target' };
  }
  if (!isJudgeableShape(input.target)) {
    return { drawGreen: false, reason: 'not-judgeable' };
  }
  if (!input.hasRef) {
    return { drawGreen: false, reason: 'no-ref' };
  }
  if (
    !input.refCheck ||
    input.refCheck.verdict !== 'agree' ||
    input.refCheck.diffDeg === null ||
    !Number.isFinite(input.refCheck.diffDeg) ||
    input.refCheck.diffDeg > GREEN_ARM_MAX_DIFF_DEG
  ) {
    return { drawGreen: false, reason: 'ref-weak' };
  }
  if (input.transferOk === false) {
    return { drawGreen: false, reason: 'transfer-failed' };
  }
  return { drawGreen: true, reason: 'drawn' };
}

/**
 * Picks the best reference candidate given ordered candidates and their 2D shape verdicts:
 * prefers the first `'agree'`, otherwise the first `'unknown'`. When no candidate is usable and at
 * least one candidate disagreed, returns `{ member: null, verdict: null, rejected: true }`.
 */
export function pickReference(
  candidates: readonly string[],
  verdicts: Readonly<Record<string, ShapeVerdict | null | undefined>>,
): PickReferenceResult {
  for (const member of candidates) {
    if (verdicts[member] === 'agree') {
      return { member, verdict: 'agree', rejected: false };
    }
  }
  for (const member of candidates) {
    if (verdicts[member] === 'unknown') {
      return { member, verdict: 'unknown', rejected: false };
    }
  }
  const rejected = candidates.some((member) => verdicts[member] === 'disagree');
  return { member: null, verdict: null, rejected };
}

/**
 * One reference bone re-drawn for the member: the reference bone's direction, its foreshortening
 * (2D length / the reference's own typical length, capped at 1.4x for bent-over torsos), and the
 * member's own typical length. Does not depend on the member's current (wrong) arm length.
 */
function transferBone(v: Point2D, refFull: number, meFull: number): Point2D {
  const len = Math.hypot(v[0], v[1]);
  if (len <= EPS || refFull <= EPS) return [0, 0];
  const shown = Math.min(len / refFull, MAX_BONE_STRETCH) * meFull;
  return [(v[0] / len) * shown, (v[1] / len) * shown];
}

/**
 * Computes the member's own arm (`me`) and the reference teammate's arm transferred onto the
 * member's shoulder at the member's body scale (`right`), both in source video pixels.
 *
 * With `bones`, each bone keeps the reference's direction and foreshortening but takes the member's
 * own typical length (see `armBoneRatios`); without them the whole arm is scaled by the torso ratio.
 *
 * Returns `null` when required arm joints or body-scale anchors are missing, or when the scale
 * ratio falls outside `0.5..2`.
 */
export function ghostArm(
  me: readonly OverlayPoint[],
  ref: readonly OverlayPoint[],
  side: 'L' | 'R',
  joints: readonly OverlayJointName[],
  video: { width: number; height: number },
  bones?: { me: BodyBones | null; ref: BodyBones | null },
): GhostArmResult | null {
  const { width, height } = video;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const meMap = toSourceMap(me, joints, width, height);
  const refMap = toSourceMap(ref, joints, width, height);

  const meArm = readArm(meMap, side);
  const refArm = readArm(refMap, side);
  if (!meArm || !refArm) return null;

  const s = bodyScaleRatio(meMap, refMap);
  if (s === null || !Number.isFinite(s) || s < MIN_SCALE || s > MAX_SCALE) {
    return null;
  }

  const upperV: Point2D = [refArm.elbow[0] - refArm.shoulder[0], refArm.elbow[1] - refArm.shoulder[1]];
  const foreV: Point2D = [refArm.wrist[0] - refArm.elbow[0], refArm.wrist[1] - refArm.elbow[1]];

  // Preferred: per-bone lengths from each member's own clip-wide proportions. Fallback: scale the
  // whole reference arm by the torso ratio.
  const meBones = bones?.me?.[side] ?? null;
  const refBones = bones?.ref?.[side] ?? null;
  const meTorso = torsoLength(meMap);
  const refTorso = torsoLength(refMap);
  let upper: Point2D;
  let fore: Point2D;
  let handScale: number;
  if (isValidArmBones(meBones) && isValidArmBones(refBones) && meTorso !== null && refTorso !== null) {
    upper = transferBone(upperV, refBones.upper * refTorso, meBones.upper * meTorso);
    fore = transferBone(foreV, refBones.fore * refTorso, meBones.fore * meTorso);
    const foreVLen = Math.hypot(foreV[0], foreV[1]);
    const foreDrawnLen = Math.hypot(fore[0], fore[1]);
    const rawHandScale = foreVLen > EPS ? foreDrawnLen / foreVLen : s;
    handScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, rawHandScale));
  } else {
    upper = [upperV[0] * s, upperV[1] * s];
    fore = [foreV[0] * s, foreV[1] * s];
    handScale = s;
  }

  const shoulder: Point2D = [meArm.shoulder[0], meArm.shoulder[1]];
  const elbow: Point2D = [shoulder[0] + upper[0], shoulder[1] + upper[1]];
  const wrist: Point2D = [elbow[0] + fore[0], elbow[1] + fore[1]];

  const right: Arm = { shoulder, elbow, wrist };
  if (refArm.tip) {
    const hX = refArm.tip[0] - refArm.wrist[0];
    const hY = refArm.tip[1] - refArm.wrist[1];
    right.tip = [wrist[0] + hX * handScale, wrist[1] + hY * handScale];
  }

  return { me: meArm, right };
}

/** Clips segment `a -> b` to `[minX, maxX] x [minY, maxY]` along its own line (Liang-Barsky). */
function clipSegmentToRect(
  a: Point2D,
  b: Point2D,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): [Point2D, Point2D] | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a[0] - minX],
    [dx, maxX - a[0]],
    [-dy, a[1] - minY],
    [dy, maxY - a[1]],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) <= EPS) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t1 <= t0) return null;
  return [
    [a[0] + t0 * dx, a[1] + t0 * dy],
    [a[0] + t1 * dx, a[1] + t1 * dy],
  ];
}

/**
 * "Move your hand here": from my wrist toward the target wrist (both in photo pixels), or `null`
 * when the two wrists are closer than `max(28, 0.06 * out.height)` photo pixels or the arrow falls
 * outside the photo rectangle. Clips along the arrow's true direction (never bends at edges).
 */
export function wristArrow(
  me: Arm,
  right: Arm,
  out: { width: number; height: number },
  pad = 4,
): WristArrow | null {
  if (!(out.width > 0 && out.height > 0)) return null;
  const dx = right.wrist[0] - me.wrist[0];
  const dy = right.wrist[1] - me.wrist[1];
  const len = Math.hypot(dx, dy);
  const minLen = Math.max(ARROW_MIN_PX, ARROW_MIN_HEIGHT_FRACTION * out.height);
  if (!Number.isFinite(len) || len < minLen) return null;
  const ux = dx / len;
  const uy = dy / len;
  const inset = Math.min(len * 0.12, 10);
  const rawStart: Point2D = [me.wrist[0] + ux * inset, me.wrist[1] + uy * inset];
  const rawEnd: Point2D = [right.wrist[0] - ux * inset, right.wrist[1] - uy * inset];
  const px = Math.min(pad, out.width / 2);
  const py = Math.min(pad, out.height / 2);
  const clipped = clipSegmentToRect(rawStart, rawEnd, px, py, out.width - px, out.height - py);
  if (!clipped) return null;
  const [start, end] = clipped;
  const visLen = dist(start, end);
  if (visLen < ARROW_HEAD_MIN_PX) return null;
  const h = Math.min(ARROW_HEAD_MAX_PX, Math.max(ARROW_HEAD_MIN_PX, Math.min(len, visLen) * ARROW_HEAD_FRACTION));
  // two barbs at +-30 degrees behind the tip along the true shaft direction
  const c = Math.cos(Math.PI / 6);
  const sn = Math.sin(Math.PI / 6);
  const b1: Point2D = [end[0] - h * (ux * c - uy * sn), end[1] - h * (uy * c + ux * sn)];
  const b2: Point2D = [end[0] - h * (ux * c + uy * sn), end[1] - h * (uy * c - ux * sn)];
  return { shaft: [start, end], head: [b1, end, b2] };
}

/** Maps a source-video pixel point into the cropped & scaled JPEG photo's pixel space. */
export function toPhoto(
  p: readonly [number, number],
  crop: Pick<PixelCrop, 'x' | 'y' | 'width' | 'height'>,
  out: { width: number; height: number },
): Point2D {
  if (!(crop.width > 0 && crop.height > 0)) return [0, 0];
  return [((p[0] - crop.x) / crop.width) * out.width, ((p[1] - crop.y) / crop.height) * out.height];
}

/** Maps every joint of an `Arm` from source pixels into photo pixels. */
export function armToPhoto(
  arm: Arm,
  crop: Pick<PixelCrop, 'x' | 'y' | 'width' | 'height'>,
  out: { width: number; height: number },
): Arm {
  const mapped: Arm = {
    shoulder: toPhoto(arm.shoulder, crop, out),
    elbow: toPhoto(arm.elbow, crop, out),
    wrist: toPhoto(arm.wrist, crop, out),
  };
  if (arm.tip) mapped.tip = toPhoto(arm.tip, crop, out);
  return mapped;
}
