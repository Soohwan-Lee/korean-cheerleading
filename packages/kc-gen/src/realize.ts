import {
  POSE_ARM_ANGLES,
  ROUTINE_POSES,
  applyCuration,
  mirrorMotionSnippet,
  mirrorRoutinePose,
  type MotionFrame,
  type MotionLibrary,
  type MotionCuration,
  type MotionMove,
  type MotionSnippet,
  type RoutinePose,
  type RoutineStep,
  routineRoleForMember,
} from "../../shared-domain/src/index.ts";
import { blendFrames, snippetFrameAt } from "./frames.ts";
import { phraseLibOf, slotAt, type PhrasePlan } from "./phrase-plan.ts";
import { countCoord, memberStagePosition, type PlaybackModel } from "./motion.ts";
import { poseDistanceDeg } from "./motionlib-build.ts";

export { blendFrames, snippetFrameAt };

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
  /** set when this count is one beat of a real mined phrase (the snippet is the whole 4-/8-count phrase) */
  phrase?: PhraseRef;
}

export interface PhraseRef {
  bar: number;
  /** 0-based count in the bar where the phrase starts */
  offset: number;
  /** beat of the phrase this count shows (0-based) */
  beat: number;
  beats: number;
  /** `bar:offset` of the planned slot */
  slot: string;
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
  /** 0 = 칼군무 (members with the same pose share one snippet, +-2.5 deg noise) .. 1 = loose (own snippet each, +-8 deg) */
  spread: number;
  seed: string;
  /** the phrase plan that was cast (counts outside it use hold snippets of the routine's poses) */
  plan: PhrasePlan | null;
  stats: { counts: number; substituted: number; mirrored: number; snippetsUsed: number; phraseCounts: number };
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
  step: RoutineStep;
  /** velocity of the floor point (m/s, along stage x) and of the pelvis height (m/s); drive skirt sway */
  vx: number;
  vy: number;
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

/** How far (mean arm angle, deg) a snippet's hold is from the canonical angles of the pose it is cast as. */
const fitCache = new WeakMap<MotionSnippet, number>();
function holdFit(snippet: MotionSnippet, pose: RoutinePose): number {
  const key = snippet;
  let cached = fitCache.get(key);
  if (cached === undefined) {
    const from = Math.ceil(snippet.kp.length * 0.45);
    const used = snippet.kp.slice(from);
    const mean = snippet.kp[0].map((_, j) => [
      used.reduce((a, f) => a + f[j][0], 0) / used.length,
      used.reduce((a, f) => a + f[j][1], 0) / used.length,
      1,
    ]) as MotionFrame;
    cached = poseDistanceDeg(mean, pose);
    fitCache.set(key, cached);
  }
  return cached;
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

  /** The mirror image of a snippet (toggles: flipping a flipped snippet returns the original). */
  flip(snippet: MotionSnippet): MotionSnippet {
    return this.mirrorOf(snippet);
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
    // the snippets live under `best`; when its mirror image is the closer match they are flipped and show the mirrored pose
    const shown = useMirror ? mirrorRoutinePose(best) : best;
    const near = (this.byPose.get(best) ?? []).flatMap((move) =>
      move.snippets.map((snippet) => ({ snippet: useMirror ? this.mirrorOf(snippet) : snippet, moveId: move.id, shown, mirrored: useMirror })),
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
  /** 0 (default 0.1) = tight unison .. 1 = every member dances their own real snippet with visible spread */
  spread?: number;
  /**
   * Human review (`kc-motion-curation-v1`): rejected snippets are never cast, approved ones are preferred and
   * relabelled ones count as their new pose. Omit when the library was already curated (idempotent either way).
   */
  curation?: MotionCuration;
  /** real mined 4-/8-count phrases to dance instead of hold-by-hold casting (see `planPhrases`) */
  phrases?: PhrasePlan | null;
}

function cellStep(model: PlaybackModel, member: number, k: number): RoutineStep {
  return model.expanded.cells[member][k]?.step ?? "hold";
}

/** How much a human-approved snippet is preferred over an unreviewed one of similar quality. */
const APPROVED_BONUS = 0.45;

export function realizeRoutine(model: PlaybackModel, rawLibrary: MotionLibrary, options: RealizeOptions = {}): Realization {
  const library = options.curation ? applyCuration(rawLibrary, options.curation) : rawLibrary;
  const seed = options.seed ?? "kc";
  const spread = Math.min(1, Math.max(0, options.spread ?? 0.1));
  const shared = spread < 0.9;
  const index = new Index(library);
  if (index.poses.length === 0) throw new RangeError("The motion library has no hold snippets.");
  const members = model.routine.members.length;
  const n = model.totalCounts;
  const times = model.countTimes;
  const periodAt = (k: number) => (k + 1 < n ? times[k + 1] - times[k] : model.period);

  /** key identifies who the casting is for: a member in loose mode, the whole count in shared mode */
  const pick = (pose: RoutinePose, key: string, prev: Choice | null, recent: string[]): Choice => {
    const { list, substituted } = index.candidates(pose);
    let best: Candidate | null = null;
    let bestScore = -Infinity;
    for (const c of list) {
      // quality, and closeness to the canonical pose so the label on the sheet is what the dancers show
      let score = c.snippet.quality + (c.mirrored ? -0.03 : 0) - holdFit(c.snippet, c.shown) / 90;
      if (c.snippet.approved) score += APPROVED_BONUS;
      score += 0.35 * hash(`${seed}|${key}|${c.snippet.id.replace(/~m$/, "")}`);
      if (recent.includes(c.snippet.id.replace(/~m$/, ""))) score -= 0.4;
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

  const neutral = pick("neutral", "neutral", null, []);
  const choices: Choice[][] = Array.from({ length: members }, () => []);
  let substituted = 0;
  let mirrored = 0;
  const used = new Set<string>();
  const recent: string[] = [];
  const memberRecent: string[][] = Array.from({ length: members }, () => []);
  const remember = (list: string[], id: string) => {
    list.push(id.replace(/~m$/, ""));
    if (list.length > 4) list.shift();
  };

  for (let k = 0; k < n; k++) {
    const poses = Array.from({ length: members }, (_, m) => cellPose(model, m, k));
    const prevOf = (m: number): Choice | null => (k > 0 ? choices[m][k - 1] : null);
    if (!shared) {
      // loose: every member casts on their own (the original behaviour)
      for (let m = 0; m < members; m++) {
        const prev = prevOf(m);
        let choice: Choice;
        if (prev && prev.wanted === poses[m]) choice = prev;
        else {
          choice = pick(poses[m], `${m}|${k}`, prev, memberRecent[m]);
          remember(memberRecent[m], choice.snippet.id);
        }
        choices[m].push(choice);
      }
    } else {
      // 칼군무: all members with the same pose share ONE real snippet; the mirror pose uses its exact mirror image
      const groups = new Map<RoutinePose, Choice>();
      const order = [...new Set(poses)].sort((a, b) => ROUTINE_POSES.indexOf(a) - ROUTINE_POSES.indexOf(b));
      for (const pose of order) {
        const holders = poses.map((p, m) => (p === pose ? m : -1)).filter((m) => m >= 0 && prevOf(m)?.wanted === pose);
        let choice: Choice | null = null;
        if (holders.length > 0) {
          // keep the snippet most of the people already holding this pose are using
          const tally = new Map<string, { c: Choice; n: number }>();
          for (const m of holders) {
            const c = prevOf(m)!;
            const e = tally.get(c.snippet.id) ?? { c, n: 0 };
            e.n++;
            tally.set(c.snippet.id, e);
          }
          choice = [...tally.values()].sort((x, y) => y.n - x.n || (x.c.snippet.id < y.c.snippet.id ? -1 : 1))[0].c;
        } else {
          const twin = groups.get(mirrorRoutinePose(pose));
          if (twin && mirrorRoutinePose(pose) !== pose) {
            choice = { snippet: index.flip(twin.snippet), moveId: twin.moveId, wanted: pose, shown: mirrorRoutinePose(twin.shown), mirrored: !twin.mirrored, substituted: twin.substituted };
          } else {
            const someone = poses.findIndex((p) => p === pose);
            choice = pick(pose, `all|${k}`, prevOf(someone), recent);
            remember(recent, choice.snippet.id);
          }
        }
        groups.set(pose, choice);
      }
      for (let m = 0; m < members; m++) choices[m].push(groups.get(poses[m])!);
    }
    for (let m = 0; m < members; m++) {
      const c = choices[m][k];
      if (c.substituted) substituted++;
      if (c.mirrored) mirrored++;
      used.add(c.snippet.id);
    }
  }
  // real phrases replace the hold-by-hold casting wherever the plan covers a count
  const plan = options.phrases ?? null;
  let phraseCounts = 0;
  if (plan) {
    const plib = phraseLibOf(library);
    const roleCache = new Map<string, { mirror: boolean; alternate: boolean }>();
    const roleOf = (bar: number, m: number) => {
      const key = `${bar}|${m}`;
      let r = roleCache.get(key);
      if (!r) {
        const role = routineRoleForMember(model.routine.bars[bar], m, members);
        r = { mirror: role.mirror, alternate: role.alternate };
        roleCache.set(key, r);
      }
      return r;
    };
    for (let m = 0; m < members; m++) {
      for (let k = 0; k < n; k++) {
        const cell = model.expanded.cells[m][k];
        if (!cell) continue;
        const at = slotAt(plan, cell.sourceBarIndex, cell.sourceCountInBar - 1);
        if (!at) continue;
        const base = plib.get(at.slot.pick.snippetId);
        if (!base) continue;
        // 느슨: every member may dance another recorded variant of the same phrase; otherwise one shared real snippet
        const variants = plib.variants(base.move.id).filter((v) => v.beats === base.beats && (plan.allowLevel || !v.level));
        const cand = !shared && variants.length > 1 ? variants[Math.floor(hash(`${seed}|v|${m}|${at.slot.key}`) * variants.length) % variants.length] : base;
        const role = roleOf(cell.sourceBarIndex, m);
        // mirror / alternating roles dance the mirror image of the phrase
        const flipped = at.slot.pick.flipped !== (role.mirror || role.alternate);
        const resolved = plib.resolve(cand, flipped);
        choices[m][k] = {
          snippet: resolved.snippet,
          moveId: cand.move.id,
          wanted: cell.pose,
          shown: resolved.labels[at.beat] ?? cell.pose,
          mirrored: flipped,
          substituted: false,
          phrase: { bar: at.slot.bar, offset: at.slot.offset, beat: at.beat, beats: at.slot.beats, slot: at.slot.key },
        };
        phraseCounts++;
      }
    }
    substituted = 0;
    mirrored = 0;
    used.clear();
    for (let m = 0; m < members; m++) {
      for (let k = 0; k < n; k++) {
        const c = choices[m][k];
        if (c.substituted) substituted++;
        if (c.mirrored) mirrored++;
        used.add(c.snippet.id);
      }
    }
  }
  const starts = choices.map((row) => row.map((_, k) => times[k] - approachOf(periodAt(k))));
  const scales = Array.from({ length: members }, (_, m) => TORSO_M * (0.94 + 0.12 * hash(`${seed}|scale|${m}`)));
  return { model, library, choices, scales, starts, neutral, spread, seed, plan, stats: { counts: members * n, substituted, mirrored, snippetsUsed: used.size, phraseCounts } };
}

// ---------------------------------------------------------------------------------------------
// Sampling
// ---------------------------------------------------------------------------------------------

const hipMidOf = (f: MotionFrame): [number, number] => [(f[11][0] + f[12][0]) / 2, (f[11][1] + f[12][1]) / 2];

const GAIT_STRIDE_M = 0.62;
const DEG = Math.PI / 180;

/** Tiny per-member, per-count arm variation so a squad is tight but not a clone army (rigid rotation of the arm chains). */
export function jitterFrame(frame: MotionFrame, ampDeg: number, seed: string, member: number, k: number): MotionFrame {
  if (ampDeg <= 0) return frame;
  const out = frame.map((p) => [...p]) as MotionFrame;
  let side = 0;
  for (const [s, e, w] of [
    [5, 7, 9],
    [6, 8, 10],
  ] as const) {
    const d1 = (hash(`${seed}|j|${member}|${k}|${side}|u`) * 2 - 1) * ampDeg * DEG;
    const d2 = (hash(`${seed}|j|${member}|${k}|${side}|f`) * 2 - 1) * ampDeg * DEG;
    const rot = (x: number, y: number, a: number): [number, number] => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    const [ex, ey] = rot(frame[e][0] - frame[s][0], frame[e][1] - frame[s][1], d1);
    out[e] = [frame[s][0] + ex, frame[s][1] + ey, frame[e][2]];
    const [wx, wy] = rot(frame[w][0] - frame[e][0], frame[w][1] - frame[e][1], d1 + d2);
    out[w] = [out[e][0] + wx, out[e][1] + wy, frame[w][2]];
    side++;
  }
  return out;
}

/** Mean leg configuration (hips..ankles, hip-mid relative) of a snippet from its arrival frame on: the planted stance. */
const stanceCache = new WeakMap<MotionSnippet, MotionFrame>();
function stanceOf(snippet: MotionSnippet, steps: number): MotionFrame {
  let st = stanceCache.get(snippet);
  if (st) return st;
  const from = Math.min(snippet.kp.length - 1, Math.round(arrivalStep(snippet, steps)));
  const used = snippet.kp.slice(from);
  st = snippet.kp[from].map((_, j) => [
    used.reduce((a, f) => a + f[j][0], 0) / used.length,
    used.reduce((a, f) => a + f[j][1], 0) / used.length,
    used.reduce((a, f) => a + f[j][2], 0) / used.length,
  ]) as MotionFrame;
  stanceCache.set(snippet, st);
  return st;
}

/**
 * Planted legs of one beat of a phrase: the mean leg configuration over the half beat after the beat's arrival.
 * Phrases carry their own lower body (stand / wide / step / kneel), so the legs are held per beat, not per phrase.
 */
const beatStanceCache = new WeakMap<MotionSnippet, Map<number, MotionFrame>>();
function beatStanceOf(snippet: MotionSnippet, beat: number, steps: number): MotionFrame {
  let perBeat = beatStanceCache.get(snippet);
  if (!perBeat) beatStanceCache.set(snippet, (perBeat = new Map()));
  let st = perBeat.get(beat);
  if (st) return st;
  const arrival = Math.min(snippet.kp.length - 1, Math.round(((snippet.snapAt ?? 0.25) + beat) * steps));
  const upto = Math.min(snippet.kp.length - 1, arrival + Math.max(1, Math.round(steps * 0.5)));
  const used = snippet.kp.slice(arrival, upto + 1);
  st = snippet.kp[arrival].map((_, j) => [
    used.reduce((a, f) => a + f[j][0], 0) / used.length,
    used.reduce((a, f) => a + f[j][1], 0) / used.length,
    used.reduce((a, f) => a + f[j][2], 0) / used.length,
  ]) as MotionFrame;
  perBeat.set(beat, st);
  return st;
}

/** How strongly the feet are held at the mean stance (1 = nailed down) for each step; moving steps keep the real feet. */
const PLANT: Record<RoutineStep, number> = {
  hold: 0.9,
  bounce: 0.85,
  "step-left": 0.55,
  "step-right": 0.55,
  "v-step": 0.55,
  march: 0.3,
  jump: 0.3,
};

/** planting of the legs of a real phrase (its own steps are kept, the shuffling between beats is damped) */
const PHRASE_PLANT = 0.8;

const BOUNCE_DIP = 0.17; // torso units (~8 cm)
const JUMP_HEIGHT = 0.5;
const MARCH_LIFT = 0.3;

function legLerp(a: MotionFrame, b: MotionFrame, t: number): MotionFrame {
  const out = a.map((p) => [...p]) as MotionFrame;
  for (let j = 11; j <= 16; j++) out[j] = [p2(a[j][0], b[j][0], t), p2(a[j][1], b[j][1], t), a[j][2]];
  return out;
}
const p2 = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothStep = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

function sampleCore(r: Realization, member: number, t: number): RealizedFrame {
  const { model, choices, starts } = r;
  const row = choices[member];
  const st = starts[member];
  const steps = r.library.stepsPerBeat;
  const times = model.countTimes;
  const amp = r.spread <= 0 ? 0 : 2.5 + 5.5 * r.spread;

  // last count whose snippet has started
  let lo = -1;
  let hi = st.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (st[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  const k = lo;

  const arrivalOf = (c: Choice) => (c.phrase ? (c.phrase.beat + (c.snippet.snapAt ?? 0.25)) * steps : arrivalStep(c.snippet, steps));
  const stepsF = (c: Choice, local: number, period: number) => arrivalOf(c) + (Math.max(0, local) / period) * steps;
  // a phrase keeps one tiny arm variation for its whole length (a per-count jitter would pop at every beat)
  const jitterKey = (c: Choice, kk: number) => (c.phrase ? 100000 + c.phrase.bar * 16 + c.phrase.offset : kk);
  const upper = (c: Choice, f: number, kk: number) => jitterFrame(snippetFrameAt(c.snippet, f), amp, r.seed, member, jitterKey(c, kk));
  const stanceFor = (c: Choice) => (c.phrase ? beatStanceOf(c.snippet, c.phrase.beat, steps) : stanceOf(c.snippet, steps));
  const continues = (a: Choice | undefined, b: Choice | undefined) =>
    !!a && !!b && !!a.phrase && !!b.phrase && a.snippet === b.snippet && b.phrase.beat === a.phrase.beat + 1;

  // inside a run of consecutive beats of one real phrase the real motion plays straight through, time-warped so that
  // every beat's arrival frame lands exactly on its count (no cross-fade between beats of the same phrase)
  let seg = -1;
  {
    let a = -1;
    let b = times.length - 1;
    while (a < b) {
      const mid = (a + b + 1) >> 1;
      if (times[mid] <= t) a = mid;
      else b = mid - 1;
    }
    if (a >= 0 && a + 1 < row.length && continues(row[a], row[a + 1])) seg = a;
  }

  let frame: MotionFrame;
  let shown: Choice;
  let step: RoutineStep = "hold";
  let phase = 0;
  let kEff = k;
  if (seg >= 0) {
    const c = row[seg];
    const nxt = row[seg + 1];
    kEff = seg;
    const period = times[seg + 1] - times[seg];
    phase = (t - times[seg]) / period;
    step = cellStep(model, member, seg);
    frame = upper(c, arrivalOf(c) + phase * steps, seg);
    const stance = legLerp(stanceFor(c), stanceFor(nxt), smoothStep(phase));
    frame = legLerp(frame, stance, step === "hold" ? PHRASE_PLANT : PLANT[step]);
    shown = phase >= 1 - approachOf(period) / period ? nxt : c;
  } else if (k < 0) {
    shown = row[0];
    frame = snippetFrameAt(r.neutral.snippet, steps);
  } else {
    const c = row[k];
    shown = c;
    step = cellStep(model, member, k);
    const period = k + 1 < times.length ? times[k + 1] - times[k] : model.period;
    phase = (t - times[k]) / period;
    const local = t - times[k];
    // the pose of this count, from its arrival on the beat onwards (real micro-motion of the hold)
    const cur = upper(c, stepsF(c, local, period), k);
    let prev: MotionFrame;
    let prevStance: MotionFrame;
    if (k > 0) {
      const pc = row[k - 1];
      const pp = times[k] - times[k - 1];
      prev = upper(pc, stepsF(pc, st[k] - times[k - 1], pp), k - 1); // where the previous pose is when the snap starts
      prevStance = stanceFor(pc);
    } else {
      prev = snippetFrameAt(r.neutral.snippet, steps);
      prevStance = stanceOf(r.neutral.snippet, steps);
    }
    const u = Math.min(1, Math.max(0, (t - st[k]) / (times[k] - st[k])));
    // snap profile over the approach: quick start, soft landing (sine ease-out; a quartic would exceed 25 m/s at the start)
    const w = Math.sin((u * Math.PI) / 2);
    frame = blendFrames(prev, cur, w);
    // planted feet: pull the legs towards the mean stance of the snippets (real stance, without the shuffling)
    const plant = c.phrase && step === "hold" ? PHRASE_PLANT : PLANT[step];
    if (plant > 0) {
      const stance = legLerp(prevStance, stanceFor(c), w);
      frame = legLerp(frame, stance, plant);
    }
  }

  // floor contact: the lowest ankle is on the floor
  const [hx, hy] = hipMidOf(frame);
  let ground = Math.min(frame[15][1], frame[16][1]);
  if (!Number.isFinite(ground)) ground = hy - 1.8;
  const j = frame.map((p) => [p[0] - hx, p[1] - ground]) as [number, number][];

  if (kEff >= 0) {
    if (step === "bounce") {
      // knee bounce: pelvis (and everything above) dips on the beat, feet stay, knees open outwards
      const d = BOUNCE_DIP * (0.5 + 0.5 * Math.cos(2 * Math.PI * phase));
      for (let i = 0; i < 17; i++) if (i !== 15 && i !== 16) j[i][1] -= d;
      for (const [hip, knee, ankle] of [
        [11, 13, 15],
        [12, 14, 16],
      ] as const) {
        const out = j[hip][0] >= 0 ? 1 : -1;
        j[knee] = [(j[hip][0] + j[ankle][0]) / 2 + out * 0.45 * d, (j[hip][1] + j[ankle][1]) / 2];
      }
    } else if (step === "jump") {
      const h = JUMP_HEIGHT * Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, phase))));
      for (let i = 0; i < 17; i++) j[i][1] += h;
    } else if (step === "march") {
      const left = kEff % 2 === 0;
      const lift = MARCH_LIFT * Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, phase))));
      const [knee, ankle] = left ? [13, 15] : [14, 16];
      j[ankle][1] += lift;
      j[knee][1] += lift * 0.6;
    }
  }
  const pos = memberStagePosition(model, member, t);
  const scale = r.scales[member];
  const joints = j.map(([x, y]) => [x * scale, y * scale]) as [number, number][];

  if (pos.moving) {
    // while the formation changes, walk: alternate lifting the feet by distance travelled
    const ph = (pos.travelled / GAIT_STRIDE_M) * Math.PI * 2;
    const liftL = 0.12 * Math.max(0, Math.cos(ph));
    const liftR = 0.12 * Math.max(0, -Math.cos(ph));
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
    step,
    vx: 0,
    vy: 0,
  };
}

/** Pose of one member at time t (see the file comment for how), with pelvis/floor velocities for secondary motion. */
export function sampleMember(r: Realization, member: number, t: number): RealizedFrame {
  const now = sampleCore(r, member, t);
  const dt = 0.05;
  const before = sampleCore(r, member, t - dt);
  const pelvis = (f: RealizedFrame) => (f.joints[11][1] + f.joints[12][1]) / 2;
  now.vx = (now.x - before.x) / dt;
  now.vy = (pelvis(now) - pelvis(before)) / dt;
  return now;
}

export function sampleRealization(r: Realization, t: number): RealizedFrame[] {
  return r.choices.map((_, m) => sampleMember(r, m, t));
}

/** Convenience: the count the routine is on at time t (for HUDs). */
export const realizedCount = (r: Realization, t: number) => countCoord(r.model, t);
