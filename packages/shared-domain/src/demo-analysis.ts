/**
 * Deterministic synthetic `kc-analysis-v3` generator.
 *
 * Purpose: develop and demo the studio UI before real analyses exist. Everything here is
 * synthetic (invented skeletons, invented scores) and must never be presented as a measured result.
 */
import { applyHomography, homographyFromPoints } from './homography.ts';
import {
  ANALYSIS_SCHEMA,
  type AbstainReason,
  type AnalysisFrame,
  type AnalysisV3,
  type FramePerson,
  type Grade,
  type JudgementWindow,
  type Keypoint,
  type LimbKey,
  type Member,
  type MemberJudgement,
  type WindowPattern,
} from './analysis-v3.ts';

export interface DemoOptions {
  seed?: number;
  /** Number of members (1..8). Default 5. */
  memberCount?: number;
  /** Seconds. Default 20.6. */
  duration?: number;
  analysisFps?: number;
  bpm?: number;
  /** Decimal places kept for coordinates. Default 4. */
  precision?: number;
}

const MEMBER_COLORS = ['#4F8CFF', '#B28CFF', '#FF7AC6', '#2DD4D4', '#E2C08D', '#8BD450', '#FF9F6B', '#9AA7FF'];
const MEMBER_NAMES: (string | null)[] = ['민지', '서연', '하윤', '지우', null, '채원', null, null];
const THRESHOLDS = { arm: [10, 20, 30], leg: [5, 10, 15], timing: [0.08, 0.16, 0.24], position: [0.15, 0.3, 0.45] };

const FLOOR_STAGE: [number, number][] = [[-4, 0], [4, 0], [4, 5], [-4, 5]];
const FLOOR_IMAGE: [number, number][] = [[0.02, 0.97], [0.98, 0.97], [0.8, 0.5], [0.2, 0.5]];

// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng: () => number): number {
  const u = Math.max(rng(), 1e-9);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const smooth = (k: number) => {
  const c = clamp(k, 0, 1);
  return c * c * (3 - 2 * c);
};
const easeOut = (k: number) => 1 - Math.pow(1 - clamp(k, 0, 1), 3);

export function gradeFromError(err: number, thresholds: number[]): Grade {
  const e = Math.abs(err);
  if (e <= thresholds[0]) return 'PERFECT';
  if (e <= thresholds[1]) return 'GREAT';
  if (e <= thresholds[2]) return 'GOOD';
  return 'MISS';
}

/** Piecewise-linear 0..100 score from an error magnitude and its three thresholds. */
export function scoreFromError(err: number, thresholds: number[]): number {
  const e = Math.abs(err);
  const [a, b, c] = thresholds;
  if (e <= a) return 100 - (10 * e) / a;
  if (e <= b) return 90 - (20 * (e - a)) / (b - a);
  if (e <= c) return 70 - (30 * (e - b)) / (c - b);
  return Math.max(0, 40 - (40 * (e - c)) / c);
}

export function worstGrade(grades: Grade[]): Grade {
  const order: Grade[] = ['PERFECT', 'GREAT', 'GOOD', 'MISS'];
  return grades.reduce((worst, g) => (order.indexOf(g) > order.indexOf(worst) ? g : worst), 'PERFECT' as Grade);
}

export function gradeFromTotal(total: number): Grade {
  if (total >= 90) return 'PERFECT';
  if (total >= 78) return 'GREAT';
  if (total >= 60) return 'GOOD';
  return 'MISS';
}

// ---------------------------------------------------------------------------
// Poses: arm segment directions as abduction angles (0 = down, 90 = horizontal, 180 = up).

interface ArmPose { upper: number; fore: number }
interface PoseDef { l: ArmPose; r: ArmPose; stance: number; crouch: number }

const arm = (upper: number, fore: number): ArmPose => ({ upper, fore });
const POSE_LIB: Record<string, PoseDef> = {
  neutral: { l: arm(8, 6), r: arm(8, 6), stance: 3, crouch: 0 },
  highV: { l: arm(152, 152), r: arm(152, 152), stance: 7, crouch: 0 },
  lowV: { l: arm(34, 34), r: arm(34, 34), stance: 7, crouch: 0 },
  T: { l: arm(90, 90), r: arm(90, 90), stance: 9, crouch: 0.1 },
  touchdown: { l: arm(90, 180), r: arm(90, 180), stance: 9, crouch: 0.1 },
  clasp: { l: arm(28, -48), r: arm(28, -48), stance: 4, crouch: 0 },
  diagL: { l: arm(152, 152), r: arm(34, 34), stance: 10, crouch: 0.15 },
  diagR: { l: arm(34, 34), r: arm(152, 152), stance: 10, crouch: 0.15 },
  candle: { l: arm(172, 178), r: arm(172, 178), stance: 3, crouch: 0 },
  lungeT: { l: arm(90, 90), r: arm(90, 90), stance: 22, crouch: 0.55 },
};

const BARS: Record<string, string[]> = {
  A: ['highV', 'highV', 'T', 'T', 'lowV', 'lowV', 'clasp', 'clasp'],
  B: ['diagL', 'diagL', 'diagR', 'diagR', 'touchdown', 'touchdown', 'candle', 'candle'],
  C: ['T', 'T', 'highV', 'highV', 'lungeT', 'lungeT', 'diagL', 'neutral'],
};
const BAR_PLAN = ['A', 'B', 'B', 'C', 'A', 'B'];
const MIRROR_BAR = 2;

function mirrorPose(p: PoseDef): PoseDef {
  return { ...p, l: p.r, r: p.l };
}

function blendPose(a: PoseDef, b: PoseDef, k: number): PoseDef {
  const m = (x: ArmPose, y: ArmPose): ArmPose => ({ upper: lerp(x.upper, y.upper, k), fore: lerp(x.fore, y.fore, k) });
  return { l: m(a.l, b.l), r: m(a.r, b.r), stance: lerp(a.stance, b.stance, k), crouch: lerp(a.crouch, b.crouch, k) };
}

// ---------------------------------------------------------------------------

interface WindowErr {
  armL: number;
  armR: number;
  leg: number;
  legSide: 'l' | 'r';
  timing: number;
  abstain: AbstainReason | null;
}

const SKILL = [0.6, 1.0, 1.35, 1.7, 1.1, 0.9, 1.2, 1.0];

export function makeDemoAnalysis(options: DemoOptions = {}): AnalysisV3 {
  const seed = options.seed ?? 20261212;
  const n = clamp(Math.round(options.memberCount ?? 5), 1, 8);
  const duration = options.duration ?? 20.6;
  const analysisFps = options.analysisFps ?? 15;
  const bpm = options.bpm ?? 158;
  const prec = Math.pow(10, options.precision ?? 4);
  const r4 = (v: number) => Math.round(v * prec) / prec + 0; // `+ 0` turns -0 into 0 so JSON round-trips
  const W = 1920;
  const H = 1080;

  const period = 60 / bpm;
  const firstBeat = 0.5;
  const half = period / 2;
  const rngErr = mulberry32(seed);
  const rngNoise = mulberry32(seed ^ 0x9e3779b9);
  const rngStop = mulberry32(seed ^ 0x85ebca6b);

  // ---- audio grid
  const beats: number[] = [];
  const counts: { t: number; bar: number; count: number }[] = [];
  const downbeats: number[] = [];
  for (let i = 0; firstBeat + i * period <= duration - 0.05; i++) {
    const t = r4(firstBeat + i * period);
    beats.push(t);
    counts.push({ t, bar: Math.floor(i / 8), count: (i % 8) + 1 });
    if (i % 8 === 0) downbeats.push(t);
  }
  const barSpan = 8 * period;
  const sections = [
    { start: 0, end: r4(firstBeat + 3 * barSpan), label: 'verse' },
    { start: r4(firstBeat + 3 * barSpan), end: duration, label: 'chorus' },
  ];

  // ---- members & floor
  const members: Member[] = Array.from({ length: n }, (_, i) => ({
    id: `m${i + 1}`,
    label: String(i + 1),
    name: MEMBER_NAMES[i] ?? null,
    color: MEMBER_COLORS[i],
    slotOrder: i,
    role: n >= 5 && i === 0 ? 'mirror-L' : n >= 5 && i === n - 1 ? 'mirror-R' : n >= 3 && i === Math.floor(n / 2) ? 'center' : null,
  }));
  const mid = (n - 1) / 2;
  const baseFloor = members.map((_, i): [number, number] => [(i - mid) * 1.55, 2.5 - 0.32 * Math.abs(i - mid)]);

  const hom = homographyFromPoints(FLOOR_STAGE, FLOOR_IMAGE);
  if (!hom) throw new Error('demo floor homography is degenerate');
  const project = (x: number, y: number) => applyHomography(hom, x, y) ?? [0.5, 0.9];
  /** Pixels per metre at a floor position (horizontal ground scale). */
  const pxPerM = (x: number, y: number) => {
    const a = project(x - 0.5, y);
    const b = project(x + 0.5, y);
    return Math.abs(b[0] - a[0]) * W;
  };

  // ---- events (only when the clip is long enough)
  const waveT0 = r4(firstBeat + 3 * barSpan + 0.8);
  const waveT1 = r4(waveT0 + 1.9);
  const hasWave = n >= 3 && waveT1 + 0.5 < duration;
  const trT0 = r4(firstBeat + 4 * barSpan + 2.2);
  const trT1 = r4(trT0 + 1.6);
  const hasTransition = n >= 4 && trT1 + 0.5 < duration;
  const waveLag = members.map((_, i) => r4(i * 0.19));
  const moverIdx = hasTransition ? [1, n - 2] : [];
  const trTarget = new Map<number, [number, number]>();
  if (hasTransition) {
    trTarget.set(moverIdx[0], [baseFloor[moverIdx[0]][0] + 0.75, 3.35]);
    trTarget.set(moverIdx[1], [baseFloor[moverIdx[1]][0] - 0.75, 3.35]);
  }
  const trDepart = (i: number) => (i === moverIdx[0] ? trT0 : trT0 + 0.1);
  const trArrive = (i: number) => (i === moverIdx[0] ? trT1 - 0.1 : trT1 + 0.1);

  const floorAt = (i: number, t: number): [number, number] => {
    const base = baseFloor[i];
    const target = trTarget.get(i);
    if (!hasTransition || !target) return base;
    const k = smooth((t - trDepart(i)) / Math.max(0.01, trArrive(i) - trDepart(i)));
    return [lerp(base[0], target[0], k), lerp(base[1], target[1], k)];
  };

  // ---- judgement windows & injected errors (the error model drives both poses and scores)
  const windowCount = Math.max(0, Math.floor((duration - firstBeat) / half));
  const errs: WindowErr[][] = members.map((_, mi) =>
    Array.from({ length: windowCount }, (_, k) => {
      const sigma = SKILL[mi];
      const side = (): number => (rngErr() < 0.5 ? -1 : 1);
      const e: WindowErr = {
        armL: side() * Math.abs(gauss(rngErr)) * 5.6 * sigma,
        armR: side() * Math.abs(gauss(rngErr)) * 5.6 * sigma,
        leg: side() * Math.abs(gauss(rngErr)) * 2.2 * sigma,
        legSide: rngErr() < 0.5 ? 'l' : 'r',
        timing: gauss(rngErr) * 0.045 * sigma,
        abstain: null,
      };
      // Rare ordinary slips so the timeline shows GREAT/GOOD now and then.
      if (rngErr() < 0.09 * sigma) e.armR += side() * (12 + rngErr() * 10);
      if (rngErr() < 0.07 * sigma) e.timing += side() * (0.1 + rngErr() * 0.08);
      void k;
      return e;
    }),
  );
  const winIdx = (bar: number, count: number, h = 0) => (bar * 8 + (count - 1)) * 2 + h;
  const setErr = (mi: number, bar: number, count: number, patch: Partial<WindowErr>, spans = 2) => {
    if (mi >= n) return;
    for (let h = 0; h < spans; h++) {
      const e = errs[mi][winIdx(bar, count, 0) + h];
      if (e) Object.assign(e, patch);
    }
  };
  // Designed moments the drill cards should surface (bars are 0-based here).
  setErr(0, 0, 1, { armL: 1, armR: 1, leg: 1, timing: 0.005 }, 16);
  setErr(3, 2, 5, { armR: -18, timing: 0.12 }, 3);
  setErr(1, 1, 3, { armL: 24, timing: 0.19 }, 2);
  setErr(2, 0, 7, { armL: -29, armR: -9 }, 3);
  setErr(4, 4, 2, { leg: 11.5, legSide: 'r' }, 3);
  setErr(Math.min(3, n - 1), 5, 6, { timing: -0.15 }, 2);
  // Team-wide sloppy moments (everyone a bit late / a bit off), so the team timeline is not uniformly green.
  for (let mi = 0; mi < n; mi++) {
    setErr(mi, 1, 3, { timing: 0.17 + 0.05 * ((mi * 7) % 3), armL: 16 + ((mi * 5) % 4) * 4 }, 3);
    setErr(mi, 4, 5, { armL: -(22 + ((mi * 3) % 4) * 5), armR: 18 + ((mi * 5) % 3) * 6, timing: 0.07 * (mi % 3) }, 3);
    setErr(mi, 5, 2, { timing: -0.2 - 0.04 * (mi % 2), leg: 9 + (mi % 3) * 4 }, 2);
    setErr(mi, 2, 8, { timing: 0.1 + 0.03 * (mi % 2), armR: 12 + (mi % 3) * 3 }, 1);
  }
  // Identity trouble: member 3 is occluded, then briefly carries an unassigned tracklet id.
  const occT0 = 8.0;
  const occT1 = 8.6;
  const lostT1 = 10.2;
  const hasIdSwap = n >= 4 && duration > lostT1 + 1;
  if (hasIdSwap) {
    for (let k = 0; k < windowCount; k++) {
      const t0 = firstBeat + k * half;
      if (t0 >= occT0 && t0 < occT1) errs[2][k].abstain = 'occluded';
      else if (t0 >= occT1 && t0 < lostT1) errs[2][k].abstain = 'low-conf';
    }
  }
  if (n >= 5 && duration > 18) {
    for (let k = 0; k < windowCount; k++) {
      const t0 = firstBeat + k * half;
      if (t0 >= 17.0 && t0 < 17.6) errs[n - 1][k].abstain = 'low-conf';
    }
  }

  const errAt = (mi: number, t: number) => {
    const list = errs[mi];
    if (list.length === 0) return { armL: 0, armR: 0, leg: 0, legSide: 'l' as const, timing: 0 };
    const x = (t - firstBeat) / half - 0.5;
    const i0 = clamp(Math.floor(x), 0, list.length - 1);
    const i1 = clamp(i0 + 1, 0, list.length - 1);
    const k = clamp(x - i0, 0, 1);
    const a = list[i0];
    const b = list[i1];
    return { armL: lerp(a.armL, b.armL, k), armR: lerp(a.armR, b.armR, k), leg: lerp(a.leg, b.leg, k), legSide: k < 0.5 ? a.legSide : b.legSide, timing: lerp(a.timing, b.timing, k) };
  };

  // ---- pose evaluation
  const SNAP = 0.15;
  const poseOf = (name: string): PoseDef => POSE_LIB[name] ?? POSE_LIB.neutral;
  const beatPose = (mi: number, beatIndex: number): PoseDef => {
    if (beatIndex < 0) return POSE_LIB.neutral;
    const bar = Math.floor(beatIndex / 8);
    const plan = BARS[BAR_PLAN[Math.min(bar, BAR_PLAN.length - 1)]];
    const base = poseOf(plan[beatIndex % 8]);
    const mirrored = n >= 4 && bar === MIRROR_BAR && mi >= Math.ceil(n / 2);
    return mirrored ? mirrorPose(base) : base;
  };
  const poseAt = (mi: number, t: number): PoseDef => {
    const e = errAt(mi, t);
    let delay = e.timing;
    if (hasWave) {
      const w = smooth((t - waveT0) / 0.35) * (1 - smooth((t - waveT1) / 0.35));
      delay += waveLag[mi] * w;
    }
    const te = t - delay;
    const k = Math.ceil((te - firstBeat) / period);
    const bk = firstBeat + k * period;
    const prev = beatPose(mi, k - 1);
    const next = beatPose(mi, k);
    const into = (te - (bk - SNAP)) / SNAP;
    const base = into > 0 ? blendPose(prev, next, easeOut(into)) : prev;
    return {
      l: { upper: base.l.upper + e.armL, fore: base.l.fore + e.armL },
      r: { upper: base.r.upper + e.armR, fore: base.r.fore + e.armR },
      stance: base.stance,
      crouch: base.crouch,
    };
  };

  // ---- skeleton (cm in a body frame: x image-right, h up). Person's LEFT appears on image-right.
  const buildSkeleton = (pose: PoseDef, legErr: number, legSide: 'l' | 'r', bob: number): Map<string, [number, number]> => {
    const pts = new Map<string, [number, number]>();
    const hipHalf = 12;
    const shHalf = 19;
    const legLen = 42;
    const stanceLegs = (side: 'l' | 'r') => pose.stance + (side === legSide ? legErr : 0);
    const ankleDx = (side: 'l' | 'r') => hipHalf + 84 * Math.sin((stanceLegs(side) * Math.PI) / 180) * 0.9;
    const targetD = 84 * (1 - 0.2 * pose.crouch);
    const hipH = Math.sqrt(Math.max(targetD * targetD - Math.pow(Math.max(ankleDx('l'), ankleDx('r')) - hipHalf, 2), 30 * 30)) + bob;
    for (const [side, sgn] of [['l', 1], ['r', -1]] as const) {
      const ax = sgn * ankleDx(side);
      const hx = sgn * hipHalf;
      const dx = ax - hx;
      const d = Math.min(Math.hypot(dx, hipH), 2 * legLen - 0.5);
      const bend = Math.sqrt(Math.max(legLen * legLen - (d / 2) * (d / 2), 0));
      const mx = hx + dx / 2;
      const mh = hipH / 2;
      // Knee sits on the perpendicular bisector, pushed away from the body centre.
      const px = hipH / Math.hypot(dx, hipH);
      const ph = dx / Math.hypot(dx, hipH);
      pts.set(`${side}Hip`, [hx, hipH]);
      pts.set(`${side}Knee`, [mx + sgn * px * bend, mh + sgn * ph * bend]);
      pts.set(`${side}Ankle`, [ax, 0]);
    }
    const shH = hipH + 50;
    const lean = 0;
    for (const [side, sgn, ap] of [['l', 1, pose.l], ['r', -1, pose.r]] as const) {
      const sx = sgn * shHalf + lean;
      const dirOf = (a: number): [number, number] => [sgn * Math.sin((a * Math.PI) / 180), -Math.cos((a * Math.PI) / 180)];
      const [ux, uh] = dirOf(ap.upper);
      const [fx, fh] = dirOf(ap.fore);
      const ex = sx + ux * 29;
      const eh = shH + uh * 29;
      pts.set(`${side}Shoulder`, [sx, shH]);
      pts.set(`${side}Elbow`, [ex, eh]);
      pts.set(`${side}Wrist`, [ex + fx * 27, eh + fh * 27]);
    }
    pts.set('nose', [lean, shH + 30]);
    pts.set('lEye', [4, shH + 34]);
    pts.set('rEye', [-4, shH + 34]);
    pts.set('lEar', [8.5, shH + 31]);
    pts.set('rEar', [-8.5, shH + 31]);
    return pts;
  };
  const COCO_ORDER = ['nose', 'lEye', 'rEye', 'lEar', 'rEar', 'lShoulder', 'rShoulder', 'lElbow', 'rElbow', 'lWrist', 'rWrist', 'lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle'];

  const makePerson = (id: string, mi: number, floor: [number, number], t: number, pose: PoseDef, legErr: number, legSide: 'l' | 'r', occluded: boolean, lowConf: boolean): FramePerson => {
    const bob = Math.sin((t - firstBeat) * Math.PI * 2 / period) * 1.2 - 1.2;
    const sk = buildSkeleton(pose, legErr, legSide, bob);
    const foot = project(floor[0], floor[1]);
    const scale = pxPerM(floor[0], floor[1]) / 100; // px per cm
    const kp: Keypoint[] = COCO_ORDER.map((name) => {
      const [cx, ch] = sk.get(name) as [number, number];
      const jitter = 0.0012;
      const x = foot[0] + (cx * scale) / W + (rngNoise() - 0.5) * jitter;
      const y = foot[1] - (ch * scale) / H + (rngNoise() - 0.5) * jitter;
      const isLower = name.includes('Knee') || name.includes('Ankle');
      let conf = 0.93 - rngNoise() * 0.06;
      if (occluded && (isLower || name.includes('Wrist') || name.includes('Elbow'))) conf = 0.15 + rngNoise() * 0.2;
      if (lowConf) conf = 0.35 + rngNoise() * 0.25;
      return [r4(x), r4(y), r4(conf)] as Keypoint;
    });
    const xs = kp.map((k) => k[0]);
    const ys = kp.map((k) => k[1]);
    return {
      id,
      kp,
      box: [r4(Math.min(...xs) - 0.012), r4(Math.min(...ys) - 0.02), r4(Math.max(...xs) + 0.012), r4(Math.max(...ys) + 0.015)],
      floor: [r4(floor[0]), r4(floor[1])],
      occluded,
    };
  };

  // ---- frames
  const frames: AnalysisFrame[] = [];
  const frameCount = Math.floor(duration * analysisFps) + 1;
  for (let f = 0; f < frameCount; f++) {
    const t = f / analysisFps;
    const people: FramePerson[] = [];
    for (let mi = 0; mi < n; mi++) {
      const floor = floorAt(mi, t);
      const e = errAt(mi, t);
      const pose = poseAt(mi, t);
      let id = members[mi].id;
      let occluded = false;
      let lowConf = false;
      if (hasIdSwap && mi === 2) {
        if (t >= occT0 && t < occT1) occluded = true;
        else if (t >= occT1 && t < lostT1) {
          id = 't17';
          lowConf = true;
        }
      }
      people.push(makePerson(id, mi, floor, t, pose, e.leg, e.legSide, occluded, lowConf));
    }
    // A bystander tracklet (not a member) at the edge of the stage.
    if (n >= 5 && t >= 3 && t <= 12.4) {
      const sway = Math.sin(t * 1.3) * 0.04;
      people.push(makePerson('t41', 0, [4.05 + sway, 1.0], t, POSE_LIB.neutral, 0, 'l', false, false));
    }
    frames.push({ t: r4(t), people });
  }

  // ---- judgements
  const windows: JudgementWindow[] = [];
  const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const rnd1 = (v: number | null): number | null => (v === null ? null : Math.round(v * 10) / 10 + 0);
  for (let k = 0; k < windowCount; k++) {
    const t0 = firstBeat + k * half;
    const t1 = t0 + half;
    const beatIndex = Math.floor(k / 2);
    const inWave = hasWave && t0 >= waveT0 - 0.05 && t1 <= waveT1 + 0.2;
    const inTransition = hasTransition && t1 > trT0 && t0 < trT1 + 0.1;
    const bar = Math.floor(beatIndex / 8);
    const pattern: WindowPattern = inWave ? 'wave' : inTransition ? 'transition' : bar === MIRROR_BAR && n >= 4 ? 'mirror' : 'unison';
    const memberJ: Record<string, MemberJudgement> = {};
    const arms: number[] = [];
    const legs: number[] = [];
    const timings: number[] = [];
    members.forEach((m, mi) => {
      const e = errs[mi][k];
      if (e.abstain) {
        memberJ[m.id] = { arm: null, leg: null, timing: null, total: null, grade: null, limbs: {}, armErrDeg: null, legErrDeg: null, timingErrSec: null, abstain: e.abstain };
        return;
      }
      const lLegErr = e.legSide === 'l' ? e.leg : e.leg * 0.35;
      const rLegErr = e.legSide === 'r' ? e.leg : e.leg * 0.35;
      const armErr = Math.abs(e.armL) >= Math.abs(e.armR) ? e.armL : e.armR;
      const legErr = Math.abs(lLegErr) >= Math.abs(rLegErr) ? lLegErr : rLegErr;
      const armScore = scoreFromError(Math.max(Math.abs(e.armL), Math.abs(e.armR)), THRESHOLDS.arm);
      const legScore = scoreFromError(Math.max(Math.abs(lLegErr), Math.abs(rLegErr)), THRESHOLDS.leg);
      const timingScore = scoreFromError(e.timing, THRESHOLDS.timing);
      const total = (armScore + legScore + timingScore) / 3;
      memberJ[m.id] = {
        arm: rnd1(armScore),
        leg: rnd1(legScore),
        timing: rnd1(timingScore),
        total: rnd1(total),
        grade: worstGrade([
          gradeFromError(Math.max(Math.abs(e.armL), Math.abs(e.armR)), THRESHOLDS.arm),
          gradeFromError(Math.max(Math.abs(lLegErr), Math.abs(rLegErr)), THRESHOLDS.leg),
          gradeFromError(e.timing, THRESHOLDS.timing),
        ]),
        limbs: {
          lArm: gradeFromError(e.armL, THRESHOLDS.arm),
          rArm: gradeFromError(e.armR, THRESHOLDS.arm),
          lLeg: gradeFromError(lLegErr, THRESHOLDS.leg),
          rLeg: gradeFromError(rLegErr, THRESHOLDS.leg),
        } satisfies Record<LimbKey, Grade>,
        armErrDeg: Math.round(armErr * 10) / 10 + 0,
        legErrDeg: Math.round(legErr * 10) / 10 + 0,
        timingErrSec: Math.round(e.timing * 1000) / 1000 + 0,
        abstain: null,
      };
      arms.push(armScore);
      legs.push(legScore);
      timings.push(timingScore);
    });
    const formation = clamp((inTransition ? 80 : 92) + gauss(rngErr) * 3 + (inWave ? -4 : 0), 40, 100);
    const arm = mean(arms);
    const leg = mean(legs);
    const timing = mean(timings);
    const total = arm === null || leg === null || timing === null ? null : 0.25 * (arm + leg + timing + formation);
    windows.push({
      t0: r4(t0),
      t1: r4(t1),
      bar,
      count: (beatIndex % 8) + 1,
      half: k % 2,
      team: { arm: rnd1(arm), leg: rnd1(leg), timing: rnd1(timing), formation: rnd1(formation), total: rnd1(total), grade: total === null ? null : gradeFromTotal(total) },
      members: memberJ,
      pattern,
      tags: inWave ? ['wave'] : inTransition ? ['formation-change'] : [],
    });
  }

  // ---- events
  const stopPoints = beats.flatMap((b) => {
    const out = [];
    for (let j = 0; j < 2; j++) {
      const mi = Math.floor(rngStop() * n);
      out.push({ t: r4(b + gauss(rngStop) * 0.03), member: members[mi].id, limb: rngStop() < 0.5 ? 'lArm' : 'rArm', nearestBeat: b, errSec: r4(gauss(rngStop) * 0.03) });
    }
    return out;
  });
  const waves = hasWave
    ? [{ t0: waveT0, t1: waveT1, direction: 'left-to-right', order: members.map((m) => m.id), lagSec: waveLag, spacingCv: 0.12 }]
    : [];
  const transitions = hasTransition
    ? [{ t0: trT0, t1: trT1, movers: moverIdx.map((i) => members[i].id), departSpreadSec: 0.1, arriveSpreadSec: 0.2 }]
    : [];

  // ---- summary
  const gradeCounts: Record<Grade, number> = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
  for (const w of windows) if (w.team.grade) gradeCounts[w.team.grade]++;
  const barTotals = new Map<number, number[]>();
  for (const w of windows) if (w.team.total !== null) barTotals.set(w.bar, [...(barTotals.get(w.bar) ?? []), w.team.total]);
  let bestBar: number | null = null;
  let bestAvg = -1;
  for (const [bar, list] of barTotals) {
    if (list.length < 16) continue;
    const avg = list.reduce((a, b) => a + b, 0) / list.length;
    if (avg > bestAvg) {
      bestAvg = avg;
      bestBar = bar;
    }
  }
  const memberTotals = members.map((m) => ({ id: m.id, total: mean(windows.map((w) => w.members[m.id]?.total).filter((v): v is number => typeof v === 'number')) }));
  const ranked = [...memberTotals].sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
  const col = (key: 'arm' | 'leg' | 'timing' | 'formation' | 'total') => rnd1(mean(windows.map((w) => w.team[key]).filter((v): v is number => typeof v === 'number')));

  return {
    schema: ANALYSIS_SCHEMA,
    createdAt: '2026-12-12T00:00:00Z',
    source: { videoFile: 'demo.mp4', title: '데모 · 합성 시연 데이터', width: W, height: H, fps: 30, duration, analysisFps },
    pipeline: { pose: 'synthetic', tracker: 'synthetic', beats: 'synthetic grid', version: 'demo-0.1' },
    audio: { bpm, beats, downbeats, countOffset: 0, counts, sections },
    members,
    frames,
    floor: { imagePoints: FLOOR_IMAGE, stagePoints: FLOOR_STAGE, method: 'manual-4pt' },
    judgements: { unit: 'half-beat', thresholds: THRESHOLDS, windows },
    events: { stopPoints, waves, transitions },
    summary: {
      total: col('total'),
      arm: col('arm'),
      leg: col('leg'),
      timing: col('timing'),
      formation: col('formation'),
      gradeCounts,
      bestBar,
      members: Object.fromEntries(ranked.map((m, i) => [m.id, { total: rnd1(m.total), rank: i + 1 }])),
    },
  };
}
