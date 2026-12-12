import {
  POSE_ARM_ANGLES,
  ROUTINE_POSES,
  mirrorMotionSnippet,
  mirrorRoutinePose,
  type MotionFrame,
  type MotionLibrary,
  type MotionMove,
  type MotionSnippet,
  type RoutinePose,
} from "../../shared-domain/src/index.ts";
import { countCoord, memberStagePosition, type PlaybackModel } from "./motion.ts";

/**
 * Turns a routine into motion made of REAL human keypoint snippets (`kc-motion-lib-v1`): for every member and every
 * count it picks a snippet of the wanted pose (or its mirror image), time-warps it so that the snap lands on the
 * beat, and cross-fades from the previous count's pose with rigid limbs. Pure and deterministic per seed.
 *
 * Output joints are in metres: x = audience-right, y = up, relative to the floor point under the hips.
 */

export interface Choice {
  snippet: MotionSnippet;
  moveId: string;
  /** pose the routine asks for */
  wanted: RoutinePose;
  /** pose the snippet actually shows */
  shown: RoutinePose;
  mirrored: boolean;
  /** no snippet of the wanted pose or its mirror exists in the library, the nearest pose was used */
  substituted: boolean;
}

export interface Realization {
  model: PlaybackModel;
  library: MotionLibrary;
  /** [member][count] */
  choices: Choice[][];
  /** per-member body scale: metres per torso unit */
  scales: number[];
  /** time at which the snap into each count's pose starts, per member [member][count] */
  starts: number[][];
  neutral: Choice;
  stats: { counts: number; substituted: number; mirrored: number; snippetsUsed: number };
}

export interface RealizedFrame {
  member: number;
  /** stage position of the floor point (m): x audience-right, depth away from the audience */
  x: number;
  depth: number;
  /** 17 joints, metres, relative to the floor point under the hips */
  joints: [number, number][];
  conf: number[];
  pose: RoutinePose;
  moving: boolean;
  substituted: boolean;
  snippetId: string;
}

export const TORSO_M = 0.48;
/** The snap into a pose takes this long (s), capped at 45 % of a count so fast songs still get a clean hold. */
export const APPROACH_SECONDS = 0.17;
const approachOf = (period: number) => Math.min(APPROACH_SECONDS, 0.45 * period);

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const poseDistance = (a: RoutinePose, b: RoutinePose): number => {
  const x = POSE_ARM_ANGLES[a];
  const y = POSE_ARM_ANGLES[b];
  const d = (u: number, v: number) => Math.abs((((u - v + 180) % 360) + 360) % 360 - 180);
  return (d(x.leftUpper, y.leftUpper) + d(x.leftForearm, y.leftForearm) + d(x.rightUpper, y.rightUpper) + d(x.rightForearm, y.rightForearm)) / 4;
};

interface Candidate {
  snippet: MotionSnippet;
  moveId: string;
  shown: RoutinePose;
  mirrored: boolean;
}

/** Index (in steps) of the frame in which the snippet's pose has arrived. */
const arrivalStep = (s: MotionSnippet, steps: number) => Math.min(1, Math.max(0, s.snapAt ?? 0.25)) * steps;

/** Library index: hold snippets per pose, with lazily created mirror images. */
class Index {
  private byPose = new Map<RoutinePose, MotionMove[]>();
  private mirrors = new Map<string, MotionSnippet>();
  readonly transitions = new Map<string, number>();
  readonly poses: RoutinePose[];
  readonly library: MotionLibrary;

  constructor(library: MotionLibrary) {
    this.library = library;
    for (const move of library.moves) {
      if (move.kind !== "hold" || move.pose === null || move.beats !== 1 || move.snippets.length === 0) continue;
      this.byPose.set(move.pose, [...(this.byPose.get(move.pose) ?? []), move]);
    }
    this.poses = ROUTINE_POSES.filter((p) => this.byPose.has(p));
    for (const t of library.transitions) this.transitions.set(`${t.from}>${t.to}`, t.count);
  }

  private mirrorOf(snippet: MotionSnippet): MotionSnippet {
    let m = this.mirrors.get(snippet.id);
    if (!m) {
      m = mirrorMotionSnippet(snippet);
      this.mirrors.set(snippet.id, m);
    }
    return m;
  }

  candidates(pose: RoutinePose): { list: Candidate[]; substituted: boolean } {
    const direct = (this.byPose.get(pose) ?? []).flatMap((move) => move.snippets.map((snippet) => ({ snippet, moveId: move.id, shown: pose, mirrored: false })));
    const mirrorPose = mirrorRoutinePose(pose);
    const flipped =
      mirrorPose === pose
        ? [] // symmetric pose: mirroring only adds a left/right-swapped variant of the same look
        : (this.byPose.get(mirrorPose) ?? []).flatMap((move) => move.snippets.map((snippet) => ({ snippet: this.mirrorOf(snippet), moveId: move.id, shown: pose, mirrored: true })));
    const list = [...direct, ...flipped];
    if (list.length) return { list, substituted: false };
    // nothing for this pose: use the nearest pose that exists
    let best: RoutinePose | null = null;
    let bestD = Infinity;
    for (const p of this.poses) {
      const d = Math.min(poseDistance(pose, p), poseDistance(pose, mirrorRoutinePose(p)));
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (best === null) throw new RangeError("The motion library has no hold snippets.");
    const useMirror = poseDistance(pose, mirrorRoutinePose(best)) < poseDistance(pose, best);
    const source = useMirror ? mirrorRoutinePose(best) : best;
    const near = (this.byPose.get(source) ?? []).flatMap((move) =>
      move.snippets.map((snippet) => ({ snippet: useMirror ? this.mirrorOf(snippet) : snippet, moveId: move.id, shown: best!, mirrored: useMirror })),
    );
    return { list: near, substituted: true };
  }
}

function cellPose(model: PlaybackModel, member: number, k: number): RoutinePose {
  for (let i = Math.min(k, model.totalCounts - 1); i >= 0; i--) {
    const cell = model.expanded.cells[member][i];
    if (cell) return cell.pose;
  }
  return "neutral";
}

export interface RealizeOptions {
  seed?: string;
}

export function realizeRoutine(model: PlaybackModel, library: MotionLibrary, options: RealizeOptions = {}): Realization {
  const seed = options.seed ?? "kc";
  const index = new Index(library);
  if (index.poses.length === 0) throw new RangeError("The motion library has no hold snippets.");
  const members = model.routine.members.length;
  const n = model.totalCounts;
  const times = model.countTimes;
  const periodAt = (k: number) => (k + 1 < n ? times[k + 1] - times[k] : model.period);

  const pick = (pose: RoutinePose, member: number, k: number, prev: Choice | null, recent: string[]): Choice => {
    const { list, substituted } = index.candidates(pose);
    let best: Candidate | null = null;
    let bestScore = -Infinity;
    for (const c of list) {
      let score = c.snippet.quality + (c.mirrored ? -0.03 : 0);
      score += 0.35 * hash(`${seed}|${member}|${k}|${c.snippet.id}`);
      if (recent.includes(c.snippet.id)) score -= 0.4;
      if (prev) {
        const seen = index.transitions.get(`${prev.moveId}>${c.moveId}`) ?? 0;
        score += 0.12 * Math.min(1, Math.log1p(seen) / 4);
      }
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    const c = best!;
    return { snippet: c.snippet, moveId: c.moveId, wanted: pose, shown: c.shown, mirrored: c.mirrored, substituted };
  };

  const neutral = pick("neutral", 0, -1, null, []);
  const choices: Choice[][] = [];
  const starts: number[][] = [];
  let substituted = 0;
  let mirrored = 0;
  const used = new Set<string>();
  for (let m = 0; m < members; m++) {
    const row: Choice[] = [];
    const recent: string[] = [];
    let prev: Choice | null = null;
    for (let k = 0; k < n; k++) {
      const pose = cellPose(model, m, k);
      let choice: Choice;
      if (prev && prev.wanted === pose) {
        // the same pose again: keep this member's snippet so a held pose stays one consistent real person
        choice = prev;
      } else {
        choice = pick(pose, m, k, prev, recent);
        recent.push(choice.snippet.id);
        if (recent.length > 4) recent.shift();
      }
      if (choice.substituted) substituted++;
      if (choice.mirrored) mirrored++;
      used.add(choice.snippet.id);
      row.push(choice);
      prev = choice;
    }
    choices.push(row);
    starts.push(row.map((_, k) => times[k] - approachOf(periodAt(k))));
  }
  const scales = Array.from({ length: members }, (_, m) => TORSO_M * (0.94 + 0.12 * hash(`${seed}|scale|${m}`)));
  return { model, library, choices, scales, starts, neutral, stats: { counts: members * n, substituted, mirrored, snippetsUsed: used.size } };
}

// ---------------------------------------------------------------------------------------------
// Sampling
// ---------------------------------------------------------------------------------------------

/** Linear interpolation inside a snippet; `f` is in steps (0..beats*stepsPerBeat), clamped. */
export function snippetFrameAt(snippet: MotionSnippet, f: number): MotionFrame {
  const last = snippet.kp.length - 1;
  const c = Math.min(last, Math.max(0, f));
  const i = Math.min(last - 1, Math.floor(c));
  const s = c - i;
  const a = snippet.kp[i];
  const b = snippet.kp[Math.min(last, i + 1)];
  return a.map((p, j) => [p[0] + (b[j][0] - p[0]) * s, p[1] + (b[j][1] - p[1]) * s, p[2] + (b[j][2] - p[2]) * s]) as MotionFrame;
}

const CHAINS: readonly [number, number, number][] = [
  [5, 7, 9],
  [6, 8, 10],
  [11, 13, 15],
  [12, 14, 16],
];

function lerpAngle(a: number, b: number, s: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * s;
}

/** Cross-fade two frames keeping every limb segment rigid (angles and lengths are blended, not positions). */
export function blendFrames(a: MotionFrame, b: MotionFrame, s: number): MotionFrame {
  if (s <= 0) return a;
  if (s >= 1) return b;
  const out = a.map((p, j) => [p[0] + (b[j][0] - p[0]) * s, p[1] + (b[j][1] - p[1]) * s, p[2] + (b[j][2] - p[2]) * s]) as MotionFrame;
  for (const [r, m, e] of CHAINS) {
    for (const [from, to] of [
      [r, m],
      [m, e],
    ] as const) {
      const ax = a[to][0] - a[from][0];
      const ay = a[to][1] - a[from][1];
      const bx = b[to][0] - b[from][0];
      const by = b[to][1] - b[from][1];
      const ang = lerpAngle(Math.atan2(ay, ax), Math.atan2(by, bx), s);
      const l = Math.hypot(ax, ay) + (Math.hypot(bx, by) - Math.hypot(ax, ay)) * s;
      out[to] = [out[from][0] + Math.cos(ang) * l, out[from][1] + Math.sin(ang) * l, out[to][2]];
    }
  }
  return out;
}

const hipMidOf = (f: MotionFrame): [number, number] => [(f[11][0] + f[12][0]) / 2, (f[11][1] + f[12][1]) / 2];

const GAIT_STRIDE_M = 0.62;

/** Pose of one member at time t (see the file comment for how). */
export function sampleMember(r: Realization, member: number, t: number): RealizedFrame {
  const { model, choices, starts } = r;
  const row = choices[member];
  const st = starts[member];
  const steps = r.library.stepsPerBeat;
  const times = model.countTimes;

  // last count whose snippet has started
  let lo = -1;
  let hi = st.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (st[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  const k = lo;

  const stepsF = (c: Choice, local: number, period: number) => arrivalStep(c.snippet, steps) + (Math.max(0, local) / period) * steps;
  let frame: MotionFrame;
  let shown: Choice;
  if (k < 0) {
    shown = row[0];
    frame = snippetFrameAt(r.neutral.snippet, steps);
  } else {
    const c = row[k];
    shown = c;
    const period = k + 1 < times.length ? times[k + 1] - times[k] : model.period;
    const local = t - times[k];
    // the pose of this count, from its arrival on the beat onwards (real micro-motion of the hold)
    const cur = snippetFrameAt(c.snippet, stepsF(c, local, period));
    let prev: MotionFrame;
    if (k > 0) {
      const pc = row[k - 1];
      const pp = times[k] - times[k - 1];
      prev = snippetFrameAt(pc.snippet, stepsF(pc, st[k] - times[k - 1], pp)); // where the previous pose is when the snap starts
    } else prev = snippetFrameAt(r.neutral.snippet, steps);
    const u = Math.min(1, Math.max(0, (t - st[k]) / (times[k] - st[k])));
    // snap profile over the approach: quick start, soft landing (sine ease-out; a quartic would exceed 25 m/s at the start)
    const w = Math.sin((u * Math.PI) / 2);
    frame = blendFrames(prev, cur, w);
  }

  const pos = memberStagePosition(model, member, t);
  const scale = r.scales[member];
  const [hx, hy] = hipMidOf(frame);
  let ground = Math.min(frame[15][1], frame[16][1]);
  if (!Number.isFinite(ground)) ground = hy - 1.8;
  const joints = frame.map((p) => [(p[0] - hx) * scale, (p[1] - ground) * scale]) as [number, number][];

  if (pos.moving) {
    // while the formation changes, walk: alternate lifting the feet by distance travelled
    const phase = (pos.travelled / GAIT_STRIDE_M) * Math.PI * 2;
    const liftL = 0.12 * Math.max(0, Math.cos(phase));
    const liftR = 0.12 * Math.max(0, -Math.cos(phase));
    joints[15][1] += liftL;
    joints[16][1] += liftR;
    joints[13][1] += liftL * 0.55;
    joints[14][1] += liftR * 0.55;
  }
  return {
    member,
    x: pos.x,
    depth: pos.depth,
    joints,
    conf: frame.map((p) => p[2]),
    pose: shown.shown,
    moving: pos.moving,
    substituted: shown.substituted,
    snippetId: shown.snippet.id,
  };
}

export function sampleRealization(r: Realization, t: number): RealizedFrame[] {
  return r.choices.map((_, m) => sampleMember(r, m, t));
}

/** Convenience: the count the routine is on at time t (for HUDs). */
export const realizedCount = (r: Realization, t: number) => countCoord(r.model, t);
