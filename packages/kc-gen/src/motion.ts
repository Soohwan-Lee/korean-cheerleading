import {
  BAR_COUNTS,
  POSE_ARM_ANGLES,
  STAGE_DIMENSIONS_M,
  expandRoutine,
  formationPositions,
  interpolateAngleDeg,
  parseRoutine,
  snapEaseOut,
  type ArmPoseAngles,
  type ExpandedRoutine,
  type Routine,
  type RoutinePose,
  type RoutineStep,
  type StagePoint,
} from "../../shared-domain/src/index.ts";

/**
 * Pure motion model for the 3D preview: a routine + the song's count times -> per-member body pose at any
 * time `t`. Upper body is forward kinematics from the 16-pose arm angles, lower body is two-bone IK
 * from foot targets, so the same numbers also feed the COCO-17 reference export.
 *
 * Frame: x = audience-view right (m), y = up (m), z = toward the audience (m). A dancer faces +z.
 * `ArmPoseAngles.left*` is the arm drawn on the audience-view left (x < 0).
 */

export type Vec3 = [number, number, number];

export const BODY = {
  height: 1.62,
  shoulderHalf: 0.185,
  hipHalf: 0.095,
  upperArm: 0.29,
  foreArm: 0.25,
  /** wrist -> pompom centre */
  handReach: 0.1,
  thigh: 0.41,
  shin: 0.41,
  ankle: 0.07,
  torso: 0.44,
  neck: 0.09,
  headRadius: 0.1,
  footLength: 0.22,
} as const;

export const JOINTS = [
  "pelvis", "chest", "neck", "head",
  "lShoulder", "lElbow", "lWrist", "lHand",
  "rShoulder", "rElbow", "rWrist", "rHand",
  "lHip", "lKnee", "lAnkle", "lToe",
  "rHip", "rKnee", "rAnkle", "rToe",
] as const;
export type JointName = (typeof JOINTS)[number];
export type Skeleton = Record<JointName, Vec3>;

export interface FootTarget {
  x: number;
  z: number;
  lift: number;
}

export interface BodyInput {
  arms: ArmPoseAngles;
  /** how far the pelvis sinks below standing height (m) */
  hipDrop: number;
  /** lateral pelvis shift (m) */
  shift: number;
  lFoot: FootTarget;
  rFoot: FootTarget;
  /** head nod forward (m) */
  nod: number;
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

/** Knee/elbow position for a two-bone chain `a -> b -> c` that bends toward `pole`. */
export function solveTwoBone(a: Vec3, c: Vec3, l1: number, l2: number, pole: Vec3): Vec3 {
  const toTarget = sub(c, a);
  const d = clamp(len(toTarget), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  const dir = norm(toTarget);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const poleOrtho = sub(pole, scale(dir, dot(pole, dir)));
  const side = norm(len(poleOrtho) < 1e-6 ? [0, 0, 1] : poleOrtho);
  return add(add(a, scale(dir, along)), scale(side, h));
}

/** Frontal-plane arm direction; bent arms swing the forearm toward the camera so clasps read in 3D. */
function armChain(shoulder: Vec3, upperDeg: number, foreDeg: number): { elbow: Vec3; wrist: Vec3; hand: Vec3 } {
  const u: Vec3 = [Math.cos(rad(upperDeg)), Math.sin(rad(upperDeg)), 0.04];
  const elbow = add(shoulder, scale(norm(u), BODY.upperArm));
  const delta = Math.abs(((foreDeg - upperDeg + 540) % 360) - 180); // 0 = straight, 180 = folded back
  const bend = clamp(delta / 120, 0, 1);
  const f: Vec3 = [Math.cos(rad(foreDeg)), Math.sin(rad(foreDeg)), 0.1 + 0.62 * bend];
  const fdir = norm(f);
  const wrist = add(elbow, scale(fdir, BODY.foreArm));
  return { elbow, wrist, hand: add(wrist, scale(fdir, BODY.handReach)) };
}

export function solveSkeleton(input: BodyInput): Skeleton {
  const standing = BODY.ankle + BODY.thigh + BODY.shin;
  // Wide or lifted feet: sink the pelvis just enough that both legs can reach their feet (knees bend).
  const reachCap = (foot: FootTarget, hipX: number) => {
    const dx = foot.x - hipX;
    const dz = foot.z;
    const maxLeg = 0.985 * (BODY.thigh + BODY.shin);
    return BODY.ankle + foot.lift + Math.sqrt(Math.max(0, maxLeg * maxLeg - dx * dx - dz * dz));
  };
  const hipY = Math.min(
    standing - 0.02 - input.hipDrop,
    reachCap(input.lFoot, input.shift - BODY.hipHalf),
    reachCap(input.rFoot, input.shift + BODY.hipHalf),
  );
  const pelvis: Vec3 = [input.shift, hipY, 0];
  const shoulderY = hipY + BODY.torso;
  const chest: Vec3 = [input.shift, shoulderY - 0.1, 0.005];
  const neck: Vec3 = [input.shift, shoulderY + BODY.neck, 0.01 + input.nod * 0.5];
  const head: Vec3 = [input.shift, shoulderY + BODY.neck + 0.115, 0.02 + input.nod];

  const lShoulder: Vec3 = [input.shift - BODY.shoulderHalf, shoulderY, 0];
  const rShoulder: Vec3 = [input.shift + BODY.shoulderHalf, shoulderY, 0];
  const l = armChain(lShoulder, input.arms.leftUpper, input.arms.leftForearm);
  const r = armChain(rShoulder, input.arms.rightUpper, input.arms.rightForearm);

  const lHip: Vec3 = [input.shift - BODY.hipHalf, hipY, 0];
  const rHip: Vec3 = [input.shift + BODY.hipHalf, hipY, 0];
  const lAnkle: Vec3 = [input.lFoot.x, BODY.ankle + input.lFoot.lift, input.lFoot.z];
  const rAnkle: Vec3 = [input.rFoot.x, BODY.ankle + input.rFoot.lift, input.rFoot.z];
  const lKnee = solveTwoBone(lHip, lAnkle, BODY.thigh, BODY.shin, [-0.15, 0.05, 1]);
  const rKnee = solveTwoBone(rHip, rAnkle, BODY.thigh, BODY.shin, [0.15, 0.05, 1]);
  const toe = (ankle: Vec3, outward: number): Vec3 => add(ankle, [outward * 0.03, -BODY.ankle + 0.02, BODY.footLength * 0.75]);

  return {
    pelvis, chest, neck, head,
    lShoulder, lElbow: l.elbow, lWrist: l.wrist, lHand: l.hand,
    rShoulder, rElbow: r.elbow, rWrist: r.wrist, rHand: r.hand,
    lHip, lKnee, lAnkle, lToe: toe(lAnkle, -1),
    rHip, rKnee, rAnkle, rToe: toe(rAnkle, 1),
  };
}

/** COCO-17 keypoints (front view) in metres, in COCO order. */
export function cocoKeypoints(s: Skeleton): Vec3[] {
  const h = s.head;
  const r = BODY.headRadius;
  return [
    [h[0], h[1] - 0.01, h[2] + r], // nose
    [h[0] - 0.035, h[1] + 0.03, h[2] + r * 0.9], // leftEye = viewer-left
    [h[0] + 0.035, h[1] + 0.03, h[2] + r * 0.9],
    [h[0] - r * 0.95, h[1], h[2]],
    [h[0] + r * 0.95, h[1], h[2]],
    s.lShoulder, s.rShoulder, s.lElbow, s.rElbow, s.lWrist, s.rWrist,
    s.lHip, s.rHip, s.lKnee, s.rKnee, s.lAnkle, s.rAnkle,
  ];
}

// ---------------------------------------------------------------------------------------------
// Time -> body pose
// ---------------------------------------------------------------------------------------------

export interface PlaybackModel {
  routine: Routine;
  expanded: ExpandedRoutine;
  countTimes: number[];
  formations: StagePoint[][];
  /** median count period (s) used to extrapolate before the first and after the last count */
  period: number;
  totalCounts: number;
}

export function buildPlayback(routineInput: Routine, countTimes: readonly number[]): PlaybackModel {
  const routine = parseRoutine(routineInput);
  const expanded = expandRoutine(routine);
  const total = routine.bars.length * BAR_COUNTS;
  if (countTimes.length < total) throw new RangeError(`countTimes needs ${total} entries (got ${countTimes.length}).`);
  const times = countTimes.slice(0, total);
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0);
  gaps.sort((a, b) => a - b);
  const period = gaps.length ? gaps[gaps.length >> 1] : 60 / routine.bpm;
  return {
    routine,
    expanded,
    countTimes: times,
    formations: routine.bars.map((bar) => formationPositions(bar.formation, routine.members.length)),
    period,
    totalCounts: total,
  };
}

export interface CountCoord {
  /** index of the count whose beat started most recently (-1 = pre-roll) */
  k: number;
  /** 0..1 progress to the next count */
  frac: number;
  /** length of the current count (s) */
  period: number;
}

export function countCoord(model: PlaybackModel, t: number): CountCoord {
  const times = model.countTimes;
  const n = times.length;
  if (t < times[0]) {
    const start = times[0] - model.period;
    return { k: -1, frac: clamp((t - start) / model.period, 0, 1), period: model.period };
  }
  if (t >= times[n - 1]) {
    return { k: n - 1, frac: clamp((t - times[n - 1]) / model.period, 0, 1), period: model.period };
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const period = times[lo + 1] - times[lo];
  return { k: lo, frac: (t - times[lo]) / period, period };
}

export const SNAP_SECONDS = 0.17;

function poseAt(model: PlaybackModel, member: number, k: number): RoutinePose {
  for (let i = Math.min(k, model.totalCounts - 1); i >= 0; i--) {
    const cell = model.expanded.cells[member][i];
    if (cell) return cell.pose;
  }
  return "neutral";
}

function stepAt(model: PlaybackModel, member: number, k: number): RoutineStep {
  if (k < 0 || k >= model.totalCounts) return "hold";
  return model.expanded.cells[member][k]?.step ?? "hold";
}

function lerpAngles(from: ArmPoseAngles, to: ArmPoseAngles, s: number): ArmPoseAngles {
  return {
    leftUpper: interpolateAngleDeg(from.leftUpper, to.leftUpper, s),
    leftForearm: interpolateAngleDeg(from.leftForearm, to.leftForearm, s),
    rightUpper: interpolateAngleDeg(from.rightUpper, to.rightUpper, s),
    rightForearm: interpolateAngleDeg(from.rightForearm, to.rightForearm, s),
  };
}

/**
 * Arms hold the pose of count k and snap into the pose of count k+1 so that they ARRIVE on the beat
 * of k+1 (fast ease-out over `SNAP_SECONDS`), then hold.
 */
export function armsAt(model: PlaybackModel, member: number, coord: CountCoord): { arms: ArmPoseAngles; pose: RoutinePose } {
  const from = coord.k < 0 ? "neutral" : poseAt(model, member, coord.k);
  const to = poseAt(model, member, Math.min(coord.k + 1, model.totalCounts - 1));
  const snapFrac = Math.min(0.62, SNAP_SECONDS / coord.period);
  const s = coord.k >= model.totalCounts - 1 ? 0 : clamp((coord.frac - (1 - snapFrac)) / snapFrac, 0, 1);
  const eased = snapEaseOut(s);
  const next = POSE_ARM_ANGLES[to];
  const arms = lerpAngles(POSE_ARM_ANGLES[from], next, eased);
  // Tiny settle after the hit so a hold does not look frozen: decays within ~0.12 s.
  if (coord.k >= 0 && coord.frac * coord.period < 0.12) {
    const prev = coord.k > 0 ? poseAt(model, member, coord.k - 1) : "neutral";
    const settle = Math.sin((coord.frac * coord.period) / 0.12 * Math.PI) * (1 - (coord.frac * coord.period) / 0.12) * 0.07;
    if (prev !== from) {
      const a = POSE_ARM_ANGLES[from];
      const b = POSE_ARM_ANGLES[prev];
      arms.leftUpper += (a.leftUpper - b.leftUpper) * settle;
      arms.rightUpper += (a.rightUpper - b.rightUpper) * settle;
      arms.leftForearm += (a.leftForearm - b.leftForearm) * settle;
      arms.rightForearm += (a.rightForearm - b.rightForearm) * settle;
    }
  }
  return { arms, pose: eased > 0.5 ? to : from };
}

interface Stance {
  lx: number;
  rx: number;
  shift: number;
}

const NATURAL_X = BODY.hipHalf + 0.05;

function stanceFor(step: RoutineStep): Stance {
  switch (step) {
    case "step-left": return { lx: -NATURAL_X - 0.26, rx: NATURAL_X, shift: -0.09 };
    case "step-right": return { lx: -NATURAL_X, rx: NATURAL_X + 0.26, shift: 0.09 };
    case "v-step": return { lx: -NATURAL_X - 0.15, rx: NATURAL_X + 0.15, shift: 0 };
    case "jump": return { lx: -NATURAL_X - 0.02, rx: NATURAL_X + 0.02, shift: 0 };
    default: return { lx: -NATURAL_X, rx: NATURAL_X, shift: 0 };
  }
}

export function footwork(
  prev: RoutineStep,
  cur: RoutineStep,
  next: RoutineStep,
  coord: CountCoord,
  k: number,
): Pick<BodyInput, "hipDrop" | "shift" | "lFoot" | "rFoot" | "nod"> {
  const { frac } = coord;
  const a = stanceFor(prev);
  const b = stanceFor(cur);
  const blend = smooth(frac / 0.65);
  const lx = a.lx + (b.lx - a.lx) * blend;
  const rx = a.rx + (b.rx - a.rx) * blend;
  const shift = a.shift + (b.shift - a.shift) * blend;

  const impact = (amount: number) => amount * Math.max(0, 1 - frac * 1.7) ** 2;
  let hipDrop = cur === "hold" ? impact(0.012) : impact(cur === "bounce" ? 0.055 : 0.032);
  let lLift = 0;
  let rLift = 0;
  let lz = 0;
  let rz = 0;

  if (cur === "march") {
    const left = k % 2 === 0;
    const lift = 0.14 * Math.sin(Math.PI * clamp(frac / 0.9, 0, 1));
    if (left) {
      lLift = lift;
      lz = 0.05 * Math.sin(Math.PI * clamp(frac / 0.9, 0, 1));
    } else {
      rLift = lift;
      rz = 0.05 * Math.sin(Math.PI * clamp(frac / 0.9, 0, 1));
    }
  } else if (cur === "step-left") {
    lLift = 0.07 * Math.sin(Math.PI * clamp(frac / 0.65, 0, 1));
  } else if (cur === "step-right") {
    rLift = 0.07 * Math.sin(Math.PI * clamp(frac / 0.65, 0, 1));
  } else if (cur === "v-step") {
    hipDrop = impact(0.05);
  }

  // Jump: apex on the beat. Take-off during the end of the previous count, landing right after.
  let air = 0;
  if (cur === "jump" && frac < 0.45) air = 0.2 * (1 - (frac / 0.45) ** 2);
  else if (next === "jump" && frac > 0.55) air = 0.2 * (1 - ((1 - frac) / 0.45) ** 2);
  if (cur === "jump" && frac >= 0.45) hipDrop = Math.max(hipDrop, 0.07 * Math.sin(Math.PI * clamp((frac - 0.45) / 0.45, 0, 1)));
  if (air > 0) {
    lLift += air * 0.95;
    rLift += air * 0.95;
    hipDrop -= air;
  }

  return {
    hipDrop,
    shift,
    lFoot: { x: lx, z: lz, lift: lLift },
    rFoot: { x: rx, z: rz, lift: rLift },
    nod: cur === "hold" ? 0.004 : 0.016 * Math.max(0, 1 - frac * 2.2),
  };
}

export interface MemberFrame {
  /** stage position in metres: x audience-right, depth away from the audience (0 = front edge) */
  x: number;
  depth: number;
  body: BodyInput;
  pose: RoutinePose;
  step: RoutineStep;
  moving: boolean;
  /** metres travelled in the current formation move (drives the walking gait) */
  travelled: number;
}

const toStage = (p: StagePoint) => ({
  x: (p.x * STAGE_DIMENSIONS_M.width) / 2,
  depth: p.y * STAGE_DIMENSIONS_M.depth,
});

function positionAt(model: PlaybackModel, member: number, coord: CountCoord): { x: number; depth: number; moving: boolean; travelled: number } {
  const k = Math.max(coord.k, 0);
  const bar = Math.floor(k / BAR_COUNTS);
  const current = toStage(model.formations[bar][member]);
  const spec = model.routine.bars[bar];
  if (coord.k < 0 || bar === 0 || spec.transitionCounts === 0) return { ...current, moving: false, travelled: 0 };
  const c = (k % BAR_COUNTS) + coord.frac;
  if (c >= spec.transitionCounts) return { ...current, moving: false, travelled: 0 };
  const from = toStage(model.formations[bar - 1][member]);
  const p = smooth(c / spec.transitionCounts);
  const x = from.x + (current.x - from.x) * p;
  const depth = from.depth + (current.depth - from.depth) * p;
  const total = Math.hypot(current.x - from.x, current.depth - from.depth);
  return { x, depth, moving: total > 0.05, travelled: total * p };
}

/** Where a member stands (stage metres) at time t, including the move between formations. */
export function memberStagePosition(model: PlaybackModel, member: number, t: number): { x: number; depth: number; moving: boolean; travelled: number } {
  return positionAt(model, member, countCoord(model, t));
}

const GAIT_STRIDE_M = 0.62;

export function sampleMemberFrame(model: PlaybackModel, member: number, t: number): MemberFrame {
  const coord = countCoord(model, t);
  const { arms, pose } = armsAt(model, member, coord);
  const step = stepAt(model, member, coord.k);
  const pos = positionAt(model, member, coord);
  const legs = footwork(
    stepAt(model, member, coord.k - 1),
    step,
    stepAt(model, member, coord.k + 1),
    coord,
    Math.max(coord.k, 0) + member,
  );

  if (pos.moving) {
    // Walking gait overrides footwork while the formation changes; feet alternate every half stride.
    const phase = (pos.travelled / GAIT_STRIDE_M) * Math.PI * 2;
    const swing = Math.sin(phase);
    legs.lFoot = { x: -NATURAL_X, z: 0.2 * swing, lift: 0.1 * Math.max(0, Math.cos(phase)) };
    legs.rFoot = { x: NATURAL_X, z: -0.2 * swing, lift: 0.1 * Math.max(0, -Math.cos(phase)) };
    legs.hipDrop = 0.02 * Math.abs(Math.sin(phase));
    legs.shift = 0;
  }
  return { x: pos.x, depth: pos.depth, body: { arms, ...legs }, pose, step, moving: pos.moving, travelled: pos.travelled };
}

export function sampleAll(model: PlaybackModel, t: number): MemberFrame[] {
  return model.routine.members.map((_, member) => sampleMemberFrame(model, member, t));
}

/** Skeleton in stage-world metres (x right, y up, z toward audience) with the stage centre at z = 0. */
export function worldSkeleton(frame: MemberFrame): Skeleton {
  const local = solveSkeleton(frame.body);
  const z = STAGE_DIMENSIONS_M.depth / 2 - frame.depth;
  const out = {} as Skeleton;
  for (const name of JOINTS) {
    const p = local[name];
    out[name] = [p[0] + frame.x, p[1], p[2] + z];
  }
  return out;
}

/** Colours used for members in the 3D preview and in the exported reference. */
export const MEMBER_PALETTE = [
  "#4F8CFF", "#B28CFF", "#FF7AC6", "#2DD4D4", "#E2C08D", "#8BD450", "#FF9F6B", "#9AA7FF",
] as const;

export function memberColor(index: number): string {
  return MEMBER_PALETTE[index % MEMBER_PALETTE.length];
}

export const MIN_MEMBERS = 4;
export const MAX_MEMBERS = 20;

export function defaultMemberNames(count: number): string[] {
  if (!Number.isInteger(count) || count < MIN_MEMBERS || count > MAX_MEMBERS) {
    throw new RangeError(`인원은 ${MIN_MEMBERS}명에서 ${MAX_MEMBERS}명 사이여야 합니다.`);
  }
  return Array.from({ length: count }, (_, i) => `단원${i + 1}`);
}
