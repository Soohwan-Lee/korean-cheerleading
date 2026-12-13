import type {
  AnalysisV3,
  AbstainReason,
  Grade,
  JudgementWindow,
  LimbKey,
  MemberJudgement,
  TeamJudgement,
} from '../../../shared-domain/src/index.ts';
import { CountMap, alignByCounts, type ReferenceAlignment } from './align.ts';
import {
  CONF,
  LIMB_ORDER,
  SWAP,
  adiff,
  angleAt,
  buildSeries,
  circMean,
  elevation,
  flipAngles,
  nearestFrame,
  weightAt,
  wristHolding,
  type MemberSeries,
  type Series,
  type Stop,
} from './series.ts';

/**
 * Reference mode: every clip member is graded against a reference choreography (another analysed clip, or a
 * generated routine exported from /create) instead of against the other members of the same clip.
 *
 * What is compared, per half-beat window of the clip (the same windows the group mode judges):
 *  - arms and legs: image-plane segment angles of the clip member vs the reference at the mapped time, arms only
 *    while the wrist holds still (same rule as the analyzer), +-1 frame tolerance, confidence weighted;
 *    errors are graded with the clip's own thresholds, the worst arm / leg is reported signed
 *    (negative = lower than the reference, positive = higher);
 *  - timing: the clip's stop points (snap landings) vs the reference's nearest stop of the same limb, in seconds
 *    (negative = early, positive = late); a constant clip-level offset (latency) is removed when it is stable.
 * The reference target is a consensus when the reference is unison in that moment, otherwise the reference member
 * standing in the same place of the line (role-aware: mirror, canon, alternating routines keep their meaning).
 *
 * Pure and deterministic; no I/O. Proposal vs behaviour: thresholds are the analyzer's, nothing here is tuned on
 * outcomes, and a reference that is not the same choreography simply scores badly (see `alignment.confident`).
 */

const POINTS: Record<Grade, number> = { PERFECT: 100, GREAT: 80, GOOD: 50, MISS: 0 };
const TOTAL_CUTS = [90, 65, 25] as const;
const MIN_VALID = 2;
const TAU_RELATED = 50;
const MIRROR_RATIO = 0.6;
const MIRROR_GAIN = 20;

export type RefMode = 'consensus' | 'slot';

export interface LimbErr {
  err: number;
  /** signed elevation difference of the limb, degrees: negative = lower than the reference */
  signed: number;
}

export interface RefWindowResult {
  /** index into `clip.judgements.windows` */
  index: number;
  /** why the group-mode window was kept untouched: route-only transition, or the reference has no beat there */
  skipped: 'transition' | 'no-reference' | null;
  /** reference time that the window start maps to */
  refT: number | null;
  mode: RefMode | null;
  /** per member: the new judgement (abstentions included) */
  members: Record<string, MemberJudgement>;
  /** per member per limb error vs the reference (own limb names) */
  limbs: Record<string, Partial<Record<LimbKey, LimbErr>>>;
  team: TeamJudgement;
  /** at least half of the graded members have a limb graded MISS */
  differs: boolean;
  /** reference members whose consensus was the target ('consensus' windows; empty otherwise) */
  refMembers: string[];
  /** 'slot' windows: the reference member each clip member was compared with */
  partners: Record<string, string>;
}

export interface ReferenceComparison {
  alignment: ReferenceAlignment;
  windows: RefWindowResult[];
  /** constant offset removed from the timing errors (s), null when none was removed */
  latencySec: number | null;
  stats: ReferenceStats;
  /** the analysis with `judgements.windows` / `summary` replaced by the reference-mode result */
  analysis: AnalysisV3;
  bars: BarDiff[];
}

export interface ReferenceStats {
  windows: number;
  compared: number;
  skippedTransition: number;
  skippedNoReference: number;
  memberWindows: number;
  differs: number;
  armPoints: number | null;
  legPoints: number | null;
  timingPoints: number | null;
  total: number | null;
  timingStops: number;
  consensusShare: number;
}

export interface BarDiff {
  bar: number;
  t0: number;
  t1: number;
  /** mean team total of the compared windows, null when none */
  mean: number | null;
  windows: number;
  differs: number;
  /** whole-count shift that matches better than the aligned one (positive = clip earlier), null when none */
  countShift: number | null;
  /** typical timing error in seconds (negative = early), null when not enough stops */
  timingSec: number | null;
  /** per limb: median signed elevation error over members and windows, with the share of windows that are MISS */
  limbs: Partial<Record<LimbKey, { signed: number; err: number; missShare: number }>>;
  /** Korean one-liners such as "왼팔 높이 -25°", "2박 늦음" */
  issues: string[];
}

export interface CompareOptions {
  /** extra whole counts added to the automatic alignment (+ = the reference is later) */
  manual?: number;
  /** use this alignment instead of estimating one */
  alignment?: ReferenceAlignment;
  /** members of the clip that are never graded (confirmed role-exempt by default) */
  exempt?: readonly string[];
  /** only these clip members are compared (validation experiments); the others stay abstained */
  only?: readonly string[];
  /** compare against the left-right mirror of the reference (a reference filmed from behind) */
  mirror?: boolean;
  /** ignore automatic shifts smaller than this many counts (use with reference = the clip itself to find repeats) */
  minAbsDelta?: number;
  /** 'slot' = never use the reference consensus, compare with one reference member (diagnostics, same-performance references) */
  target?: 'auto' | 'slot';
  /** slot partner: 'rank' = the reference member at the same place of the line (default), 'id' = the same member id when present */
  partner?: 'rank' | 'id';
  /**
   * subtract the reference members' own spread (median stray from their consensus) from consensus errors:
   * 'legs' (default: leg stance and perspective differ between dancers far more than the choreographed arms),
   * 'all' or 'none'
   */
  allowance?: 'none' | 'legs' | 'all';
}

// -------------------------------------------------------------------------------------------- grading helpers
function gradeOf(err: number, th: readonly number[]): Grade {
  const v = Math.abs(err);
  return v <= th[0] ? 'PERFECT' : v <= th[1] ? 'GREAT' : v <= th[2] ? 'GOOD' : 'MISS';
}
const gradeOfTotal = (v: number): Grade => (v >= TOTAL_CUTS[0] ? 'PERFECT' : v >= TOTAL_CUTS[1] ? 'GREAT' : v >= TOTAL_CUTS[2] ? 'GOOD' : 'MISS');
const mean = (v: (number | null)[]): number | null => {
  const f = v.filter((x): x is number => x !== null && Number.isFinite(x));
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
};
const round = (v: number | null, nd = 2): number | null => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** nd) / 10 ** nd);
const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  const n = s.length;
  return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : Number.NaN;
};
const emptyMember = (abstain: AbstainReason | null): MemberJudgement => ({
  arm: null, leg: null, timing: null, total: null, grade: null, limbs: {}, armErrDeg: null, legErrDeg: null, timingErrSec: null, abstain,
});

// -------------------------------------------------------------------------------------------- reference target
interface RefTarget {
  mode: RefMode;
  /** consensus: one vector for everybody */
  vec?: Float64Array;
  /** consensus: the reference members that make up the consensus */
  main?: string[];
  /** slot: vector of every reference member by id */
  byMember?: Map<string, Float64Array>;
  /** slot: reference member ids ordered like the line (slotOrder) that have a pose now */
  ordered?: string[];
  /** slot: match a clip member to the reference member with the same id when there is one */
  byId?: boolean;
  /** consensus: per column, how far the reference members themselves stray from their consensus (median, degrees) */
  spread?: Float64Array;
}

function pairDistance(a: Float64Array, b: Float64Array): number {
  let s = 0;
  let n = 0;
  for (let c = 0; c < 4; c++) {
    if (Number.isFinite(a[c]) && Number.isFinite(b[c])) {
      s += adiff(a[c], b[c]);
      n++;
    }
  }
  return n >= 2 ? s / n : Number.NaN;
}

/** The analyzer's "same move?" clustering (arms only): plain or left-right mirrored similarity below TAU. */
function mainCluster(vecs: Map<string, Float64Array>): { members: string[]; flipped: Set<string> } {
  const ids = [...vecs.keys()];
  const n = ids.length;
  const tmp = new Float64Array(8);
  const rel: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));
  const flip: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = pairDistance(vecs.get(ids[i])!, vecs.get(ids[j])!);
      const m = pairDistance(vecs.get(ids[i])!, flipAngles(vecs.get(ids[j])!, tmp));
      const useFlip = Number.isFinite(m) && (!Number.isFinite(d) || (m < MIRROR_RATIO * d && d - m > MIRROR_GAIN));
      const best = useFlip ? m : d;
      if (Number.isFinite(best) && best < TAU_RELATED) {
        rel[i][j] = true;
        flip[i][j] = useFlip;
      }
    }
  }
  let bestI = 0;
  let bestCount = -1;
  for (let i = 0; i < n; i++) {
    const c = rel[i].filter(Boolean).length;
    if (c > bestCount) {
      bestCount = c;
      bestI = i;
    }
  }
  const members = [ids[bestI]];
  const flipped = new Set<string>();
  for (let j = 0; j < n; j++) {
    if (j !== bestI && rel[bestI][j]) {
      members.push(ids[j]);
      if (flip[bestI][j]) flipped.add(ids[j]);
    }
  }
  return { members, flipped };
}

class ReferenceTargets {
  private cache = new Map<number, RefTarget | null>();
  private readonly rs: Series;
  private readonly mirror: boolean;
  private readonly force: 'auto' | 'slot';
  private readonly byId: boolean;
  constructor(rs: Series, mirror: boolean, force: 'auto' | 'slot' = 'auto', byId = false) {
    this.rs = rs;
    this.mirror = mirror;
    this.force = force;
    this.byId = byId;
  }

  at(tr: number): RefTarget | null {
    const key = Math.round(tr * 1000);
    if (this.cache.has(key)) return this.cache.get(key)!;
    const r = this.build(tr);
    this.cache.set(key, r);
    return r;
  }

  private build(tr: number): RefTarget | null {
    const vecs = new Map<string, Float64Array>();
    for (const id of this.rs.order) {
      const m = this.rs.members.get(id)!;
      const v = angleAt(this.rs, m, tr, new Float64Array(8));
      let limbs = 0;
      for (let li = 0; li < 4; li++) if (Number.isFinite(v[li * 2]) && Number.isFinite(v[li * 2 + 1])) limbs++;
      if (limbs >= 2) vecs.set(id, this.mirror ? flipAngles(v, new Float64Array(8)) : v);
    }
    if (!vecs.size) return null;
    if (vecs.size === 1 && this.force === 'auto') return { mode: 'consensus', vec: [...vecs.values()][0], main: [...vecs.keys()] };
    const main = mainCluster(vecs);
    // unison in this moment: most reference members do the same plain move -> one consensus target
    if (this.force === 'auto' && main.members.length >= Math.max(2, Math.ceil(vecs.size * 0.6)) && main.flipped.size === 0) {
      const vec = new Float64Array(8);
      for (let c = 0; c < 8; c++) vec[c] = circMean(main.members.map((id) => vecs.get(id)![c]));
      const spread = new Float64Array(8);
      for (let c = 0; c < 8; c++) {
        const dev = main.members.map((id) => vecs.get(id)![c]).filter(Number.isFinite).map((v) => adiff(v, vec[c]));
        spread[c] = dev.length >= 2 ? median(dev) : 0;
      }
      return { mode: 'consensus', vec, spread, main: main.members };
    }
    return { mode: 'slot', byMember: vecs, ordered: this.rs.order.filter((id) => vecs.has(id)), byId: this.byId };
  }
}

/** the reference member that stands where clip member `rank` of `count` stands (0..1 along the line) */
function slotPartner(target: RefTarget, rank: number, id?: string): string {
  if (target.byId && id !== undefined && target.byMember!.has(id)) return id;
  const ordered = target.ordered!;
  return ordered[Math.min(ordered.length - 1, Math.max(0, Math.round(rank * (ordered.length - 1))))];
}

// -------------------------------------------------------------------------------------------- per window
const OWN_NAMES: Record<number, LimbKey> = { 0: 'lArm', 1: 'rArm', 2: 'lLeg', 3: 'rLeg' };

interface MemberArgs {
  clipSeries: Series;
  m: MemberSeries;
  rank: number;
  target: RefTarget;
  ts: number[];
  th: { arm: readonly number[]; leg: readonly number[]; timing: readonly number[] };
  mapT: (t: number) => number | null;
  targets: ReferenceTargets;
  mirror: boolean;
  allowance: 'none' | 'legs' | 'all';
}

function targetVector(target: RefTarget, rank: number, id: string): Float64Array {
  return target.mode === 'consensus' ? target.vec! : target.byMember!.get(slotPartner(target, rank, id))!;
}

/** limb errors of one member over the samples of a window (best of -1/0/+1 frame, like the analyzer) */
function limbErrors(a: MemberArgs): Partial<Record<number, LimbErr>> | null {
  const { clipSeries: cs, m, ts, targets } = a;
  const out: Partial<Record<number, LimbErr>> = {};
  const dt = cs.dt;
  const ang = new Float64Array(8);
  const w = new Float64Array(8);
  let any = false;
  for (let li = 0; li < 4; li++) {
    let best: LimbErr | null = null;
    for (const s of [-1, 0, 1]) {
      let esum = 0;
      let wsum = 0;
      let sn = 0;
      let ssum = 0;
      let valid = 0;
      for (const t of ts) {
        const tr = a.mapT(t);
        if (tr === null) continue;
        const target = targets.at(tr);
        if (!target) continue;
        const ref = targetVector(target, a.rank, a.m.id);
        if (!ref) continue;
        angleAt(cs, m, t + s * dt, ang);
        weightAt(cs, m, t + s * dt, w);
        // arms only while the wrist holds still
        if (li < 2 && !wristHolding(cs, m, t + s * dt, li as 0 | 1)) continue;
        for (let si = 0; si < 2; si++) {
          const c = li * 2 + si;
          if (!Number.isFinite(ang[c]) || !Number.isFinite(ref[c]) || !(w[c] > 0)) continue;
          // the reference group is not perfectly unison itself: a dancer is only "off" by what exceeds the
          // reference members' own typical stray from their consensus
          const allow = (a.allowance === 'all' || (a.allowance === 'legs' && li >= 2)) && target.spread ? target.spread[c] : 0;
          esum += Math.max(0, adiff(ang[c], ref[c]) - allow) * w[c];
          wsum += w[c];
          valid++;
          const sd = elevation(ang[c]) - elevation(ref[c]);
          ssum += Math.sign(sd) * Math.max(0, Math.abs(sd) - allow);
          sn++;
        }
      }
      if (valid < MIN_VALID) continue;
      const e = esum / wsum;
      if (!best || e < best.err) best = { err: e, signed: ssum / sn };
    }
    if (best) {
      out[li] = best;
      any = true;
    }
  }
  return any ? out : null;
}

// -------------------------------------------------------------------------------------------- main
export function compareToReference(clip: AnalysisV3, ref: AnalysisV3, options: CompareOptions = {}): ReferenceComparison {
  const alignment = options.alignment ?? alignByCounts(clip, ref, options.manual ?? 0, options.minAbsDelta ?? 0);
  const cs = buildSeries(clip);
  const rs = buildSeries(ref);
  const map = new CountMap(clip, ref, alignment.delta);
  const mirror = options.mirror ?? false;
  const targets = new ReferenceTargets(rs, mirror, options.target ?? 'auto', options.partner === 'id');
  const th = {
    arm: clip.judgements.thresholds.arm,
    leg: clip.judgements.thresholds.leg,
    timing: clip.judgements.thresholds.timing,
  };
  const confirmed = new Set((clip.events.roleExempt ?? []).filter((r) => r.status === 'confirmed').map((r) => r.member));
  const exempt = new Set([...(options.exempt ?? []), ...confirmed]);
  const only = options.only ? new Set(options.only) : null;
  const orderIndex = new Map(cs.order.map((id, i) => [id, i]));
  const rankOf = (id: string) => ((orderIndex.get(id) ?? 0) / Math.max(1, cs.order.length - 1));
  const windows = clip.judgements.windows;
  const out: RefWindowResult[] = [];
  let consensus = 0;
  let slot = 0;

  // ---- timing: clip stops vs the reference's stops of the same limb at the mapped time
  const refStopsByLimb = new Map<string, Stop[]>();
  for (const s of rs.stops) {
    const k = `${s.member}|${s.limb}`;
    if (!refStopsByLimb.has(k)) refStopsByLimb.set(k, []);
    refStopsByLimb.get(k)!.push(s);
  }
  const allRefStops = rs.stops;
  const stopErrors: { t: number; member: string; err: number }[] = [];
  for (const st of cs.stops) {
    if (only && !only.has(st.member)) continue;
    if (exempt.has(st.member)) continue;
    const tr = map.map(st.t);
    const P = map.refPeriod(st.t);
    const kc = map.clipIndex(st.t);
    if (tr === null || P === null || kc < 0 || kc + 1 >= map.clipT.length) continue;
    const target = targets.at(tr);
    let candidates: Stop[];
    if (!target) continue;
    if (target.mode === 'slot') {
      const id = slotPartner(target, rankOf(st.member), st.member);
      const limb = mirror ? (LIMB_ORDER[SWAP[LIMB_ORDER.indexOf(st.limb) * 2] / 2] as Stop['limb']) : st.limb;
      candidates = refStopsByLimb.get(`${id}|${limb}`) ?? [];
    } else {
      const limb = mirror ? (LIMB_ORDER[SWAP[LIMB_ORDER.indexOf(st.limb) * 2] / 2] as Stop['limb']) : st.limb;
      candidates = allRefStops.filter((s) => s.limb === limb);
    }
    // nearest reference stop within 45 % of a count, then the median of the reference members that stopped with it
    let near: Stop | null = null;
    for (const s of candidates) {
      if (Math.abs(s.t - tr) > 0.45 * P) continue;
      if (!near || Math.abs(s.t - tr) < Math.abs(near.t - tr)) near = s;
    }
    if (!near) continue;
    const group = candidates.filter((s) => Math.abs(s.t - near!.t) <= 0.15 * P).map((s) => s.t);
    const tRef = median(group);
    const tInClip = map.invert(tRef);
    if (tInClip === null) continue;
    stopErrors.push({ t: st.t, member: st.member, err: st.t - tInClip });
  }
  let latency: number | null = null;
  if (stopErrors.length >= 30) {
    const med = median(stopErrors.map((e) => e.err));
    if (Math.abs(med) <= 0.12) latency = med;
  }
  const windowStarts = windows.map((w) => w.t0);
  const nearestWindow = (t: number) => {
    let lo = 0;
    let hi = windowStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (windowStarts[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    // nearest start of the two neighbours
    const next = lo + 1 < windowStarts.length && Math.abs(windowStarts[lo + 1] - t) < Math.abs(windowStarts[lo] - t) ? lo + 1 : lo;
    return next;
  };
  const timingByWindow = new Map<number, Map<string, number[]>>();
  for (const e of stopErrors) {
    const wi = nearestWindow(e.t);
    if (!timingByWindow.has(wi)) timingByWindow.set(wi, new Map());
    const mm = timingByWindow.get(wi)!;
    if (!mm.has(e.member)) mm.set(e.member, []);
    mm.get(e.member)!.push(e.err - (latency ?? 0));
  }

  // ---- windows
  windows.forEach((w, index) => {
    const original = w;
    const keep = (skipped: 'transition' | 'no-reference'): RefWindowResult => ({
      index,
      skipped,
      refT: null,
      mode: null,
      members: skipped === 'transition' ? original.members : Object.fromEntries(Object.keys(original.members).map((id) => [id, emptyMember('low-conf')])),
      limbs: {},
      team: skipped === 'transition' ? original.team : { arm: null, leg: null, timing: null, formation: null, total: null, grade: null },
      differs: false,
      refMembers: [],
      partners: {},
    });
    if (original.pattern === 'transition' || original.tags.includes('route-only')) {
      out.push(keep('transition'));
      return;
    }
    const tmid = (w.t0 + w.t1) / 2;
    const tr = map.map(w.t0 + 1e-6);
    if (tr === null || tr < rs.T[0] - 0.3 || tr > rs.T[rs.T.length - 1] + 0.3 || map.map(tmid) === null) {
      out.push(keep('no-reference'));
      return;
    }
    const ts: number[] = [];
    for (let i = nearestFrame(cs, w.t0); i < cs.T.length && cs.T[i] < w.t1 - 1e-9; i++) if (cs.T[i] >= w.t0 - 1e-9) ts.push(cs.T[i]);
    if (!ts.length) ts.push(tmid);
    const target = targets.at(map.map(tmid)!);
    const members: Record<string, MemberJudgement> = {};
    const limbsOut: Record<string, Partial<Record<LimbKey, LimbErr>>> = {};
    const partners: Record<string, string> = {};
    for (const id of cs.order) {
      const m = cs.members.get(id)!;
      const orig = original.members[id];
      if (exempt.has(id) || orig?.abstain === 'role-exempt' && confirmed.has(id)) {
        members[id] = emptyMember('role-exempt');
        continue;
      }
      if (only && !only.has(id)) {
        members[id] = emptyMember('role-exempt');
        continue;
      }
      // present: >= 6 keypoints in at least half of the window's frames
      let seen = 0;
      let occl = 0;
      let idc = 0;
      for (const t of ts) {
        const i = nearestFrame(cs, t);
        if (m.good[i] >= 6) seen++;
        if (m.occluded[i]) occl++;
        idc += m.idc[i];
      }
      if (seen / ts.length < 0.5) continue; // not on stage in this window: absent, like the analyzer
      const idConfidence = idc / ts.length;
      if (occl / ts.length > 0.5) {
        members[id] = { ...emptyMember('occluded'), ...(orig?.idConfidence !== undefined ? { idConfidence: orig.idConfidence } : {}) };
        continue;
      }
      if (!target) {
        members[id] = emptyMember('low-conf');
        continue;
      }
      const errs = limbErrors({ clipSeries: cs, m, rank: rankOf(id), target, ts, th, mapT: (t) => map.map(t), targets, mirror, allowance: options.allowance ?? 'legs' });
      if (!errs) {
        members[id] = emptyMember('low-conf');
        continue;
      }
      const armPts: number[] = [];
      const legPts: number[] = [];
      const armErrs: LimbErr[] = [];
      const legErrs: LimbErr[] = [];
      const limbs: Partial<Record<LimbKey, Grade | null>> = {};
      const limbErr: Partial<Record<LimbKey, LimbErr>> = {};
      for (let li = 0; li < 4; li++) {
        const e = errs[li];
        const name = OWN_NAMES[li];
        if (!e) {
          limbs[name] = null;
          continue;
        }
        const g = gradeOf(e.err, li < 2 ? th.arm : th.leg);
        limbs[name] = g;
        limbErr[name] = e;
        (li < 2 ? armPts : legPts).push(POINTS[g]);
        (li < 2 ? armErrs : legErrs).push(e);
      }
      const worst = (list: LimbErr[]): number | null => {
        if (!list.length) return null;
        const k = list.reduce((a, b) => (b.err > a.err ? b : a));
        return (k.signed >= 0 ? 1 : -1) * k.err;
      };
      const arm = mean(armPts);
      const leg = mean(legPts);
      let timing: number | null = null;
      let timingErrSec: number | null = null;
      const stopsHere = timingByWindow.get(index)?.get(id);
      if (stopsHere?.length && !(idConfidence < 0.5)) {
        timing = mean(stopsHere.map((e) => POINTS[gradeOf(e, th.timing)]));
        timingErrSec = median(stopsHere);
      }
      if (arm === null && leg === null) {
        members[id] = emptyMember('low-conf');
        continue;
      }
      const total = arm === null ? null : mean([arm, leg, timing]);
      members[id] = {
        arm: round(arm),
        leg: round(leg),
        timing: round(timing),
        total: round(total),
        grade: total === null ? null : gradeOfTotal(total),
        limbs,
        armErrDeg: round(worst(armErrs), 1),
        legErrDeg: round(worst(legErrs), 1),
        timingErrSec: round(timingErrSec, 3),
        abstain: null,
        ...(orig?.idConfidence !== undefined ? { idConfidence: orig.idConfidence } : {}),
      };
      limbsOut[id] = limbErr;
      if (target.mode === 'slot') partners[id] = slotPartner(target, rankOf(id), id);
    }
    const live = Object.values(members).filter((m) => !m.abstain);
    const arm = mean(live.map((m) => m.arm));
    const leg = mean(live.map((m) => m.leg));
    const timing = mean(live.map((m) => m.timing));
    const formation = original.team.formation;
    const total = arm === null ? null : mean([arm, leg, timing, formation]);
    const graded = live.filter((m) => m.total !== null);
    const missing = graded.filter((m) => Object.values(m.limbs).some((g) => g === 'MISS')).length;
    if (target?.mode === 'consensus') consensus++;
    else if (target) slot++;
    out.push({
      index,
      skipped: null,
      refT: map.map(tmid),
      mode: target?.mode ?? null,
      members,
      limbs: limbsOut,
      team: { arm: round(arm), leg: round(leg), timing: round(timing), formation: formation, total: round(total), grade: total === null ? null : gradeOfTotal(total) },
      differs: graded.length > 0 && missing * 2 >= graded.length,
      refMembers: target?.mode === 'consensus' ? (target.main ?? []) : [],
      partners,
    });
  });

  const analysis = applyResults(clip, out);
  const bars = barDiffs(clip, out, map, targets, cs, rankOf, only, exempt);
  const compared = out.filter((r) => r.skipped === null);
  const memberWindows = compared.reduce((n, r) => n + Object.values(r.members).filter((m) => !m.abstain && m.total !== null).length, 0);
  const stats: ReferenceStats = {
    windows: windows.length,
    compared: compared.length,
    skippedTransition: out.filter((r) => r.skipped === 'transition').length,
    skippedNoReference: out.filter((r) => r.skipped === 'no-reference').length,
    memberWindows,
    differs: compared.filter((r) => r.differs).length,
    armPoints: round(analysis.summary.arm),
    legPoints: round(analysis.summary.leg),
    timingPoints: round(analysis.summary.timing),
    total: round(analysis.summary.total),
    timingStops: stopErrors.length,
    consensusShare: consensus + slot ? consensus / (consensus + slot) : 0,
  };
  return { alignment, windows: out, latencySec: latency, stats, analysis, bars };
}

// -------------------------------------------------------------------------------------------- result -> analysis
function applyResults(clip: AnalysisV3, results: RefWindowResult[]): AnalysisV3 {
  const windows: JudgementWindow[] = clip.judgements.windows.map((w, i) => {
    const r = results[i];
    if (r.skipped === 'transition') return w;
    const tags = ['reference', ...(w.tags.includes('id-uncertain') ? ['id-uncertain'] : [])];
    if (r.skipped === 'no-reference') return { ...w, team: r.team, members: r.members, pattern: null, tags: [...tags, 'no-reference'] };
    const armTag = r.team.arm === null ? ['arm-ungraded'] : [];
    return { ...w, team: r.team, members: r.members, pattern: w.pattern === 'canon' || w.pattern === 'wave' ? w.pattern : null, tags: [...tags, `ref-${r.mode ?? 'none'}`, ...armTag] };
  });
  return { ...clip, judgements: { ...clip.judgements, windows }, summary: summarize(clip, windows) };
}

function summarize(clip: AnalysisV3, windows: JudgementWindow[]): AnalysisV3['summary'] {
  const totalW = windows.length;
  const judged = windows.filter((w) => w.team.total !== null);
  const judgedW = judged.length;
  const armW = windows.filter((w) => w.team.arm !== null).length;
  const gc: Record<Grade, number> = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
  for (const w of judged) if (w.team.grade) gc[w.team.grade]++;
  const bars = new Map<number, number[]>();
  for (const w of judged) bars.set(w.bar, [...(bars.get(w.bar) ?? []), w.team.total as number]);
  const need = Math.min(8, Math.max(0, ...[...bars.values()].map((v) => v.length)));
  let bestBar: number | null = null;
  let best = -1;
  for (const [b, v] of bars) {
    const m = v.reduce((a, c) => a + c, 0) / v.length;
    if (v.length >= need && need > 0 && m > best) {
      best = m;
      bestBar = b;
    }
  }
  const minWins = totalW > 0 ? Math.min(10, Math.max(3, Math.floor(totalW / 4))) : 1;
  const ratio = judgedW / Math.max(totalW, 1);
  const sufficient = totalW > 0 && judgedW >= minWins && ratio >= 0.15 && (armW > 0 || windows.every((w) => w.pattern === 'transition'));
  const minMemberWins = judgedW > 0 ? Math.min(8, Math.max(2, Math.floor(judgedW / 5))) : 1;
  const mt: Record<string, number | null> = {};
  for (const m of clip.members) {
    const vals = windows.map((w) => w.members[m.id]?.total ?? null).filter((v): v is number => v !== null);
    mt[m.id] = vals.length && judgedW > 0 && vals.length >= minMemberWins && vals.length / judgedW >= 0.15
      ? round(mean(vals))
      : null;
  }
  const ranked = Object.keys(mt).filter((id) => mt[id] !== null).sort((a, b) => (mt[b] as number) - (mt[a] as number));
  const rank = new Map(ranked.map((id, i) => [id, i + 1]));
  return {
    total: sufficient ? round(mean(windows.map((w) => w.team.total))) : null,
    arm: round(mean(windows.map((w) => w.team.arm))),
    leg: round(mean(windows.map((w) => w.team.leg))),
    timing: round(mean(windows.map((w) => w.team.timing))),
    formation: round(mean(windows.map((w) => w.team.formation))),
    gradeCounts: gc,
    bestBar,
    members: Object.fromEntries(clip.members.map((m) => [m.id, { total: mt[m.id], rank: rank.get(m.id) ?? clip.members.length }])),
    coverage: {
      judged: judgedW,
      total: totalW,
      arm: armW,
      ratio: Math.round(ratio * 1000) / 1000,
      sufficient,
    },
  };
}

// -------------------------------------------------------------------------------------------- per 8-count summary
const LIMB_KO: Record<LimbKey, string> = { lArm: '왼팔', rArm: '오른팔', lLeg: '왼다리', rLeg: '오른다리' };
const SHIFT_RANGE = [-3, -2, -1, 1, 2, 3] as const;

function barDiffs(
  clip: AnalysisV3,
  results: RefWindowResult[],
  map: CountMap,
  targets: ReferenceTargets,
  cs: Series,
  rankOf: (id: string) => number,
  only: Set<string> | null,
  exempt: Set<string>,
): BarDiff[] {
  const th = clip.judgements.thresholds;
  const byBar = new Map<number, number[]>();
  clip.judgements.windows.forEach((w, i) => byBar.set(w.bar, [...(byBar.get(w.bar) ?? []), i]));
  const counts = clip.audio.counts;
  const bars: BarDiff[] = [];
  const ang = new Float64Array(8);
  for (const [bar, idxs] of [...byBar.entries()].sort((a, b) => a[0] - b[0])) {
    const wins = idxs.map((i) => results[i]).filter((r) => r.skipped === null);
    const w0 = clip.judgements.windows[idxs[0]];
    const w1 = clip.judgements.windows[idxs[idxs.length - 1]];
    const totals = wins.map((r) => r.team.total);
    const limbs: BarDiff['limbs'] = {};
    for (const limb of ['lArm', 'rArm', 'lLeg', 'rLeg'] as LimbKey[]) {
      const signed: number[] = [];
      const err: number[] = [];
      let miss = 0;
      for (const r of wins) {
        for (const id of Object.keys(r.limbs)) {
          const e = r.limbs[id][limb];
          if (!e) continue;
          signed.push(e.signed);
          err.push(e.err);
          if (r.members[id].limbs[limb] === 'MISS') miss++;
        }
      }
      if (signed.length >= 4) limbs[limb] = { signed: median(signed), err: median(err), missShare: miss / signed.length };
    }
    // timing: median of the member timing errors of this bar
    const tim: number[] = [];
    for (const r of wins) for (const m of Object.values(r.members)) if (m.timingErrSec !== null) tim.push(m.timingErrSec);
    const timingSec = tim.length >= 4 ? median(tim) : null;

    // whole-count shift: does the bar match the reference better a few counts earlier / later? Every frame of the
    // bar is compared (arms only while the wrist is calm: < 2.5 torso/s, legs always) with the reference at the
    // mapped time moved by `extra` counts; a shift wins only when it clearly beats the aligned one.
    let countShift: number | null = null;
    {
      const frames: number[] = [];
      for (let i = nearestFrame(cs, w0.t0); i < cs.T.length && cs.T[i] < w1.t1 - 1e-9; i++) if (cs.T[i] >= w0.t0 - 1e-9) frames.push(i);
      const evalShift = (extra: number): number => {
        const mp = extra === 0 ? map : map.withExtra(extra);
        let s = 0;
        let n = 0;
        for (const i of frames) {
          const t = cs.T[i];
          const tr = mp.map(t);
          if (tr === null) continue;
          const target = targets.at(tr);
          if (!target) continue;
          for (const id of cs.order) {
            if ((only && !only.has(id)) || exempt.has(id)) continue;
            const m = cs.members.get(id)!;
            angleAt(cs, m, t, ang);
            const ref = targetVector(target, rankOf(id), id);
            if (!ref) continue;
            for (let c2 = 0; c2 < 8; c2++) {
              const limb = c2 >> 1;
              if (limb < 2 && !(m.wrist[i * 2 + limb] < 2.5)) continue;
              if (Number.isFinite(ang[c2]) && Number.isFinite(ref[c2])) {
                s += adiff(ang[c2], ref[c2]);
                n++;
              }
            }
          }
        }
        return n >= 40 ? s / n : Number.NaN;
      };
      const d0 = evalShift(0);
      let bestShift = 0;
      let bestD = d0;
      if (Number.isFinite(d0)) {
        for (const sh of SHIFT_RANGE) {
          const d = evalShift(sh);
          if (Number.isFinite(d) && d < bestD) {
            bestD = d;
            bestShift = sh;
          }
        }
        if (bestShift !== 0 && bestD <= 0.65 * d0 && d0 - bestD >= 10) countShift = bestShift;
      }
    }

    const issues: string[] = [];
    for (const limb of ['lArm', 'rArm'] as LimbKey[]) {
      const l = limbs[limb];
      if (!l) continue;
      if (Math.abs(l.signed) >= th.arm[1] * 0.75 && l.missShare >= 0.25) issues.push(`${LIMB_KO[limb]} 높이 ${l.signed > 0 ? '+' : '−'}${Math.round(Math.abs(l.signed))}° (${l.signed > 0 ? '더 높음' : '더 낮음'})`);
      else if (l.err >= th.arm[2] && l.missShare >= 0.4) issues.push(`${LIMB_KO[limb]} 각도 ${Math.round(l.err)}° 다름`);
    }
    for (const limb of ['lLeg', 'rLeg'] as LimbKey[]) {
      const l = limbs[limb];
      if (l && l.err >= th.leg[2] && l.missShare >= 0.4) issues.push(`${LIMB_KO[limb]} ${Math.round(l.err)}° 다름`);
    }
    if (countShift !== null) issues.push(`${Math.abs(countShift)}박 ${countShift > 0 ? '빠름' : '늦음'}`);
    if (timingSec !== null && Math.abs(timingSec) >= th.timing[1] && countShift === null) issues.push(`${Math.abs(timingSec).toFixed(2)}초 ${timingSec > 0 ? '늦음' : '빠름'}`);
    bars.push({
      bar,
      t0: w0.t0,
      t1: w1.t1,
      mean: mean(totals),
      windows: wins.length,
      differs: wins.filter((r) => r.differs).length,
      countShift,
      timingSec,
      limbs,
      issues,
    });
  }
  return bars;
}

export interface FlagAgreement {
  /** member-windows graded in BOTH modes */
  memberWindows: number;
  groupFlag: number;
  refFlag: number;
  both: number;
  /** share of member-windows on which the two modes agree (flagged in both or in neither) */
  agree: number;
  /** Cohen's kappa of the two flags, null when it is undefined (one mode flags everything or nothing) */
  kappa: number | null;
}

/**
 * How well the two comparison modes agree on "this member's limb is off" (flag = any limb graded MISS) over the
 * member-windows that both graded. `group` is the original clip analysis, `cmp` the reference-mode result.
 */
export function flagAgreement(group: AnalysisV3, cmp: ReferenceComparison): FlagAgreement {
  let n = 0;
  let g = 0;
  let r = 0;
  let both = 0;
  group.judgements.windows.forEach((w, i) => {
    const x = cmp.windows[i];
    if (!x || x.skipped) return;
    for (const id of Object.keys(x.members)) {
      const gm = w.members[id];
      const rm = x.members[id];
      if (!gm || gm.abstain || gm.total === null || rm.abstain || rm.total === null) continue;
      n++;
      const gf = Object.values(gm.limbs).some((v) => v === 'MISS');
      const rf = Object.values(rm.limbs).some((v) => v === 'MISS');
      if (gf) g++;
      if (rf) r++;
      if (gf && rf) both++;
    }
  });
  const none = n - g - r + both;
  const agree = n ? (both + none) / n : 0;
  const pe = n ? (g / n) * (r / n) + (1 - g / n) * (1 - r / n) : 0;
  return { memberWindows: n, groupFlag: g, refFlag: r, both, agree, kappa: n && pe < 1 ? (agree - pe) / (1 - pe) : null };
}

export { CONF };
export type { ReferenceAlignment };
