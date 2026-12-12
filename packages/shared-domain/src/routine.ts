import { BAR_COUNTS } from './index.ts';

export const ROUTINE_POSES = [
  'neutral',
  'high-v',
  'low-v',
  't',
  'diagonal-left',
  'diagonal-right',
  'touchdown',
  'clasp',
  'punch-left',
  'punch-right',
  'broken-t',
  'dagger',
  'bow-arrow-left',
  'bow-arrow-right',
  'k-left',
  'k-right',
  'hands-on-hips',
] as const;

export const ROUTINE_STEPS = [
  'hold',
  'step-left',
  'step-right',
  'jump',
  'bounce',
  'march',
  'v-step',
] as const;

export const ROUTINE_PATTERNS = ['unison', 'mirror', 'alternating', 'level', 'canon'] as const;
export const WAVE_DIRECTIONS = ['left-to-right', 'right-to-left', 'center-out'] as const;
export const SECTION_TYPES = ['intro', 'verse', 'pre-chorus', 'chorus', 'outro'] as const;
export const FORMATION_TEMPLATES = ['line', 'v-shape', 'two-rows', 'diagonal', 'diamond'] as const;

export type RoutinePose = (typeof ROUTINE_POSES)[number];
export type RoutineStep = (typeof ROUTINE_STEPS)[number];
export type RoutinePattern = (typeof ROUTINE_PATTERNS)[number];
export type WaveDirection = (typeof WAVE_DIRECTIONS)[number];
export type SectionType = (typeof SECTION_TYPES)[number];
export type FormationTemplate = (typeof FORMATION_TEMPLATES)[number];

export interface ArmPoseAngles {
  leftUpper: number;
  leftForearm: number;
  rightUpper: number;
  rightForearm: number;
}

/**
 * Audience-front view angles in degrees (0 = viewer right, 90 = up, 180 = viewer left, -90 = down).
 * `left*` renders the viewer-left arm; `right*` renders the viewer-right arm.
 */
export const POSE_ARM_ANGLES: Record<RoutinePose, ArmPoseAngles> = {
  neutral: { leftUpper: -102, leftForearm: -94, rightUpper: -78, rightForearm: -86 },
  'high-v': { leftUpper: 135, leftForearm: 135, rightUpper: 45, rightForearm: 45 },
  'low-v': { leftUpper: -135, leftForearm: -135, rightUpper: -45, rightForearm: -45 },
  t: { leftUpper: 180, leftForearm: 180, rightUpper: 0, rightForearm: 0 },
  'diagonal-left': { leftUpper: 135, leftForearm: 135, rightUpper: -45, rightForearm: -45 },
  'diagonal-right': { leftUpper: -135, leftForearm: -135, rightUpper: 45, rightForearm: 45 },
  touchdown: { leftUpper: 92, leftForearm: 90, rightUpper: 88, rightForearm: 90 },
  clasp: { leftUpper: -115, leftForearm: 25, rightUpper: -65, rightForearm: 155 },
  'punch-left': { leftUpper: 92, leftForearm: 90, rightUpper: -45, rightForearm: -140 },
  'punch-right': { leftUpper: -135, leftForearm: -40, rightUpper: 88, rightForearm: 90 },
  'broken-t': { leftUpper: 180, leftForearm: 10, rightUpper: 0, rightForearm: 170 },
  dagger: { leftUpper: -110, leftForearm: 86, rightUpper: -70, rightForearm: 94 },
  'bow-arrow-left': { leftUpper: 180, leftForearm: 180, rightUpper: 0, rightForearm: 170 },
  'bow-arrow-right': { leftUpper: 180, leftForearm: 10, rightUpper: 0, rightForearm: 0 },
  'k-left': { leftUpper: 135, leftForearm: 135, rightUpper: -135, rightForearm: -135 },
  'k-right': { leftUpper: -45, leftForearm: -45, rightUpper: 45, rightForearm: 45 },
  // Elbows flared out and down, forearms folding back so the hands rest on the hips.
  'hands-on-hips': { leftUpper: -125, leftForearm: -35, rightUpper: -55, rightForearm: -145 },
};

export interface PoseKinematicsInfo {
  label: string;
  hint: string;
  bentElbow: boolean;
  energy: 'low' | 'medium' | 'high';
  /** Measured fast-snap ratio in mined 4-clip university cheerleading footage (~0.308 overall). */
  snapWindowFraction: number;
}

export const POSE_KINEMATICS: Record<RoutinePose, PoseKinematicsInfo> = {
  neutral: { label: '기본 자세', hint: '양손을 허리 옆에 차렷 자세로 두기', bentElbow: false, energy: 'low', snapWindowFraction: 0.31 },
  'high-v': { label: '하이 V', hint: '두 팔을 45° 위로 쭉 뻗기', bentElbow: false, energy: 'high', snapWindowFraction: 0.35 },
  'low-v': { label: '로우 V', hint: '두 팔을 45° 아래로 단단히 내리기', bentElbow: false, energy: 'medium', snapWindowFraction: 0.31 },
  t: { label: 'T 자세', hint: '양팔을 어깨 높이 수평으로 펴기', bentElbow: false, energy: 'high', snapWindowFraction: 0.34 },
  'diagonal-left': { label: '왼쪽 대각', hint: '왼팔 위(하이), 오른팔 아래(로우) 대각선', bentElbow: false, energy: 'medium', snapWindowFraction: 0.32 },
  'diagonal-right': { label: '오른쪽 대각', hint: '오른팔 위(하이), 왼팔 아래(로우) 대각선', bentElbow: false, energy: 'medium', snapWindowFraction: 0.32 },
  touchdown: { label: '터치다운', hint: '두 팔을 귀 옆 수직으로 나란히 올리기', bentElbow: false, energy: 'high', snapWindowFraction: 0.36 },
  clasp: { label: '클라스프', hint: '가슴 앞에서 두 손(폼폼)을 힘차게 모으기', bentElbow: true, energy: 'low', snapWindowFraction: 0.31 },
  'punch-left': { label: '왼팔 펀치', hint: '왼팔은 하늘 찌르고 오른팔은 허리', bentElbow: true, energy: 'high', snapWindowFraction: 0.36 },
  'punch-right': { label: '오른팔 펀치', hint: '오른팔은 하늘 찌르고 왼팔은 허리', bentElbow: true, energy: 'high', snapWindowFraction: 0.36 },
  'broken-t': { label: '브로큰 T', hint: 'T 자세에서 팔꿈치를 꺾어 가슴 앞으로 당기기', bentElbow: true, energy: 'high', snapWindowFraction: 0.35 },
  dagger: { label: '대거', hint: '팔꿈치를 몸통에 붙이고 주먹을 어깨 앞으로 세우기', bentElbow: true, energy: 'medium', snapWindowFraction: 0.31 },
  'bow-arrow-left': { label: '왼 활시위', hint: '왼팔은 옆으로 뻗고 오른팔은 브로큰 T로 접기', bentElbow: true, energy: 'medium', snapWindowFraction: 0.33 },
  'bow-arrow-right': { label: '오른 활시위', hint: '오른팔은 옆으로 뻗고 왼팔은 브로큰 T로 접기', bentElbow: true, energy: 'medium', snapWindowFraction: 0.33 },
  'k-left': { label: 'K 왼하이', hint: '왼팔은 하이 V, 오른팔은 몸 앞으로 대각 크로스', bentElbow: false, energy: 'high', snapWindowFraction: 0.34 },
  'k-right': { label: 'K 오른하이', hint: '오른팔은 하이 V, 왼팔은 몸 앞으로 대각 크로스', bentElbow: false, energy: 'high', snapWindowFraction: 0.34 },
  'hands-on-hips': { label: '허리 손', hint: '두 손을 허리에 얹고 팔꿈치를 옆으로 벌리기', bentElbow: true, energy: 'low', snapWindowFraction: 0.31 },
};

export interface StagePoint {
  x: number;
  y: number;
}

export const STAGE_DIMENSIONS_M = {
  width: 8,
  depth: 4,
} as const;

export const MAX_SAFE_TRANSITION_SPEED_MPS = 2.6;
export const MIN_SAFE_SEPARATION_M = 0.55;

export interface RoutineBar {
  section: SectionType;
  motifId: string | null;
  pattern: RoutinePattern;
  waveDirection?: WaveDirection;
  formation: FormationTemplate;
  transitionCounts: number;
  upper: RoutinePose[];
  lower: RoutineStep[];
  alternateUpper?: RoutinePose[];
}

export interface Routine {
  title: string;
  bpm: number;
  members: string[];
  bars: RoutineBar[];
}

export interface RoutineRole {
  roleLabel: string;
  mirror: boolean;
  alternate: boolean;
  level: 'high' | 'low';
  delay: number;
}

export interface TransitionAnalysis {
  maxDistanceM: number;
  maxSpeedMps: number;
  minSeparationM: number;
  hasCollisionRisk: boolean;
  isTooFast: boolean;
  memberDistancesM: number[];
  collisionPairs: [number, number][];
}

export interface ExpandedRoutineCell {
  barIndex: number;
  countInBar: number;
  globalCount: number;
  sourceBarIndex: number;
  sourceCountInBar: number;
  tailCarry: boolean;
  pose: RoutinePose;
  step: RoutineStep;
  beatMs: number;
  position: StagePoint;
  roleLabel: string;
  moving: boolean;
}

export interface ExpandedRoutine {
  totalCounts: number;
  cells: (ExpandedRoutineCell | null)[][];
  transitions: TransitionAnalysis[];
  tailCarryCount: number;
  truncatedTailCues: number;
}

export interface RoutineSessionCellObservation {
  pose?: RoutinePose | null;
  timingOffsetMs?: number | null;
  confidence?: number | null;
  occluded?: boolean;
  idSwitchRisk?: boolean;
}

export interface RoutineFormationObservation {
  barIndex: number;
  observedPositions?: readonly (StagePoint | null)[];
  arrivalOffsetMs?: number | null;
}

export interface RoutineSessionOverride {
  barIndex: number;
  memberIndex: number;
  countInBar: number;
  reason: string;
}

export interface RoutineSession {
  routine: Routine;
  observations: (RoutineSessionCellObservation | null)[][];
  formationObservations?: RoutineFormationObservation[];
  overrides?: RoutineSessionOverride[];
}

const ROUTINE_SESSION_VERSION = 2;
export const MAX_ROUTINE_BARS = 64;
const MAX_CANON_TAIL_CARRY = 4;

function isToken<T extends string>(value: unknown, tokens: readonly T[]): value is T {
  return tokens.some((token) => token === value);
}

function readPlainObject(input: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError(`${label} must be an object`);
  }
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`${label} must be a plain object`);
  }
  const unknownKey = Object.keys(input).find((key) => !keys.includes(key));
  if (unknownKey !== undefined) {
    throw new TypeError(`${label} contains an unknown field (${unknownKey})`);
  }
  return input as Record<string, unknown>;
}

function parseRoutineTrack<T extends string>(value: unknown, tokens: readonly T[], name: string): T[] {
  if (!Array.isArray(value) || value.length !== BAR_COUNTS) {
    throw new TypeError(`${name} must have ${BAR_COUNTS} counts`);
  }
  return Array.from(value, (token: unknown, index) => {
    if (!isToken(token, tokens)) {
      throw new TypeError(`${name} count ${index + 1} has an unknown token`);
    }
    return token;
  });
}

function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function spreadX(index: number, count: number, span = 0.85): number {
  if (count <= 1) return 0;
  return roundCoord(-span + (2 * span * index) / (count - 1));
}

function stageDistanceM(a: StagePoint, b: StagePoint): number {
  const dx = ((b.x - a.x) / 2) * STAGE_DIMENSIONS_M.width;
  const dy = (b.y - a.y) * STAGE_DIMENSIONS_M.depth;
  return Math.hypot(dx, dy);
}

export function mirrorRoutinePose(pose: RoutinePose): RoutinePose {
  if (pose === 'diagonal-left') return 'diagonal-right';
  if (pose === 'diagonal-right') return 'diagonal-left';
  if (pose === 'punch-left') return 'punch-right';
  if (pose === 'punch-right') return 'punch-left';
  if (pose === 'bow-arrow-left') return 'bow-arrow-right';
  if (pose === 'bow-arrow-right') return 'bow-arrow-left';
  if (pose === 'k-left') return 'k-right';
  if (pose === 'k-right') return 'k-left';
  return pose;
}

export function mirrorRoutineStep(step: RoutineStep): RoutineStep {
  if (step === 'step-left') return 'step-right';
  if (step === 'step-right') return 'step-left';
  return step;
}

export function lowerLevelPose(pose: RoutinePose): RoutinePose {
  if (pose === 'high-v') return 'low-v';
  if (pose === 'touchdown') return 'clasp';
  if (pose === 'punch-left') return 'diagonal-left';
  if (pose === 'punch-right') return 'diagonal-right';
  if (pose === 'k-left') return 'diagonal-left';
  if (pose === 'k-right') return 'diagonal-right';
  if (pose === 'broken-t' || pose === 't') return 'clasp';
  return pose;
}

const ALTERNATE_POSE_MAP: Record<RoutinePose, RoutinePose> = {
  neutral: 'clasp',
  'high-v': 't',
  'low-v': 'clasp',
  t: 'touchdown',
  'diagonal-left': 'diagonal-right',
  'diagonal-right': 'diagonal-left',
  touchdown: 'clasp',
  clasp: 'high-v',
  'punch-left': 'punch-right',
  'punch-right': 'punch-left',
  'broken-t': 't',
  dagger: 'clasp',
  'bow-arrow-left': 'bow-arrow-right',
  'bow-arrow-right': 'bow-arrow-left',
  'k-left': 'k-right',
  'k-right': 'k-left',
  'hands-on-hips': 'clasp',
};

export function alternatePoseFor(pose: RoutinePose): RoutinePose {
  return ALTERNATE_POSE_MAP[pose];
}

export function formationPositions(template: FormationTemplate, memberCount: number): StagePoint[] {
  if (!Number.isInteger(memberCount) || memberCount < 1) {
    throw new RangeError('memberCount must be a positive integer');
  }
  if (memberCount === 1) {
    return [{ x: 0, y: 0.4 }];
  }

  if (template === 'line') {
    return Array.from({ length: memberCount }, (_, i) => ({
      x: spreadX(i, memberCount, 0.85),
      y: 0.45,
    }));
  }

  if (template === 'v-shape') {
    return Array.from({ length: memberCount }, (_, i) => {
      const x = spreadX(i, memberCount, 0.85);
      const norm = Math.abs(x) / 0.85;
      return { x, y: roundCoord(0.2 + norm * 0.65) };
    });
  }

  if (template === 'two-rows') {
    return Array.from({ length: memberCount }, (_, i) => ({
      x: spreadX(i, memberCount, 0.82),
      y: i % 2 === 0 ? 0.25 : 0.75,
    }));
  }

  if (template === 'diagonal') {
    return Array.from({ length: memberCount }, (_, i) => ({
      x: spreadX(i, memberCount, 0.8),
      y: roundCoord(0.18 + (0.64 * i) / (memberCount - 1)),
    }));
  }

  // diamond (left-to-right lane order so transitions do not cross across stage)
  if (memberCount === 2) {
    return [
      { x: 0, y: 0.22 },
      { x: 0, y: 0.76 },
    ];
  }
  if (memberCount === 3) {
    return [
      { x: -0.62, y: 0.62 },
      { x: 0, y: 0.18 },
      { x: 0.62, y: 0.62 },
    ];
  }
  if (memberCount === 4) {
    return [
      { x: -0.72, y: 0.5 },
      { x: 0, y: 0.84 },
      { x: 0, y: 0.16 },
      { x: 0.72, y: 0.5 },
    ];
  }
  if (memberCount === 5) {
    return [
      { x: -0.75, y: 0.5 },
      { x: 0, y: 0.84 },
      { x: 0, y: 0.16 },
      { x: 0, y: 0.5 },
      { x: 0.75, y: 0.5 },
    ];
  }

  const points: StagePoint[] = [{ x: -0.8, y: 0.5 }];
  const middleCount = memberCount - 2;
  for (let k = 0; k < middleCount; k++) {
    const x = spreadX(k, middleCount, 0.42);
    const y = (k + 1) % 2 === 0 ? 0.2 : 0.8;
    points.push({ x, y });
  }
  points.push({ x: 0.8, y: 0.5 });
  return points;
}

export function snapEaseOut(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - (1 - clamped) ** 4;
}

export function interpolateAngleDeg(fromDeg: number, toDeg: number, t: number): number {
  if (t <= 0) return fromDeg;
  if (t >= 1) return toDeg;
  const delta = (((toDeg - fromDeg + 180) % 360) + 360) % 360 - 180;
  return fromDeg + delta * t;
}

export function interpolateArmAngles(
  fromPose: RoutinePose,
  toPose: RoutinePose,
  t: number,
): ArmPoseAngles {
  const eased = snapEaseOut(t);
  const from = POSE_ARM_ANGLES[fromPose];
  const to = POSE_ARM_ANGLES[toPose];
  return {
    leftUpper: roundCoord(interpolateAngleDeg(from.leftUpper, to.leftUpper, eased)),
    leftForearm: roundCoord(interpolateAngleDeg(from.leftForearm, to.leftForearm, eased)),
    rightUpper: roundCoord(interpolateAngleDeg(from.rightUpper, to.rightUpper, eased)),
    rightForearm: roundCoord(interpolateAngleDeg(from.rightForearm, to.rightForearm, eased)),
  };
}

function pointOnSegment(p: StagePoint, a: StagePoint, b: StagePoint): boolean {
  const eps = 1e-6;
  return (
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps
  );
}

function orientation(a: StagePoint, b: StagePoint, c: StagePoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

export function segmentsIntersect(
  a1: StagePoint,
  a2: StagePoint,
  b1: StagePoint,
  b2: StagePoint,
): boolean {
  const eps = 1e-6;
  const aZero = Math.hypot(a2.x - a1.x, a2.y - a1.y) < eps;
  const bZero = Math.hypot(b2.x - b1.x, b2.y - b1.y) < eps;
  if (aZero && bZero) {
    return Math.hypot(a1.x - b1.x, a1.y - b1.y) < eps;
  }

  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);

  if (((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))) {
    return true;
  }
  if (Math.abs(o1) <= eps && pointOnSegment(b1, a1, a2)) return true;
  if (Math.abs(o2) <= eps && pointOnSegment(b2, a1, a2)) return true;
  if (Math.abs(o3) <= eps && pointOnSegment(a1, b1, b2)) return true;
  if (Math.abs(o4) <= eps && pointOnSegment(a2, b1, b2)) return true;
  return false;
}

export interface FormationSlotAssignment {
  assignment: number[];
  orderedTarget: StagePoint[];
  totalDistanceM: number;
  crossingPairs: number;
  improvedOverIdentity: boolean;
}

export function assignFormationSlots(
  from: readonly StagePoint[],
  to: readonly StagePoint[],
): FormationSlotAssignment {
  if (from.length !== to.length) {
    throw new RangeError('from and to formations must have equal member counts');
  }
  const n = from.length;
  if (n === 0) {
    return { assignment: [], orderedTarget: [], totalDistanceM: 0, crossingPairs: 0, improvedOverIdentity: false };
  }

  const dist = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => stageDistanceM(from[i], to[j])),
  );

  let perm: number[];
  if (n <= 10) {
    const size = 1 << n;
    const dp = new Float64Array(size).fill(Infinity);
    const parent = new Int32Array(size).fill(-1);
    dp[0] = 0;

    for (let mask = 0; mask < size; mask++) {
      if (!Number.isFinite(dp[mask])) continue;
      let i = 0;
      for (let bits = mask; bits > 0; bits &= bits - 1) i++;
      if (i >= n) continue;

      for (let j = 0; j < n; j++) {
        if (mask & (1 << j)) continue;
        const nextMask = mask | (1 << j);
        const cand = dp[mask] + dist[i][j];
        if (cand < dp[nextMask]) {
          dp[nextMask] = cand;
          parent[nextMask] = j;
        }
      }
    }

    perm = new Array<number>(n);
    let mask = size - 1;
    for (let i = n - 1; i >= 0; i--) {
      const chosen = parent[mask];
      perm[i] = chosen;
      mask ^= 1 << chosen;
    }
  } else {
    const used = new Set<number>();
    perm = from.map((_, i) => {
      let bestIdx = 0;
      let bestD = Infinity;
      for (let j = 0; j < n; j++) {
        if (!used.has(j) && dist[i][j] < bestD) {
          bestD = dist[i][j];
          bestIdx = j;
        }
      }
      used.add(bestIdx);
      return bestIdx;
    });
  }

  const countCrossings = (candidate: readonly number[]): number => {
    let count = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (segmentsIntersect(from[i], to[candidate[i]], from[j], to[candidate[j]])) {
          count++;
        }
      }
    }
    return count;
  };

  const totalDist = (candidate: readonly number[]): number =>
    candidate.reduce((sum, slot, idx) => sum + dist[idx][slot], 0);

  let crossingPairs = countCrossings(perm);
  let totalDistanceM = totalDist(perm);

  // Deterministic 2-opt pass to eliminate path crossings
  for (let pass = 0; pass < n * n && crossingPairs > 0; pass++) {
    let swapped = false;
    for (let i = 0; i < n && !swapped; i++) {
      for (let j = i + 1; j < n && !swapped; j++) {
        if (!segmentsIntersect(from[i], to[perm[i]], from[j], to[perm[j]])) continue;
        const next = [...perm];
        [next[i], next[j]] = [next[j], next[i]];
        const nextCross = countCrossings(next);
        const nextDist = totalDist(next);
        if (nextCross < crossingPairs || (nextCross === crossingPairs && nextDist < totalDistanceM - 1e-6)) {
          perm = next;
          crossingPairs = nextCross;
          totalDistanceM = nextDist;
          swapped = true;
        }
      }
    }
    if (!swapped) break;
  }

  const identity = Array.from({ length: n }, (_, i) => i);
  const identityCrossings = countCrossings(identity);
  const identityDist = totalDist(identity);

  return {
    assignment: perm,
    orderedTarget: perm.map((idx) => to[idx]),
    totalDistanceM: roundCoord(totalDistanceM),
    crossingPairs,
    improvedOverIdentity: crossingPairs < identityCrossings || totalDistanceM < identityDist - 0.05,
  };
}

export function analyzeFormationTransition(
  from: readonly StagePoint[],
  to: readonly StagePoint[],
  transitionCounts: number,
  bpm: number,
): TransitionAnalysis {
  if (from.length !== to.length) {
    throw new RangeError('from and to formations must have equal member counts');
  }
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new RangeError('bpm must be positive and finite');
  }
  if (!Number.isInteger(transitionCounts) || transitionCounts < 0) {
    throw new RangeError('transitionCounts must be a non-negative integer');
  }

  const memberDistancesM = from.map((point, index) => roundCoord(stageDistanceM(point, to[index])));
  const maxDistanceM = memberDistancesM.length ? Math.max(...memberDistancesM) : 0;
  const durationSeconds = (transitionCounts * 60) / bpm;

  let minSeparationM = Infinity;
  const collisionPairs = new Set<string>();
  const steps = 16;

  for (let step = 0; step <= steps; step++) {
    const t = step / steps;
    const interpolated = from.map((start, idx) => ({
      x: start.x + (to[idx].x - start.x) * t,
      y: start.y + (to[idx].y - start.y) * t,
    }));

    for (let i = 0; i < interpolated.length; i++) {
      for (let j = i + 1; j < interpolated.length; j++) {
        const sep = stageDistanceM(interpolated[i], interpolated[j]);
        if (sep < minSeparationM) minSeparationM = sep;
        if (sep < MIN_SAFE_SEPARATION_M) {
          collisionPairs.add(`${i}:${j}`);
        }
      }
    }
  }

  if (!Number.isFinite(minSeparationM)) minSeparationM = 0;
  const maxSpeedMps =
    maxDistanceM <= 0.05
      ? 0
      : durationSeconds <= 0
        ? Infinity
        : roundCoord(maxDistanceM / durationSeconds);

  const pairs = Array.from(collisionPairs, (key) => {
    const [a, b] = key.split(':').map(Number);
    return [a, b] as [number, number];
  });

  return {
    maxDistanceM: roundCoord(maxDistanceM),
    maxSpeedMps: Number.isFinite(maxSpeedMps) ? maxSpeedMps : 99.9,
    minSeparationM: roundCoord(minSeparationM),
    hasCollisionRisk: pairs.length > 0,
    isTooFast:
      transitionCounts === 0
        ? maxDistanceM > 0.25
        : maxSpeedMps > MAX_SAFE_TRANSITION_SPEED_MPS,
    memberDistancesM,
    collisionPairs: pairs,
  };
}

export function parseRoutine(input: unknown): Routine {
  const { title, bpm, members, bars } = readPlainObject(
    input,
    ['title', 'bpm', 'members', 'bars'],
    'Routine',
  );
  if (typeof title !== 'string' || title.trim().length === 0) {
    throw new TypeError('Routine title must be a nonblank string');
  }
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm <= 0) {
    throw new TypeError('bpm must be positive and finite');
  }
  if (!Array.isArray(members) || members.length === 0) {
    throw new TypeError('members must list at least one person');
  }
  const cleanMembers = Array.from(members, (name: unknown) => {
    if (typeof name !== 'string' || name.length === 0 || name !== name.trim()) {
      throw new TypeError('member names must be nonblank and trimmed');
    }
    return name;
  });
  if (new Set(cleanMembers).size !== cleanMembers.length) {
    throw new TypeError('member names must be unique');
  }
  if (!Array.isArray(bars) || bars.length === 0 || bars.length > MAX_ROUTINE_BARS) {
    throw new TypeError(`bars must have between 1 and ${MAX_ROUTINE_BARS} bars`);
  }

  const parsedBars = bars.map((rawBar, index) => {
    const obj = readPlainObject(
      rawBar,
      [
        'section',
        'motifId',
        'pattern',
        'waveDirection',
        'formation',
        'transitionCounts',
        'upper',
        'lower',
        'alternateUpper',
      ],
      `Bar ${index + 1}`,
    );
    if (!isToken(obj.section, SECTION_TYPES)) {
      throw new TypeError(`Bar ${index + 1} has invalid section`);
    }
    if (obj.motifId !== null && (typeof obj.motifId !== 'string' || obj.motifId.trim().length === 0)) {
      throw new TypeError(`Bar ${index + 1} motifId must be null or a nonblank string`);
    }
    if (!isToken(obj.pattern, ROUTINE_PATTERNS)) {
      throw new TypeError(`Bar ${index + 1} has invalid pattern`);
    }
    if (obj.waveDirection !== undefined && !isToken(obj.waveDirection, WAVE_DIRECTIONS)) {
      throw new TypeError(`Bar ${index + 1} has invalid waveDirection`);
    }
    if (!isToken(obj.formation, FORMATION_TEMPLATES)) {
      throw new TypeError(`Bar ${index + 1} has invalid formation`);
    }
    if (
      typeof obj.transitionCounts !== 'number' ||
      !Number.isInteger(obj.transitionCounts) ||
      obj.transitionCounts < 0 ||
      obj.transitionCounts > 4
    ) {
      throw new TypeError(`Bar ${index + 1} transitionCounts must be an integer between 0 and 4`);
    }

    const parsedBar: RoutineBar = {
      section: obj.section,
      motifId: obj.motifId === null ? null : (obj.motifId as string).trim(),
      pattern: obj.pattern,
      formation: obj.formation,
      transitionCounts: obj.transitionCounts,
      upper: parseRoutineTrack(obj.upper, ROUTINE_POSES, `Bar ${index + 1} upper`),
      lower: parseRoutineTrack(obj.lower, ROUTINE_STEPS, `Bar ${index + 1} lower`),
    };
    if (obj.waveDirection !== undefined) {
      parsedBar.waveDirection = obj.waveDirection;
    }
    if (obj.alternateUpper !== undefined) {
      parsedBar.alternateUpper = parseRoutineTrack(
        obj.alternateUpper,
        ROUTINE_POSES,
        `Bar ${index + 1} alternateUpper`,
      );
    }
    return parsedBar;
  });

  return {
    title: title.trim(),
    bpm,
    members: cleanMembers,
    bars: parsedBars,
  };
}

export function routineRoleForMember(
  bar: Pick<RoutineBar, 'pattern' | 'waveDirection' | 'formation'>,
  memberIndex: number,
  memberCount: number,
): RoutineRole {
  if (bar.pattern === 'mirror') {
    const mirror = memberIndex >= Math.ceil(memberCount / 2);
    return {
      roleLabel: mirror ? '거울' : memberCount % 2 === 1 && memberIndex === Math.floor(memberCount / 2) ? '센터' : '기준',
      mirror,
      alternate: false,
      level: 'high',
      delay: 0,
    };
  }

  if (bar.pattern === 'alternating') {
    const alternate = memberIndex % 2 === 1;
    return {
      roleLabel: alternate ? '교차(짝수)' : '기준(홀수)',
      mirror: false,
      alternate,
      level: 'high',
      delay: 0,
    };
  }

  if (bar.pattern === 'level') {
    const positions = formationPositions(bar.formation, memberCount);
    const ys = positions.map((p) => p.y);
    const allSameRow = Math.max(...ys) - Math.min(...ys) < 0.08;
    const isLow = allSameRow ? memberIndex < Math.ceil(memberCount / 2) : (positions[memberIndex]?.y ?? 0.5) <= 0.45;
    return {
      roleLabel: isLow ? '앞줄(낮음)' : '뒷줄(높음)',
      mirror: false,
      alternate: false,
      level: isLow ? 'low' : 'high',
      delay: 0,
    };
  }

  if (bar.pattern === 'canon') {
    const direction = bar.waveDirection ?? 'left-to-right';
    let delay = memberIndex;
    if (direction === 'right-to-left') {
      delay = memberCount - 1 - memberIndex;
    } else if (direction === 'center-out') {
      const center = Math.floor((memberCount - 1) / 2);
      delay = Math.abs(memberIndex - center);
    }
    return {
      roleLabel: delay === 0 ? '파도 선두' : `+${delay}박 파도`,
      mirror: false,
      alternate: false,
      level: 'high',
      delay,
    };
  }

  return {
    roleLabel: '유니슨',
    mirror: false,
    alternate: false,
    level: 'high',
    delay: 0,
  };
}

function resolveCueForRole(
  bar: RoutineBar,
  sourceIndex: number,
  role: RoutineRole,
): { pose: RoutinePose; step: RoutineStep } {
  let pose = bar.upper[sourceIndex];
  let step = bar.lower[sourceIndex];

  if (role.mirror) {
    pose = mirrorRoutinePose(pose);
    step = mirrorRoutineStep(step);
  }
  if (role.alternate) {
    pose = bar.alternateUpper ? bar.alternateUpper[sourceIndex] : alternatePoseFor(pose);
  }
  if (role.level === 'low') {
    pose = lowerLevelPose(pose);
  }
  return { pose, step };
}

export function expandRoutine(input: Routine): ExpandedRoutine {
  const routine = parseRoutine(input);
  const memberCount = routine.members.length;
  const totalCounts = routine.bars.length * BAR_COUNTS;
  const cells: (ExpandedRoutineCell | null)[][] = Array.from({ length: memberCount }, () =>
    Array<ExpandedRoutineCell | null>(totalCounts).fill(null),
  );

  const barPositions = routine.bars.map((bar) => formationPositions(bar.formation, memberCount));
  const transitions: TransitionAnalysis[] = routine.bars.map((bar, barIndex) => {
    const prev = barIndex === 0 ? barPositions[0] : barPositions[barIndex - 1];
    return analyzeFormationTransition(prev, barPositions[barIndex], bar.transitionCounts, routine.bpm);
  });

  function stagePositionAt(memberIndex: number, barIndex: number, countInBar: number): { point: StagePoint; moving: boolean } {
    const target = barPositions[barIndex][memberIndex];
    const bar = routine.bars[barIndex];
    if (barIndex === 0 || bar.transitionCounts === 0 || countInBar - 1 >= bar.transitionCounts) {
      return { point: target, moving: false };
    }
    const prev = barPositions[barIndex - 1][memberIndex];
    const distance = stageDistanceM(prev, target);
    const t = countInBar / bar.transitionCounts;
    return {
      point: {
        x: roundCoord(prev.x + (target.x - prev.x) * t),
        y: roundCoord(prev.y + (target.y - prev.y) * t),
      },
      moving: distance > 0.05,
    };
  }

  let tailCarryCount = 0;
  let truncatedTailCues = 0;

  routine.bars.forEach((bar, barIndex) => {
    const barStart = barIndex * BAR_COUNTS;
    const barEnd = barStart + BAR_COUNTS;

    for (let memberIndex = 0; memberIndex < memberCount; memberIndex++) {
      const role = routineRoleForMember(bar, memberIndex, memberCount);

      if (bar.pattern !== 'canon') {
        for (let c = 0; c < BAR_COUNTS; c++) {
          const globalIndex = barStart + c;
          const existing = cells[memberIndex][globalIndex];
          if (existing?.tailCarry) continue;

          const { pose, step } = resolveCueForRole(bar, c, role);
          const { point, moving } = stagePositionAt(memberIndex, barIndex, c + 1);
          cells[memberIndex][globalIndex] = {
            barIndex,
            countInBar: c + 1,
            globalCount: globalIndex + 1,
            sourceBarIndex: barIndex,
            sourceCountInBar: c + 1,
            tailCarry: false,
            pose,
            step,
            beatMs: Math.round((globalIndex * 60_000) / routine.bpm),
            position: point,
            roleLabel: role.roleLabel,
            moving,
          };
        }
        continue;
      }

      const carryAllowance = Math.min(role.delay, MAX_CANON_TAIL_CARRY);
      for (let sourceIndex = 0; sourceIndex < BAR_COUNTS; sourceIndex++) {
        const targetGlobal = barStart + sourceIndex + role.delay;
        const { pose, step } = resolveCueForRole(bar, sourceIndex, role);

        if (targetGlobal < barEnd) {
          if (cells[memberIndex][targetGlobal]?.tailCarry) continue;
          const countInBar = targetGlobal - barStart + 1;
          const { point, moving } = stagePositionAt(memberIndex, barIndex, countInBar);
          cells[memberIndex][targetGlobal] = {
            barIndex,
            countInBar,
            globalCount: targetGlobal + 1,
            sourceBarIndex: barIndex,
            sourceCountInBar: sourceIndex + 1,
            tailCarry: false,
            pose,
            step,
            beatMs: Math.round((targetGlobal * 60_000) / routine.bpm),
            position: point,
            roleLabel: role.roleLabel,
            moving,
          };
          continue;
        }

        const carryOffset = targetGlobal - barEnd;
        if (targetGlobal < totalCounts && carryOffset < carryAllowance) {
          const nextBarIndex = barIndex + 1;
          const countInNextBar = carryOffset + 1;
          const { point, moving } = stagePositionAt(memberIndex, nextBarIndex, countInNextBar);
          cells[memberIndex][targetGlobal] = {
            barIndex: nextBarIndex,
            countInBar: countInNextBar,
            globalCount: targetGlobal + 1,
            sourceBarIndex: barIndex,
            sourceCountInBar: sourceIndex + 1,
            tailCarry: true,
            pose,
            step,
            beatMs: Math.round((targetGlobal * 60_000) / routine.bpm),
            position: point,
            roleLabel: `${role.roleLabel} 꼬리`,
            moving,
          };
          tailCarryCount++;
        } else {
          truncatedTailCues++;
        }
      }
    }
  });

  return { totalCounts, cells, transitions, tailCarryCount, truncatedTailCues };
}

function readCellObservation(
  input: unknown,
  memberIndex: number,
  globalCount: number,
): RoutineSessionCellObservation | null {
  if (input === null) return null;
  const label = `Member ${memberIndex + 1} count ${globalCount}`;
  const obj = readPlainObject(
    input,
    ['pose', 'timingOffsetMs', 'confidence', 'occluded', 'idSwitchRisk'],
    label,
  );
  const cell: RoutineSessionCellObservation = {};
  if (obj.pose !== undefined && obj.pose !== null) {
    if (!isToken(obj.pose, ROUTINE_POSES)) throw new TypeError(`${label} has invalid pose`);
    cell.pose = obj.pose;
  } else if (obj.pose === null) {
    cell.pose = null;
  }

  if (obj.timingOffsetMs !== undefined && obj.timingOffsetMs !== null) {
    if (typeof obj.timingOffsetMs !== 'number' || !Number.isFinite(obj.timingOffsetMs)) {
      throw new TypeError(`${label} timingOffsetMs must be a finite number`);
    }
    cell.timingOffsetMs = obj.timingOffsetMs;
  } else if (obj.timingOffsetMs === null) {
    cell.timingOffsetMs = null;
  }

  if (obj.confidence !== undefined && obj.confidence !== null) {
    if (typeof obj.confidence !== 'number' || !Number.isFinite(obj.confidence) || obj.confidence < 0 || obj.confidence > 1) {
      throw new TypeError(`${label} confidence must be between 0 and 1`);
    }
    cell.confidence = obj.confidence;
  } else if (obj.confidence === null) {
    cell.confidence = null;
  }

  if (obj.occluded !== undefined) {
    if (typeof obj.occluded !== 'boolean') throw new TypeError(`${label} occluded must be boolean`);
    cell.occluded = obj.occluded;
  }
  if (obj.idSwitchRisk !== undefined) {
    if (typeof obj.idSwitchRisk !== 'boolean') throw new TypeError(`${label} idSwitchRisk must be boolean`);
    cell.idSwitchRisk = obj.idSwitchRisk;
  }
  return cell;
}

function readStagePoint(input: unknown, label: string): StagePoint | null {
  if (input === null) return null;
  const obj = readPlainObject(input, ['x', 'y'], label);
  if (
    typeof obj.x !== 'number' ||
    !Number.isFinite(obj.x) ||
    typeof obj.y !== 'number' ||
    !Number.isFinite(obj.y)
  ) {
    throw new TypeError(`${label} coordinates must be finite numbers`);
  }
  return { x: obj.x, y: obj.y };
}

function validateRoutineSessionData(input: Record<string, unknown>): RoutineSession {
  const routine = parseRoutine(input.routine);
  const expectedCounts = routine.bars.length * BAR_COUNTS;

  if (!Array.isArray(input.observations) || input.observations.length !== routine.members.length) {
    throw new TypeError('observations row count must match routine members');
  }
  const observations = input.observations.map((row: unknown, memberIndex) => {
    if (!Array.isArray(row) || row.length !== expectedCounts) {
      throw new TypeError(`Member ${memberIndex + 1} observation row must have ${expectedCounts} counts`);
    }
    return Array.from(row, (cell: unknown, col) => readCellObservation(cell, memberIndex, col + 1));
  });

  const session: RoutineSession = { routine, observations };

  if (input.formationObservations !== undefined) {
    if (!Array.isArray(input.formationObservations)) {
      throw new TypeError('formationObservations must be an array');
    }
    session.formationObservations = input.formationObservations.map((raw, idx) => {
      const obj = readPlainObject(
        raw,
        ['barIndex', 'observedPositions', 'arrivalOffsetMs'],
        `formationObservations[${idx}]`,
      );
      if (
        typeof obj.barIndex !== 'number' ||
        !Number.isInteger(obj.barIndex) ||
        obj.barIndex < 0 ||
        obj.barIndex >= routine.bars.length
      ) {
        throw new TypeError(`formationObservations[${idx}].barIndex is out of range`);
      }
      const result: RoutineFormationObservation = { barIndex: obj.barIndex };
      if (obj.observedPositions !== undefined) {
        if (!Array.isArray(obj.observedPositions) || obj.observedPositions.length !== routine.members.length) {
          throw new TypeError(`formationObservations[${idx}].observedPositions length mismatch`);
        }
        result.observedPositions = obj.observedPositions.map((pt, m) =>
          readStagePoint(pt, `formationObservations[${idx}].observedPositions[${m}]`),
        );
      }
      if (obj.arrivalOffsetMs !== undefined && obj.arrivalOffsetMs !== null) {
        if (typeof obj.arrivalOffsetMs !== 'number' || !Number.isFinite(obj.arrivalOffsetMs)) {
          throw new TypeError(`formationObservations[${idx}].arrivalOffsetMs must be finite`);
        }
        result.arrivalOffsetMs = obj.arrivalOffsetMs;
      } else if (obj.arrivalOffsetMs === null) {
        result.arrivalOffsetMs = null;
      }
      return result;
    });
  }

  if (input.overrides !== undefined) {
    if (!Array.isArray(input.overrides)) {
      throw new TypeError('overrides must be an array');
    }
    session.overrides = input.overrides.map((raw, idx) => {
      const obj = readPlainObject(raw, ['barIndex', 'memberIndex', 'countInBar', 'reason'], `overrides[${idx}]`);
      if (
        typeof obj.barIndex !== 'number' ||
        !Number.isInteger(obj.barIndex) ||
        obj.barIndex < 0 ||
        obj.barIndex >= routine.bars.length
      ) {
        throw new TypeError(`overrides[${idx}].barIndex is out of range`);
      }
      if (
        typeof obj.memberIndex !== 'number' ||
        !Number.isInteger(obj.memberIndex) ||
        obj.memberIndex < 0 ||
        obj.memberIndex >= routine.members.length
      ) {
        throw new TypeError(`overrides[${idx}].memberIndex is out of range`);
      }
      if (
        typeof obj.countInBar !== 'number' ||
        !Number.isInteger(obj.countInBar) ||
        obj.countInBar < 1 ||
        obj.countInBar > BAR_COUNTS
      ) {
        throw new TypeError(`overrides[${idx}].countInBar must be between 1 and ${BAR_COUNTS}`);
      }
      if (typeof obj.reason !== 'string' || obj.reason.trim().length === 0) {
        throw new TypeError(`overrides[${idx}].reason must be a nonblank string`);
      }
      return {
        barIndex: obj.barIndex,
        memberIndex: obj.memberIndex,
        countInBar: obj.countInBar,
        reason: obj.reason.trim(),
      };
    });
  }

  return session;
}

export function serializeRoutineSession(session: RoutineSession): string {
  const obj = readPlainObject(
    session,
    ['routine', 'observations', 'formationObservations', 'overrides'],
    'RoutineSession',
  );
  const validated = validateRoutineSessionData(obj);
  return JSON.stringify({ version: ROUTINE_SESSION_VERSION, ...validated }, null, 2);
}

export function parseRoutineSession(text: string): RoutineSession {
  if (typeof text !== 'string') throw new TypeError('Routine session file must be text');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SyntaxError('Routine session file is not valid JSON');
  }
  const obj = readPlainObject(
    raw,
    ['version', 'routine', 'observations', 'formationObservations', 'overrides'],
    'RoutineSession',
  );
  if (obj.version !== ROUTINE_SESSION_VERSION) {
    throw new TypeError(`Supported routine session version is ${ROUTINE_SESSION_VERSION}`);
  }
  return validateRoutineSessionData(obj);
}

export interface AudioBarFeature {
  barIndex: number;
  startSeconds: number;
  endSeconds: number;
  section: SectionType;
  energy: number;
  onsetDensity: number;
  motifId: string | null;
}

export interface AudioAnalysisResult {
  schema: 'kc-audio-analysis-v1';
  title: string;
  bpm: number;
  startSeconds: number;
  durationSeconds: number;
  bars: AudioBarFeature[];
}

export function parseAudioAnalysis(input: unknown): AudioAnalysisResult {
  const obj = readPlainObject(
    input,
    ['schema', 'title', 'bpm', 'startSeconds', 'durationSeconds', 'bars'],
    'AudioAnalysis',
  );
  if (obj.schema !== 'kc-audio-analysis-v1') {
    throw new TypeError('AudioAnalysis schema must be kc-audio-analysis-v1');
  }
  if (typeof obj.title !== 'string' || obj.title.trim().length === 0) {
    throw new TypeError('AudioAnalysis title must be a nonblank string');
  }
  if (typeof obj.bpm !== 'number' || !Number.isFinite(obj.bpm) || obj.bpm <= 0) {
    throw new TypeError('AudioAnalysis bpm must be positive and finite');
  }
  if (typeof obj.startSeconds !== 'number' || !Number.isFinite(obj.startSeconds) || obj.startSeconds < 0) {
    throw new TypeError('AudioAnalysis startSeconds must be non-negative and finite');
  }
  if (typeof obj.durationSeconds !== 'number' || !Number.isFinite(obj.durationSeconds) || obj.durationSeconds <= 0) {
    throw new TypeError('AudioAnalysis durationSeconds must be positive and finite');
  }
  if (!Array.isArray(obj.bars) || obj.bars.length === 0 || obj.bars.length > MAX_ROUTINE_BARS) {
    throw new TypeError(`AudioAnalysis bars must have 1..${MAX_ROUTINE_BARS} bars`);
  }

  const bars: AudioBarFeature[] = obj.bars.map((raw, idx) => {
    const b = readPlainObject(
      raw,
      ['barIndex', 'startSeconds', 'endSeconds', 'section', 'energy', 'onsetDensity', 'motifId'],
      `AudioBar[${idx}]`,
    );
    if (typeof b.barIndex !== 'number' || !Number.isInteger(b.barIndex) || b.barIndex < 0) {
      throw new TypeError(`AudioBar[${idx}].barIndex must be a non-negative integer`);
    }
    if (typeof b.startSeconds !== 'number' || !Number.isFinite(b.startSeconds) || b.startSeconds < 0) {
      throw new TypeError(`AudioBar[${idx}].startSeconds must be finite and non-negative`);
    }
    if (typeof b.endSeconds !== 'number' || !Number.isFinite(b.endSeconds) || b.endSeconds <= b.startSeconds) {
      throw new TypeError(`AudioBar[${idx}].endSeconds must exceed startSeconds`);
    }
    if (!isToken(b.section, SECTION_TYPES)) {
      throw new TypeError(`AudioBar[${idx}].section is invalid`);
    }
    if (typeof b.energy !== 'number' || !Number.isFinite(b.energy) || b.energy < 0 || b.energy > 1) {
      throw new TypeError(`AudioBar[${idx}].energy must be in [0, 1]`);
    }
    if (typeof b.onsetDensity !== 'number' || !Number.isFinite(b.onsetDensity) || b.onsetDensity < 0 || b.onsetDensity > 1) {
      throw new TypeError(`AudioBar[${idx}].onsetDensity must be in [0, 1]`);
    }
    if (b.motifId !== null && (typeof b.motifId !== 'string' || b.motifId.trim().length === 0)) {
      throw new TypeError(`AudioBar[${idx}].motifId must be null or a nonblank string`);
    }
    return {
      barIndex: b.barIndex,
      startSeconds: b.startSeconds,
      endSeconds: b.endSeconds,
      section: b.section,
      energy: b.energy,
      onsetDensity: b.onsetDensity,
      motifId: b.motifId === null ? null : b.motifId.trim(),
    };
  });

  return {
    schema: 'kc-audio-analysis-v1',
    title: obj.title.trim(),
    bpm: obj.bpm,
    startSeconds: obj.startSeconds,
    durationSeconds: obj.durationSeconds,
    bars,
  };
}

export interface CvOverlayDancer {
  memberIndex: number;
  trackId: number;
  label: string;
  bbox: [number, number, number, number] | null;
  keypoints: [number, number, number][];
  pose: RoutinePose | null;
  occluded: boolean;
  idSwitchRisk: boolean;
  confidence: number;
  leftUpperDeg: number | null;
  rightUpperDeg: number | null;
}

export interface CvOverlayFrame {
  frameIndex: number;
  t: number;
  dancers: CvOverlayDancer[];
}

export interface CvTrackImportResult {
  observations: (RoutineSessionCellObservation | null)[][];
  memberLabels: string[];
  summary: {
    detector: string;
    glitchesRepaired: number;
    abstainedCells: number;
    idSwitchRiskCells: number;
  };
  overlayFrames?: CvOverlayFrame[];
}

function parseOverlayFrames(rawFrames: unknown, targetMembers: number): CvOverlayFrame[] | undefined {
  if (!Array.isArray(rawFrames)) return undefined;
  const parsed: CvOverlayFrame[] = [];
  for (const item of rawFrames) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const fObj = item as Record<string, unknown>;
    const frameIndex = typeof fObj.frameIndex === 'number' && Number.isInteger(fObj.frameIndex) ? fObj.frameIndex : null;
    const t = typeof fObj.t === 'number' && Number.isFinite(fObj.t) ? fObj.t : null;
    if (frameIndex === null || t === null || !Array.isArray(fObj.dancers)) continue;

    const dancers: CvOverlayDancer[] = [];
    for (const rawD of fObj.dancers) {
      if (rawD === null || typeof rawD !== 'object' || Array.isArray(rawD)) continue;
      const d = rawD as Record<string, unknown>;
      const memberIndex =
        typeof d.memberIndex === 'number' && Number.isInteger(d.memberIndex) ? d.memberIndex : 0;
      if (memberIndex < 0 || memberIndex >= targetMembers) continue;
      const trackId = typeof d.trackId === 'number' && Number.isInteger(d.trackId) ? d.trackId : memberIndex + 1;
      const label = typeof d.label === 'string' && d.label.trim() ? d.label.trim() : `단원${memberIndex + 1}`;
      const bbox =
        Array.isArray(d.bbox) &&
        d.bbox.length === 4 &&
        d.bbox.every((n) => typeof n === 'number' && Number.isFinite(n))
          ? (d.bbox as [number, number, number, number])
          : null;
      const keypoints: [number, number, number][] = Array.isArray(d.keypoints)
        ? d.keypoints
            .filter(
              (kp): kp is [number, number, number] =>
                Array.isArray(kp) &&
                kp.length >= 3 &&
                typeof kp[0] === 'number' &&
                typeof kp[1] === 'number' &&
                typeof kp[2] === 'number',
            )
            .map((kp) => [kp[0], kp[1], kp[2]])
        : [];
      const pose = isToken(d.pose, ROUTINE_POSES) ? d.pose : null;
      dancers.push({
        memberIndex,
        trackId,
        label,
        bbox,
        keypoints,
        pose,
        occluded: typeof d.occluded === 'boolean' ? d.occluded : pose === null,
        idSwitchRisk: typeof d.idSwitchRisk === 'boolean' ? d.idSwitchRisk : false,
        confidence:
          typeof d.confidence === 'number' && Number.isFinite(d.confidence)
            ? Math.max(0, Math.min(1, d.confidence))
            : 0,
        leftUpperDeg:
          typeof d.leftUpperDeg === 'number' && Number.isFinite(d.leftUpperDeg) ? d.leftUpperDeg : null,
        rightUpperDeg:
          typeof d.rightUpperDeg === 'number' && Number.isFinite(d.rightUpperDeg) ? d.rightUpperDeg : null,
      });
    }
    parsed.push({ frameIndex, t, dancers });
  }
  return parsed.length > 0 ? parsed : undefined;
}

export function parseCvTrackImport(
  text: string,
  targetMembers: number,
  targetCounts: number,
): CvTrackImportResult {
  if (typeof text !== 'string') throw new TypeError('CV track file must be text');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SyntaxError('CV track file is not valid JSON');
  }

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('CV track JSON must be an object');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema !== 'kc-pose-track-v2') {
    throw new TypeError('Supported CV track schema is kc-pose-track-v2');
  }
  if (!Array.isArray(obj.members)) {
    throw new TypeError('CV track members must be an array');
  }
  const diagnostics =
    obj.diagnostics !== null && typeof obj.diagnostics === 'object'
      ? (obj.diagnostics as Record<string, unknown>)
      : {};

  const observations: (RoutineSessionCellObservation | null)[][] = Array.from(
    { length: targetMembers },
    () => Array<RoutineSessionCellObservation | null>(targetCounts).fill(null),
  );
  const memberLabels: string[] = [];

  obj.members.slice(0, targetMembers).forEach((rawMember, memberIdx) => {
    if (rawMember === null || typeof rawMember !== 'object' || Array.isArray(rawMember)) {
      throw new TypeError(`CV member ${memberIdx + 1} must be an object`);
    }
    const mObj = rawMember as Record<string, unknown>;
    const label = typeof mObj.label === 'string' && mObj.label.trim() ? mObj.label.trim() : `단원${memberIdx + 1}`;
    memberLabels.push(label);
    if (!Array.isArray(mObj.counts)) return;

    mObj.counts.forEach((rawCell) => {
      if (rawCell === null || typeof rawCell !== 'object' || Array.isArray(rawCell)) return;
      const cell = rawCell as Record<string, unknown>;
      const count = typeof cell.count === 'number' && Number.isInteger(cell.count) ? cell.count : null;
      if (count === null || count < 1 || count > targetCounts) return;

      const pose = isToken(cell.pose, ROUTINE_POSES) ? cell.pose : null;
      const confidence =
        typeof cell.confidence === 'number' && Number.isFinite(cell.confidence)
          ? Math.max(0, Math.min(1, cell.confidence))
          : null;
      const occluded = typeof cell.occluded === 'boolean' ? cell.occluded : false;
      const idSwitchRisk = typeof cell.idSwitchRisk === 'boolean' ? cell.idSwitchRisk : false;

      observations[memberIdx][count - 1] = {
        pose,
        timingOffsetMs: 0,
        confidence,
        occluded,
        idSwitchRisk,
      };
    });
  });

  const overlayFrames = parseOverlayFrames(obj.overlayFrames, targetMembers);

  return {
    observations,
    memberLabels,
    summary: {
      detector: typeof obj.detector === 'string' ? obj.detector : 'unknown',
      glitchesRepaired:
        typeof diagnostics.glitchesRepaired === 'number' && Number.isFinite(diagnostics.glitchesRepaired)
          ? diagnostics.glitchesRepaired
          : 0,
      abstainedCells:
        typeof diagnostics.abstainedCells === 'number' && Number.isFinite(diagnostics.abstainedCells)
          ? diagnostics.abstainedCells
          : 0,
      idSwitchRiskCells:
        typeof diagnostics.idSwitchRiskCells === 'number' && Number.isFinite(diagnostics.idSwitchRiskCells)
          ? diagnostics.idSwitchRiskCells
          : 0,
    },
    ...(overlayFrames ? { overlayFrames } : {}),
  };
}
