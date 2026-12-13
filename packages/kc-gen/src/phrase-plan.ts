import {
  POSE_ARM_ANGLES,
  ROUTINE_POSES,
  mirrorMotionSnippet,
  mirrorRoutinePose,
  type MotionFrame,
  type MotionLibrary,
  type MotionMove,
  type MotionSnippet,
  type Routine,
  type RoutinePose,
  type RoutineStep,
  type SectionType,
} from "../../shared-domain/src/index.ts";
import { blendFrames, snippetFrameAt } from "./frames.ts";
import { poseDistanceDeg } from "./motionlib-build.ts";

/**
 * Phrase-first casting. The motion library mines whole 8-count (and 4-count) windows of real people; this module
 * decides, per 8-count of the song, which real phrase is danced (`planPhrases`), exposes ranked alternatives for the
 * UI ("다른 후보"), repairs weak beats of a phrase from the neighbouring beat, and writes the phrases' pose labels
 * back into a routine so the 8-count sheet says what the dancers really do. Pure and deterministic per seed.
 *
 * Proposal vs behaviour: everything here is rule-based scoring (quality, agreement of other members, arm changes vs
 * section energy, repeat avoidance); no learned model and no claim that the phrases are "good choreography".
 */

/** lower-body classes the club may not want by default (kneeling / crouching / leg lifts) */
export const LEVEL_LEGS: ReadonlySet<string> = new Set(["kneel", "crouch", "lift-L", "lift-R"]);

/**
 * Geometric guard behind the label: a phrase whose hips sit this low above the ankles (median over its beats, in
 * torso lengths) looks crouched on the stage even when the analyzer's leg class says "stand" (library hold snippets:
 * crouch median 1.15, p95 1.29; stand median 1.57, p05 1.31). Such phrases count as level phrases.
 */
export const LOW_STANCE_HIP_ANKLE = 1.33;

function medianHipAnkle(s: MotionSnippet, beats: number, steps: number): number {
  const v: number[] = [];
  for (let b = 0; b < beats; b++) {
    const f = snippetFrameAt(s, (b + (s.snapAt ?? 0.25)) * steps);
    v.push((f[11][1] + f[12][1]) / 2 - (f[15][1] + f[16][1]) / 2);
  }
  v.sort((a, b) => a - b);
  return v[v.length >> 1];
}

const POSE_SET: ReadonlySet<string> = new Set(ROUTINE_POSES);
const isPose = (v: unknown): v is RoutinePose => typeof v === "string" && POSE_SET.has(v);

export function hash(text: string): number {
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

const smooth = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

// ---------------------------------------------------------------------------------------------
// Library view
// ---------------------------------------------------------------------------------------------

export interface PhraseCand {
  move: MotionMove;
  /** the library's snippet, untouched */
  source: MotionSnippet;
  beats: 4 | 8;
  /** a kneel / crouch / lift beat is part of the phrase */
  level: boolean;
  /** number of arm changes inside the phrase (energy proxy) */
  changes: number;
  /** beats of the pose shown longest (8 = one pose all eight counts); high = a held pose rather than choreography */
  maxSame: number;
  /** weak beats of the source (their pose is replaced by the neighbouring beat) */
  weak: number[];
  /** pose per beat after weak-beat repair */
  labels: RoutinePose[];
}

export interface ResolvedPhrase {
  cand: PhraseCand;
  flipped: boolean;
  /** weak-beat repaired, optionally mirrored; its `id` ends in `~m` when mirrored (same as `mirrorMotionSnippet`) */
  snippet: MotionSnippet;
  /** pose per beat as shown (mirrored when `flipped`) */
  labels: RoutinePose[];
}

const NEIGHBOUR_ORDER = [-1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6, -7, 7];

/** nearest non-weak beat to `b` (the earlier one on a tie), or -1 when every beat is weak */
function neighbourOf(b: number, beats: number, weak: ReadonlySet<number>): number {
  if (!weak.has(b)) return b;
  for (const d of NEIGHBOUR_ORDER) {
    const n = b + d;
    if (n >= 0 && n < beats && !weak.has(n)) return n;
  }
  return -1;
}

/**
 * Weak beats: the analyzer could not read that beat's pose reliably. The frames around it are replaced by a blend
 * between the neighbouring good beats' arrival frames, so the dancers hold the neighbour's pose through the beat
 * instead of showing a grey or twisted one. Unchanged outside the affected segments (arrival frames stay exact).
 */
export function repairWeakBeats(snippet: MotionSnippet, beats: number, steps: number, weakList: readonly number[]): MotionSnippet {
  const weak = new Set(weakList.filter((b) => b >= 0 && b < beats));
  if (weak.size === 0) return snippet;
  const snap = snippet.snapAt ?? 0.25;
  const keys: MotionFrame[] = [];
  for (let b = 0; b < beats; b++) {
    const n = neighbourOf(b, beats, weak);
    if (n < 0) return snippet;
    keys.push(snippetFrameAt(snippet, (n + snap) * steps));
  }
  const kp = snippet.kp.map((frame, i) => {
    const p = i / steps - snap;
    if (p < 0) return weak.has(0) ? keys[0] : frame;
    if (p >= beats - 1) return weak.has(beats - 1) ? keys[beats - 1] : frame;
    const j = Math.floor(p);
    if (!weak.has(j) && !weak.has(j + 1)) return frame;
    return blendFrames(keys[j], keys[j + 1], smooth(p - j));
  });
  return { ...snippet, kp };
}

function baseLabels(s: MotionSnippet, beats: number, steps: number, weak: ReadonlySet<number>): RoutinePose[] {
  const snap = s.snapAt ?? 0.25;
  const raw: (RoutinePose | null)[] = Array.from({ length: beats }, (_, b) => {
    const label = s.labels?.[b];
    if (isPose(label)) return label;
    // unlabelled beat: the pose nearest to the real arrival frame
    const frame = snippetFrameAt(s, (b + snap) * steps);
    let best: RoutinePose = "neutral";
    let bestD = Infinity;
    for (const pose of ROUTINE_POSES) {
      const d = poseDistanceDeg(frame, pose);
      if (d < bestD) {
        bestD = d;
        best = pose;
      }
    }
    return best;
  });
  return raw.map((_, b) => {
    const n = neighbourOf(b, beats, weak);
    return (n < 0 ? raw[b] : raw[n]) ?? "neutral";
  });
}

function longestPose(labels: readonly RoutinePose[]): number {
  const n = new Map<RoutinePose, number>();
  for (const l of labels) n.set(l, (n.get(l) ?? 0) + 1);
  return Math.max(0, ...n.values());
}

function countChanges(labels: readonly RoutinePose[]): number {
  let n = 0;
  for (let i = 1; i < labels.length; i++) if (labels[i] !== labels[i - 1]) n++;
  return n;
}

export class PhraseLib {
  readonly library: MotionLibrary;
  readonly steps: number;
  private byBeats = new Map<4 | 8, PhraseCand[]>();
  private byId = new Map<string, PhraseCand>();
  private byMove = new Map<string, PhraseCand[]>();
  private resolved = new Map<string, ResolvedPhrase>();

  constructor(library: MotionLibrary) {
    this.library = library;
    this.steps = library.stepsPerBeat;
    for (const move of library.moves) {
      if (move.kind !== "phrase" || (move.beats !== 4 && move.beats !== 8)) continue;
      const beats = move.beats as 4 | 8;
      for (const source of move.snippets) {
        const weak = [...new Set(source.weakBeats ?? [])].filter((b) => b >= 0 && b < beats);
        // a phrase whose beats are mostly unreadable is not worth casting
        if (weak.length > beats / 4) continue;
        const weakSet = new Set(weak);
        const labels = baseLabels(source, beats, this.steps, weakSet);
        const level =
          (source.legs !== undefined && source.legs !== null && LEVEL_LEGS.has(source.legs)) ||
          (source.legsByBeat ?? []).some((l) => l !== null && LEVEL_LEGS.has(l)) ||
          medianHipAnkle(source, beats, this.steps) < LOW_STANCE_HIP_ANKLE;
        const cand: PhraseCand = { move, source, beats, level, changes: source.changes ?? countChanges(labels), maxSame: longestPose(labels), weak, labels };
        this.byBeats.set(beats, [...(this.byBeats.get(beats) ?? []), cand]);
        this.byId.set(source.id, cand);
        this.byMove.set(move.id, [...(this.byMove.get(move.id) ?? []), cand]);
      }
    }
  }

  get(snippetId: string): PhraseCand | undefined {
    return this.byId.get(snippetId.replace(/~m$/, ""));
  }

  candidates(beats: 4 | 8, allowLevel: boolean): PhraseCand[] {
    return (this.byBeats.get(beats) ?? []).filter((c) => allowLevel || !c.level);
  }

  /** all snippets of the same move (variants of one phrase, used for the 느슨 setting) */
  variants(moveId: string): PhraseCand[] {
    return this.byMove.get(moveId) ?? [];
  }

  resolve(cand: PhraseCand, flipped: boolean): ResolvedPhrase {
    const key = `${cand.source.id}|${flipped ? 1 : 0}`;
    let r = this.resolved.get(key);
    if (!r) {
      const repaired = repairWeakBeats(cand.source, cand.beats, this.steps, cand.weak);
      r = {
        cand,
        flipped,
        snippet: flipped ? mirrorMotionSnippet(repaired) : repaired,
        labels: flipped ? cand.labels.map(mirrorRoutinePose) : cand.labels,
      };
      this.resolved.set(key, r);
    }
    return r;
  }
}

const libCache = new WeakMap<MotionLibrary, PhraseLib>();
export function phraseLibOf(library: MotionLibrary): PhraseLib {
  let lib = libCache.get(library);
  if (!lib) {
    lib = new PhraseLib(library);
    libCache.set(library, lib);
  }
  return lib;
}

// ---------------------------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------------------------

export interface SlotPick {
  moveId: string;
  /** snippet id as in the library (never ends in `~m`) */
  snippetId: string;
  flipped: boolean;
}

export type BarPick = { span: 8; a: SlotPick } | { span: 4; a: SlotPick; b: SlotPick };

export interface PhraseSlot {
  /** `bar:offset`, stable for one plan */
  key: string;
  bar: number;
  /** 0-based count in the bar where the phrase starts (0, or 4 for the second half) */
  offset: 0 | 4;
  beats: 4 | 8;
  pick: SlotPick;
  /** pose per beat as shown (weak beats repaired, mirrored if flipped) */
  labels: RoutinePose[];
  weak: number[];
  level: boolean;
  clipId: string;
  member: string;
  t0: number;
  t1: number;
  quality: number;
  moveLabel: string;
}

export interface BarPlan {
  bar: number;
  pick: BarPick;
  slots: PhraseSlot[];
  origin: "auto" | "pinned" | "motif";
}

export interface PhraseBarInfo {
  section: SectionType;
  /** 0..1 loudness (or section-derived) of the 8-count */
  energy: number;
  motifId: string | null;
  /** the bar has hand-edited poses: the phrase would overwrite them, so it is left to the routine */
  blocked?: boolean;
}

export interface PhrasePlanStats {
  bars: number;
  phrase8Bars: number;
  phrase4Bars: number;
  holdBars: number;
  distinctMoves: number;
  distinctSnippets: number;
  /** a bar whose first phrase is the same move as the previous bar's last phrase */
  backToBackRepeats: number;
  /** bars repeating the phrase of an earlier chorus on purpose (same motif) */
  motifReuse: number;
  levelSlots: number;
  weakRepaired: number;
}

export interface PhrasePlan {
  bars: (BarPlan | null)[];
  allowLevel: boolean;
  stats: PhrasePlanStats;
}

export interface PlanOptions {
  seed: string;
  /** "레벨 동작 허용": kneel / crouch / lift phrases may be cast (their slots are flagged `level`) */
  allowLevel?: boolean;
  /** bars the user fixed ("고정") or hand-picked; used as they are */
  pinned?: Readonly<Record<number, BarPick>>;
  /** weight of the penalty on held-pose phrases (default `MONOTONY_PENALTY`; 0 = the casting of before this penalty existed) */
  monotonyPenalty?: number;
}

/**
 * Score penalty for a phrase that mostly holds one pose ("T 자세×7 -> 기본 자세"): 0 when the longest-held pose covers
 * at most half of the beats, the full weight when it covers all of them, scaled up with the section's energy (a held
 * pose is fine in a quiet verse, dull in a chorus). Found by measuring the generator on the 24-clip library
 * (docs/rebuild/LOG.md, G1): without it 62-67 % of the 8-counts of a song were >= 6 beats of one pose.
 */
export const MONOTONY_PENALTY = 0.3;
export function monotonyPenalty(maxSame: number, beats: number, energy: number, weight = MONOTONY_PENALTY): number {
  const held = Math.min(1, Math.max(0, (maxSame / beats - 0.5) / 0.5));
  return weight * held * (0.5 + 0.5 * Math.min(1, Math.max(0, energy)));
}

const SECTION_LEVEL: Record<SectionType, number> = { intro: 0.25, verse: 0.4, "pre-chorus": 0.65, chorus: 0.9, outro: 0.3 };

/** Combined energy of an 8-count: measured loudness (when known) blended with what its section label says. */
export function barEnergy(section: SectionType, measured: number | null | undefined): number {
  const s = SECTION_LEVEL[section] ?? 0.5;
  return measured === null || measured === undefined || !Number.isFinite(measured) ? s : Math.min(1, Math.max(0, 0.55 * measured + 0.45 * s));
}

interface PlanContext {
  lib: PhraseLib;
  seed: string;
  allowLevel: boolean;
  monotony: number;
  bars: readonly PhraseBarInfo[];
  /** picks of bars before the one being ranked */
  history: (BarPick | null)[];
}

const slotSnippetIds = (p: BarPick) => (p.span === 8 ? [p.a.snippetId] : [p.a.snippetId, p.b.snippetId]);
const slotMoveIds = (p: BarPick) => (p.span === 8 ? [p.a.moveId] : [p.a.moveId, p.b.moveId]);
export const barPickKey = (p: BarPick) => (p.span === 8 ? `8:${p.a.snippetId}:${p.a.flipped ? 1 : 0}` : `4:${p.a.snippetId}:${p.a.flipped ? 1 : 0}+${p.b.snippetId}:${p.b.flipped ? 1 : 0}`);

/** mirror image of a whole bar */
export function flipBarPick(p: BarPick): BarPick {
  const f = (s: SlotPick): SlotPick => ({ ...s, flipped: !s.flipped });
  return p.span === 8 ? { span: 8, a: f(p.a) } : { span: 4, a: f(p.a), b: f(p.b) };
}

/** a level phrase gets this bonus when "레벨 동작 허용" is on, so allowing them actually changes the dance */
const LEVEL_BONUS = 0.05;

function slotScore(ctx: PlanContext, bar: number, cand: PhraseCand, flipped: boolean, sibling: PhraseCand | null): number {
  const info = ctx.bars[bar];
  const e = info.energy;
  const q = cand.source.quality;
  let s = q + 0.035 * Math.min(4, cand.source.agree ?? 0) - 0.1 * cand.weak.length;
  // arm changes vs. energy: a loud 8-count wants busy arms, a quiet one wants few changes
  const want = cand.beats === 8 ? 1 + 3.5 * e : 0.5 + 1.8 * e;
  s -= 0.07 * Math.abs(cand.changes - want);
  s -= monotonyPenalty(cand.maxSame, cand.beats, e, ctx.monotony);
  if (cand.source.approved) s += 0.45;
  if (flipped) s -= 0.03;
  if (cand.level) s += LEVEL_BONUS; // when levels are allowed they should actually show up
  // repeat avoidance: previous bar, last three bars, anywhere earlier
  const lastMoves = ctx.history.slice(-3).map((p) => (p ? slotMoveIds(p) : []));
  const prev = lastMoves[lastMoves.length - 1] ?? [];
  if (prev.includes(cand.move.id) || (sibling && sibling.move.id === cand.move.id)) s -= 1;
  else if (lastMoves.some((m) => m.includes(cand.move.id))) s -= flipped ? 0.2 : 0.4;
  if (ctx.history.some((p) => p && slotSnippetIds(p).includes(cand.source.id))) s -= 0.25;
  // the same pose sequence reads as a repeat on the 8-count sheet even when it came from another clip
  const seq = (flipped ? cand.labels.map(mirrorRoutinePose) : cand.labels).join(">");
  const seqAt = ctx.history.map((p) => (p ? slotLabelSeqs(ctx.lib, p) : []));
  if (seqAt.slice(-4).some((l) => l.includes(seq))) s -= 0.6;
  else if (seqAt.some((l) => l.includes(seq))) s -= 0.15;
  // variety of source people: do not take the same clip as the previous bar
  const lastP = ctx.history[ctx.history.length - 1];
  if (lastP && slotSnippetIds(lastP).some((id) => ctx.lib.get(id)?.source.clipId === cand.source.clipId)) s -= 0.05;
  // continuity: avoid a violent jump from the last pose of the previous bar
  if (lastP) {
    const last = lastPoseOf(ctx.lib, lastP);
    const first = flipped ? mirrorRoutinePose(cand.labels[0]) : cand.labels[0];
    if (last) s -= 0.04 * Math.min(1, poseGapDeg(first, last) / 90);
  }
  s += 0.4 * hash(`${ctx.seed}|${bar}|${cand.source.id}|${flipped ? 1 : 0}`);
  return s;
}

function slotLabelSeqs(lib: PhraseLib, p: BarPick): string[] {
  return (p.span === 8 ? [p.a] : [p.a, p.b]).map((sp) => {
    const cand = lib.get(sp.snippetId);
    return cand ? lib.resolve(cand, sp.flipped).labels.join(">") : "";
  });
}

function lastPoseOf(lib: PhraseLib, p: BarPick): RoutinePose | null {
  const s = p.span === 8 ? p.a : p.b;
  const cand = lib.get(s.snippetId);
  if (!cand) return null;
  const r = lib.resolve(cand, s.flipped);
  return r.labels[r.labels.length - 1] ?? null;
}

/** Angular distance (deg) between two canonical poses; used for continuity between phrases. */
export function poseGapDeg(a: RoutinePose, b: RoutinePose): number {
  const x = POSE_ARM_ANGLES[a];
  const y = POSE_ARM_ANGLES[b];
  const d = (u: number, v: number) => Math.abs((((u - v + 180) % 360) + 360) % 360 - 180);
  return (d(x.leftUpper, y.leftUpper) + d(x.leftForearm, y.leftForearm) + d(x.rightUpper, y.rightUpper) + d(x.rightForearm, y.rightForearm)) / 4;
}

interface Scored<T> {
  value: T;
  score: number;
}

function rankSlots(ctx: PlanContext, bar: number, beats: 4 | 8, sibling: PhraseCand | null, limit: number): Scored<{ cand: PhraseCand; flipped: boolean }>[] {
  const out: Scored<{ cand: PhraseCand; flipped: boolean }>[] = [];
  for (const cand of ctx.lib.candidates(beats, ctx.allowLevel)) {
    for (const flipped of [false, true]) {
      out.push({ value: { cand, flipped }, score: slotScore(ctx, bar, cand, flipped, sibling) });
    }
  }
  out.sort((a, b) => b.score - a.score || (a.value.cand.source.id < b.value.cand.source.id ? -1 : 1));
  // one entry per snippet (its flipped twin is an alternative of its own, but not in the top of the list twice in a row)
  const seen = new Set<string>();
  const unique: typeof out = [];
  for (const o of out) {
    const id = o.value.cand.source.id;
    if (seen.has(id) && unique.length < limit * 2 && unique.some((u) => u.value.cand.source.id === id && u.value.flipped !== o.value.flipped)) continue;
    seen.add(id);
    unique.push(o);
    if (unique.length >= limit * 3) break;
  }
  return unique;
}

const slotPick = (c: { cand: PhraseCand; flipped: boolean }): SlotPick => ({ moveId: c.cand.move.id, snippetId: c.cand.source.id, flipped: c.flipped });

/** Ranked casting options for one 8-count (best first): whole 8-count phrases, and pairs of 4-count phrases. */
const WHOLE_PHRASE_BONUS = 0.3;

export function rankBar(ctx: PlanContext, bar: number, limit: number): Scored<BarPick>[] {
  // a whole mined 8-count window is preferred over two 4-count windows (it keeps one dancer's whole phrase intact)
  const eight = rankSlots(ctx, bar, 8, null, limit).map((s): Scored<BarPick> => ({ value: { span: 8, a: slotPick(s.value) }, score: s.score + WHOLE_PHRASE_BONUS }));
  const firsts = rankSlots(ctx, bar, 4, null, 4).slice(0, 4);
  const pairs: Scored<BarPick>[] = [];
  for (const f of firsts) {
    const seconds = rankSlots(ctx, bar, 4, f.value.cand, 4).filter((s) => s.value.cand.source.id !== f.value.cand.source.id).slice(0, 3);
    for (const s of seconds) {
      // a pair of 4-counts is a little less natural than one whole 8-count phrase
      pairs.push({ value: { span: 4, a: slotPick(f.value), b: slotPick(s.value) }, score: (f.score + s.score) / 2 - 0.08 });
    }
  }
  const all = [...eight.slice(0, limit * 2), ...pairs].sort((a, b) => b.score - a.score || (barPickKey(a.value) < barPickKey(b.value) ? -1 : 1));
  return all.slice(0, Math.max(limit, 1));
}

function buildSlots(lib: PhraseLib, bar: number, pick: BarPick): PhraseSlot[] | null {
  const parts: [SlotPick, 0 | 4, 4 | 8][] = pick.span === 8 ? [[pick.a, 0, 8]] : [[pick.a, 0, 4], [pick.b, 4, 4]];
  const slots: PhraseSlot[] = [];
  for (const [sp, offset, beats] of parts) {
    const cand = lib.get(sp.snippetId);
    if (!cand || cand.beats !== beats) return null;
    const r = lib.resolve(cand, sp.flipped);
    slots.push({
      key: `${bar}:${offset}`,
      bar,
      offset,
      beats,
      pick: { moveId: cand.move.id, snippetId: cand.source.id, flipped: sp.flipped },
      labels: r.labels,
      weak: cand.weak,
      level: cand.level,
      clipId: cand.source.clipId,
      member: cand.source.member,
      t0: cand.source.t0,
      t1: cand.source.t1,
      quality: cand.source.quality,
      moveLabel: cand.move.label,
    });
  }
  return slots;
}

function planStats(bars: (BarPlan | null)[]): PhrasePlanStats {
  const moves = new Set<string>();
  const snippets = new Set<string>();
  let p8 = 0;
  let p4 = 0;
  let back = 0;
  let motif = 0;
  let level = 0;
  let weak = 0;
  let prevLast: string | null = null;
  for (const b of bars) {
    if (!b) {
      prevLast = null;
      continue;
    }
    if (b.pick.span === 8) p8++;
    else p4++;
    if (b.origin === "motif") motif++;
    const ids = slotMoveIds(b.pick);
    if (prevLast !== null && ids[0] === prevLast) back++;
    prevLast = ids[ids.length - 1];
    for (const s of b.slots) {
      moves.add(s.pick.moveId);
      snippets.add(s.pick.snippetId);
      if (s.level) level++;
      weak += s.weak.length;
    }
  }
  return {
    bars: bars.length,
    phrase8Bars: p8,
    phrase4Bars: p4,
    holdBars: bars.length - p8 - p4,
    distinctMoves: moves.size,
    distinctSnippets: snippets.size,
    backToBackRepeats: back,
    motifReuse: motif,
    levelSlots: level,
    weakRepaired: weak,
  };
}

/**
 * Chooses a real phrase for every 8-count: a whole mined 8-count window if a good one exists, else two 4-count
 * windows; bars with no usable phrase stay with the routine's hold-by-hold casting (`null`).
 * A repeated chorus (same motif) repeats the choice of the earlier chorus on purpose; inside one run every bar is
 * chosen fresh so the same phrase never plays twice in a row.
 */
export function planPhrases(library: MotionLibrary, bars: readonly PhraseBarInfo[], options: PlanOptions): PhrasePlan {
  const lib = phraseLibOf(library);
  const allowLevel = options.allowLevel === true;
  const ctx: PlanContext = { lib, seed: options.seed, allowLevel, monotony: options.monotonyPenalty ?? MONOTONY_PENALTY, bars, history: [] };
  const out: (BarPlan | null)[] = [];
  let prevRun = new Map<string, BarPick[]>();
  let curRun = new Map<string, BarPick[]>();
  let runSection: SectionType | null = null;

  for (let i = 0; i < bars.length; i++) {
    const info = bars[i];
    if (info.section !== runSection) {
      for (const [k, v] of curRun) prevRun.set(k, v);
      curRun = new Map();
      runSection = info.section;
    }
    let pick: BarPick | null = null;
    let origin: BarPlan["origin"] = "auto";
    const pinned = options.pinned?.[i];
    if (info.blocked) pick = null;
    else if (pinned && buildSlots(lib, i, pinned) && slotSnippetIds(pinned).every((id) => allowLevel || !lib.get(id)?.level)) {
      pick = pinned;
      origin = "pinned";
    } else {
      const occurrence = info.motifId ? (curRun.get(info.motifId)?.length ?? 0) : 0;
      const reuse = info.motifId ? prevRun.get(info.motifId)?.[occurrence] : undefined;
      const prevMoves = ctx.history[ctx.history.length - 1] ? slotMoveIds(ctx.history[ctx.history.length - 1]!) : [];
      if (reuse && !slotMoveIds(reuse).some((m) => prevMoves.includes(m)) && buildSlots(lib, i, reuse) && slotSnippetIds(reuse).every((id) => allowLevel || !lib.get(id)?.level)) {
        pick = reuse;
        origin = "motif";
      } else {
        pick = rankBar(ctx, i, 1)[0]?.value ?? null;
      }
    }
    const slots = pick ? buildSlots(lib, i, pick) : null;
    if (pick && slots) {
      out.push({ bar: i, pick, slots, origin });
      if (info.motifId) curRun.set(info.motifId, [...(curRun.get(info.motifId) ?? []), pick]);
    } else {
      out.push(null);
    }
    ctx.history.push(pick && slots ? pick : null);
  }
  return { bars: out, allowLevel, stats: planStats(out) };
}

/**
 * Ranked alternatives for one 8-count ("다른 후보"), best first, excluding what is already cast there.
 * `plan` supplies the earlier bars so repeat avoidance matches the plan.
 */
export function alternativesForBar(
  library: MotionLibrary,
  bars: readonly PhraseBarInfo[],
  plan: PhrasePlan,
  bar: number,
  options: PlanOptions,
  limit = 12,
): BarPick[] {
  const lib = phraseLibOf(library);
  const ctx: PlanContext = { lib, seed: options.seed, allowLevel: options.allowLevel === true, monotony: options.monotonyPenalty ?? MONOTONY_PENALTY, bars, history: plan.bars.slice(0, bar).map((b) => b?.pick ?? null) };
  const current = plan.bars[bar]?.pick;
  const seen = new Set<string>(current ? [barPickKey(current)] : []);
  const result: BarPick[] = [];
  for (const r of rankBar(ctx, bar, limit + 2)) {
    const key = barPickKey(r.value);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(r.value);
    if (result.length >= limit) break;
  }
  return result;
}

/**
 * The routine as the phrases dance it: covered counts take the phrase's pose labels (and `hold` footwork, because
 * the real phrase carries its own legs unless the count's step was set by hand). The input routine is not changed.
 */
export function applyPhraseLabels(routine: Routine, plan: PhrasePlan, keepLower: (bar: number, count: number) => boolean = () => false): Routine {
  const bars = routine.bars.map((bar, b) => {
    const bp = plan.bars[b];
    if (!bp) return bar;
    const upper = [...bar.upper];
    const lower: RoutineStep[] = [...bar.lower];
    for (const slot of bp.slots) {
      for (let beat = 0; beat < slot.beats; beat++) {
        const c = slot.offset + beat;
        upper[c] = slot.labels[beat];
        if (!keepLower(b, c + 1)) lower[c] = "hold";
      }
    }
    return { ...bar, upper, lower };
  });
  return { ...routine, bars };
}

/** where in the plan a count sits */
export function slotAt(plan: PhrasePlan, bar: number, countInBar0: number): { slot: PhraseSlot; beat: number } | null {
  const bp = plan.bars[bar];
  if (!bp) return null;
  for (const slot of bp.slots) {
    if (countInBar0 >= slot.offset && countInBar0 < slot.offset + slot.beats) return { slot, beat: countInBar0 - slot.offset };
  }
  return null;
}

