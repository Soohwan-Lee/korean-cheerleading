/**
 * `kc-analysis-v3` and `kc-ids-v1` — see docs/rebuild/CONTRACT.md.
 *
 * Conventions: times in seconds, image coords normalized 0..1 (x right, y down),
 * floor coords in metres (x = stage right positive, y = depth away from audience),
 * angles in degrees, keypoints in COCO-17 order. Missing values are `null`, never NaN.
 */

export const ANALYSIS_SCHEMA = 'kc-analysis-v3' as const;
export const IDS_SCHEMA = 'kc-ids-v1' as const;

export const GRADES = ['PERFECT', 'GREAT', 'GOOD', 'MISS'] as const;
export type Grade = (typeof GRADES)[number];

export const LIMB_KEYS = ['lArm', 'rArm', 'lLeg', 'rLeg'] as const;
export type LimbKey = (typeof LIMB_KEYS)[number];

export const ABSTAIN_REASONS = ['occluded', 'low-conf', 'role-exempt'] as const;
export type AbstainReason = (typeof ABSTAIN_REASONS)[number];

export const WINDOW_PATTERNS = ['unison', 'mirror', 'canon', 'wave', 'level', 'transition'] as const;
export type WindowPattern = (typeof WINDOW_PATTERNS)[number];

/** COCO-17 keypoint order. */
export const COCO_KEYPOINTS = [
  'nose', 'leftEye', 'rightEye', 'leftEar', 'rightEar',
  'leftShoulder', 'rightShoulder', 'leftElbow', 'rightElbow',
  'leftWrist', 'rightWrist', 'leftHip', 'rightHip',
  'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle',
] as const;
export const KEYPOINT_COUNT = COCO_KEYPOINTS.length;

/** [x, y, confidence] */
export type Keypoint = [number, number, number];

export interface AnalysisSource {
  videoFile: string;
  title?: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  analysisFps: number;
}

export interface AnalysisPipeline {
  pose?: string;
  tracker?: string;
  beats?: string;
  version?: string;
  [key: string]: string | undefined;
}

export interface CountEntry {
  t: number;
  /** 8-count index, 0-based. */
  bar: number;
  /** 1..8 */
  count: number;
}

export interface AudioSection {
  start: number;
  end: number;
  label: string;
}

export interface AnalysisAudio {
  bpm: number;
  beats: number[];
  downbeats: number[];
  countOffset: number;
  counts: CountEntry[];
  sections?: AudioSection[];
}

export interface Member {
  id: string;
  label: string;
  name: string | null;
  color: string;
  slotOrder: number;
  role: string | null;
}

export interface FramePerson {
  /** Member id, or a tracklet id like "t17" for an unassigned person. */
  id: string;
  kp: Keypoint[];
  box: [number, number, number, number];
  floor: [number, number] | null;
  occluded: boolean;
  /**
   * additive, optional: identity confidence of this label in this frame (0..1). Absent = fully confident
   * (the analyzer only writes it when < 1). Below 0.5 the member id may belong to someone else.
   */
  idConfidence?: number;
}

export interface AnalysisFrame {
  t: number;
  people: FramePerson[];
}

export type FloorMethod = 'manual-4pt' | 'auto-feet' | (string & {});

export interface FloorCalibration {
  imagePoints: [number, number][];
  stagePoints: [number, number][];
  method: FloorMethod;
}

export interface Thresholds {
  arm: number[];
  leg: number[];
  timing: number[];
  position: number[];
}

export interface TeamJudgement {
  arm: number | null;
  leg: number | null;
  timing: number | null;
  formation: number | null;
  total: number | null;
  grade: Grade | null;
}

export interface MemberJudgement {
  arm: number | null;
  leg: number | null;
  timing: number | null;
  total: number | null;
  grade: Grade | null;
  limbs: Partial<Record<LimbKey, Grade | null>>;
  /**
   * Signed angle error of the worst arm, degrees. Convention used by the UI:
   * negative = arm lower than the reference, positive = higher. If a producer only
   * emits magnitudes the UI falls back to direction-neutral wording.
   */
  armErrDeg: number | null;
  legErrDeg: number | null;
  /** Negative = early, positive = late (seconds). */
  timingErrSec: number | null;
  abstain: AbstainReason | null;
  /** additive, optional: mean identity confidence of this member in the window (0..1); absent = not reported */
  idConfidence?: number;
}

export interface JudgementWindow {
  t0: number;
  t1: number;
  bar: number;
  count: number;
  /** 0 = on the beat, 1 = the "and". */
  half: number;
  team: TeamJudgement;
  members: Record<string, MemberJudgement>;
  pattern: WindowPattern | null;
  tags: string[];
}

export interface Judgements {
  unit: 'half-beat' | (string & {});
  thresholds: Thresholds;
  windows: JudgementWindow[];
}

export interface StopPoint {
  t: number;
  member: string;
  limb: string;
  nearestBeat: number;
  errSec: number;
}

export interface WaveEvent {
  t0: number;
  t1: number;
  direction: string;
  order: string[];
  lagSec: number[];
  spacingCv: number | null;
}

export interface TransitionEvent {
  t0: number;
  t1: number;
  movers: string[];
  departSpreadSec: number | null;
  arriveSpreadSec: number | null;
}

export const ROLE_EXEMPT_STATUSES = ['suggested', 'confirmed', 'dismissed'] as const;
export type RoleExemptStatus = (typeof ROLE_EXEMPT_STATUSES)[number];

/**
 * A member persistently far from the group (different role?) — `events.roleExempt[]`. `suggested` = graded as usual,
 * the UI should ask; `confirmed` = in `ids.json` roleExempt, not graded; `dismissed` = in roleInclude, graded, no nag.
 * Evidence fields are absent for a confirmed member the analyzer no longer flags.
 */
export interface RoleExemptEntry {
  member: string;
  status: RoleExemptStatus;
  /** share of this member's windows with worst arm error > 60 deg or left out of the same-move cluster (0..1) */
  frac: number | null;
  /** median of the same share over the other members (0..1) */
  othersMedian: number | null;
  windows: number | null;
  excludedFrac: number | null;
  medianErrDeg: number | null;
  othersMedianErrDeg: number | null;
}

/** `judgements.windows[*].tags` entry: at least a quarter of the people in the window have idConfidence < 0.5. */
export const ID_UNCERTAIN_TAG = 'id-uncertain';

/** Below this a member label is in doubt: the analyzer gives no timing / formation credit or blame for it. */
export const ID_UNCERTAIN_THRESHOLD = 0.5;

/**
 * A span where a member's identity label was in doubt — `events.idUncertain[]`. `reason` is the analyzer's token of the
 * lowest-confidence cause (known: `ambiguous-stitch`, `crossing`, `long-gap`, `weak-continuity`, `low-confidence`);
 * unknown tokens must be tolerated.
 */
export interface IdUncertainSpan {
  member: string;
  t0: number;
  t1: number;
  reason: string;
  minConfidence: number;
}

export interface AnalysisEvents {
  stopPoints: StopPoint[];
  waves: WaveEvent[];
  transitions: TransitionEvent[];
  /** additive, optional: absent when nobody was suggested or exempted */
  roleExempt?: RoleExemptEntry[];
  /** additive, optional: absent for analyses older than the identity-confidence pass */
  idUncertain?: IdUncertainSpan[];
}

export interface AnalysisCoverage {
  judged: number;
  total: number;
  arm: number;
  ratio: number;
  sufficient: boolean;
}

export interface AnalysisSummary {
  total: number | null;
  arm: number | null;
  leg: number | null;
  timing: number | null;
  formation: number | null;
  gradeCounts: Record<Grade, number>;
  bestBar: number | null;
  members: Record<string, { total: number | null; rank: number }>;
  coverage?: AnalysisCoverage;
}

export interface AnalysisV3 {
  schema: typeof ANALYSIS_SCHEMA;
  createdAt: string;
  source: AnalysisSource;
  pipeline: AnalysisPipeline;
  audio: AnalysisAudio;
  members: Member[];
  frames: AnalysisFrame[];
  floor: FloorCalibration | null;
  judgements: Judgements;
  events: AnalysisEvents;
  summary: AnalysisSummary;
}

export interface IdsV1 {
  schema: typeof IDS_SCHEMA;
  /** [tracklet or member id, member id it belongs to] */
  merge: [string, string][];
  rename: Record<string, string>;
  split: { id: string; at: number; newId: string }[];
  exclude: string[];
  /** members the user confirmed as a different role: not graded (optional, additive) */
  roleExempt?: string[];
  /** role-exempt suggestions the user dismissed: graded, not suggested again (optional, additive) */
  roleInclude?: string[];
}

export function emptyIds(): IdsV1 {
  return { schema: IDS_SCHEMA, merge: [], rename: {}, split: [], exclude: [] };
}

// ---------------------------------------------------------------------------
// Validation helpers. Errors carry a JSON path so a bad file is easy to locate.
// ---------------------------------------------------------------------------

export class AnalysisParseError extends TypeError {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path || '(root)'}: ${message}`);
    this.name = 'AnalysisParseError';
    this.path = path;
  }
}

function fail(path: string, message: string): never {
  throw new AnalysisParseError(path, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function obj(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'must be an object');
  return value;
}

function arr(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, 'must be an array');
  return value;
}

function num(value: unknown, path: string): number {
  if (typeof value !== 'number') fail(path, `must be a number (got ${value === null ? 'null' : typeof value})`);
  if (!Number.isFinite(value)) fail(path, 'must be finite (NaN/Infinity are not allowed; use null for missing)');
  return value;
}

function posNum(value: unknown, path: string): number {
  const n = num(value, path);
  if (n <= 0) fail(path, 'must be > 0');
  return n;
}

function nullableNum(value: unknown, path: string): number | null {
  return value === null || value === undefined ? null : num(value, path);
}

function str(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'must be a string');
  return value;
}

function nonEmptyStr(value: unknown, path: string): string {
  const s = str(value, path);
  if (s.length === 0) fail(path, 'must not be empty');
  return s;
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'must be a boolean');
  return value;
}

function oneOf<T extends string>(value: unknown, tokens: readonly T[], path: string): T {
  if (typeof value !== 'string' || !tokens.includes(value as T)) {
    fail(path, `must be one of ${tokens.join(' | ')} (got ${JSON.stringify(value)})`);
  }
  return value as T;
}

function nullableOneOf<T extends string>(value: unknown, tokens: readonly T[], path: string): T | null {
  return value === null || value === undefined ? null : oneOf(value, tokens, path);
}

function numArray(value: unknown, path: string): number[] {
  return arr(value, path).map((item, i) => num(item, `${path}[${i}]`));
}

function pair(value: unknown, path: string): [number, number] {
  const a = arr(value, path);
  if (a.length !== 2) fail(path, 'must be [x, y]');
  return [num(a[0], `${path}[0]`), num(a[1], `${path}[1]`)];
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

function parseSource(value: unknown): AnalysisSource {
  const o = obj(value, 'source');
  return {
    videoFile: str(o.videoFile, 'source.videoFile'),
    ...(o.title !== undefined && o.title !== null ? { title: str(o.title, 'source.title') } : {}),
    width: posNum(o.width, 'source.width'),
    height: posNum(o.height, 'source.height'),
    fps: posNum(o.fps, 'source.fps'),
    duration: posNum(o.duration, 'source.duration'),
    analysisFps: posNum(o.analysisFps, 'source.analysisFps'),
  };
}

function parsePipeline(value: unknown): AnalysisPipeline {
  if (value === undefined || value === null) return {};
  const o = obj(value, 'pipeline');
  const out: AnalysisPipeline = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === null || v === undefined) continue;
    out[k] = str(v, `pipeline.${k}`);
  }
  return out;
}

function parseAudio(value: unknown): AnalysisAudio {
  const o = obj(value, 'audio');
  const counts = arr(o.counts, 'audio.counts').map((item, i): CountEntry => {
    const p = `audio.counts[${i}]`;
    const c = obj(item, p);
    const count = num(c.count, `${p}.count`);
    if (!Number.isInteger(count) || count < 1 || count > 8) fail(`${p}.count`, 'must be an integer 1..8');
    const bar = num(c.bar, `${p}.bar`);
    if (!Number.isInteger(bar) || bar < 0) fail(`${p}.bar`, 'must be a non-negative integer');
    return { t: num(c.t, `${p}.t`), bar, count };
  });
  const out: AnalysisAudio = {
    bpm: posNum(o.bpm, 'audio.bpm'),
    beats: numArray(o.beats, 'audio.beats'),
    downbeats: numArray(o.downbeats, 'audio.downbeats'),
    countOffset: num(o.countOffset, 'audio.countOffset'),
    counts,
  };
  if (o.sections !== undefined && o.sections !== null) {
    out.sections = arr(o.sections, 'audio.sections').map((item, i): AudioSection => {
      const p = `audio.sections[${i}]`;
      const s = obj(item, p);
      return { start: num(s.start, `${p}.start`), end: num(s.end, `${p}.end`), label: str(s.label, `${p}.label`) };
    });
  }
  return out;
}

function parseMembers(value: unknown): Member[] {
  const members = arr(value, 'members').map((item, i): Member => {
    const p = `members[${i}]`;
    const m = obj(item, p);
    const name = m.name === null || m.name === undefined ? null : str(m.name, `${p}.name`);
    const role = m.role === null || m.role === undefined ? null : str(m.role, `${p}.role`);
    return {
      id: nonEmptyStr(m.id, `${p}.id`),
      label: str(m.label, `${p}.label`),
      name,
      color: nonEmptyStr(m.color, `${p}.color`),
      slotOrder: num(m.slotOrder, `${p}.slotOrder`),
      role,
    };
  });
  const seen = new Set<string>();
  members.forEach((m, i) => {
    if (seen.has(m.id)) fail(`members[${i}].id`, `duplicate member id ${JSON.stringify(m.id)}`);
    seen.add(m.id);
  });
  return members;
}

function parseKeypoints(value: unknown, path: string): Keypoint[] {
  const kps = arr(value, path);
  if (kps.length !== KEYPOINT_COUNT) fail(path, `must have ${KEYPOINT_COUNT} keypoints (COCO-17), got ${kps.length}`);
  return kps.map((kp, i): Keypoint => {
    const a = arr(kp, `${path}[${i}]`);
    if (a.length !== 3) fail(`${path}[${i}]`, 'must be [x, y, conf]');
    return [num(a[0], `${path}[${i}][0]`), num(a[1], `${path}[${i}][1]`), num(a[2], `${path}[${i}][2]`)];
  });
}

function parseFrames(value: unknown): AnalysisFrame[] {
  let prevT = -Infinity;
  return arr(value, 'frames').map((item, i): AnalysisFrame => {
    const p = `frames[${i}]`;
    const f = obj(item, p);
    const t = num(f.t, `${p}.t`);
    if (t < prevT) fail(`${p}.t`, 'frames must be sorted by time');
    prevT = t;
    const people = arr(f.people, `${p}.people`).map((person, j): FramePerson => {
      const pp = `${p}.people[${j}]`;
      const o = obj(person, pp);
      const boxRaw = arr(o.box, `${pp}.box`);
      if (boxRaw.length !== 4) fail(`${pp}.box`, 'must be [x0, y0, x1, y1]');
      const box: [number, number, number, number] = [
        num(boxRaw[0], `${pp}.box[0]`), num(boxRaw[1], `${pp}.box[1]`),
        num(boxRaw[2], `${pp}.box[2]`), num(boxRaw[3], `${pp}.box[3]`),
      ];
      return {
        id: nonEmptyStr(o.id, `${pp}.id`),
        kp: parseKeypoints(o.kp, `${pp}.kp`),
        box,
        floor: o.floor === null || o.floor === undefined ? null : pair(o.floor, `${pp}.floor`),
        occluded: o.occluded === undefined ? false : bool(o.occluded, `${pp}.occluded`),
        ...(o.idConfidence !== undefined && o.idConfidence !== null
          ? { idConfidence: num(o.idConfidence, `${pp}.idConfidence`) } : {}),
      };
    });
    return { t, people };
  });
}

function parseFloor(value: unknown): FloorCalibration | null {
  if (value === null || value === undefined) return null;
  const o = obj(value, 'floor');
  const imagePoints = arr(o.imagePoints, 'floor.imagePoints').map((pt, i) => pair(pt, `floor.imagePoints[${i}]`));
  const stagePoints = arr(o.stagePoints, 'floor.stagePoints').map((pt, i) => pair(pt, `floor.stagePoints[${i}]`));
  if (imagePoints.length < 4 || imagePoints.length !== stagePoints.length) {
    fail('floor', 'imagePoints and stagePoints must have the same length (>= 4)');
  }
  return { imagePoints, stagePoints, method: str(o.method, 'floor.method') };
}

function parseTeam(value: unknown, path: string): TeamJudgement {
  const t = obj(value, path);
  return {
    arm: nullableNum(t.arm, `${path}.arm`),
    leg: nullableNum(t.leg, `${path}.leg`),
    timing: nullableNum(t.timing, `${path}.timing`),
    formation: nullableNum(t.formation, `${path}.formation`),
    total: nullableNum(t.total, `${path}.total`),
    grade: nullableOneOf(t.grade, GRADES, `${path}.grade`),
  };
}

function parseMemberJudgement(value: unknown, path: string): MemberJudgement {
  const m = obj(value, path);
  const limbs: Partial<Record<LimbKey, Grade | null>> = {};
  if (m.limbs !== undefined && m.limbs !== null) {
    const l = obj(m.limbs, `${path}.limbs`);
    for (const key of LIMB_KEYS) {
      if (l[key] !== undefined) limbs[key] = nullableOneOf(l[key], GRADES, `${path}.limbs.${key}`);
    }
  }
  return {
    arm: nullableNum(m.arm, `${path}.arm`),
    leg: nullableNum(m.leg, `${path}.leg`),
    timing: nullableNum(m.timing, `${path}.timing`),
    total: nullableNum(m.total, `${path}.total`),
    grade: nullableOneOf(m.grade, GRADES, `${path}.grade`),
    limbs,
    armErrDeg: nullableNum(m.armErrDeg, `${path}.armErrDeg`),
    legErrDeg: nullableNum(m.legErrDeg, `${path}.legErrDeg`),
    timingErrSec: nullableNum(m.timingErrSec, `${path}.timingErrSec`),
    abstain: nullableOneOf(m.abstain, ABSTAIN_REASONS, `${path}.abstain`),
    ...(m.idConfidence !== undefined && m.idConfidence !== null
      ? { idConfidence: num(m.idConfidence, `${path}.idConfidence`) } : {}),
  };
}

function parseJudgements(value: unknown, memberIds: Set<string>): Judgements {
  const o = obj(value, 'judgements');
  const th = obj(o.thresholds, 'judgements.thresholds');
  const thresholds: Thresholds = {
    arm: numArray(th.arm, 'judgements.thresholds.arm'),
    leg: numArray(th.leg, 'judgements.thresholds.leg'),
    timing: numArray(th.timing, 'judgements.thresholds.timing'),
    position: numArray(th.position, 'judgements.thresholds.position'),
  };
  const windows = arr(o.windows, 'judgements.windows').map((item, i): JudgementWindow => {
    const p = `judgements.windows[${i}]`;
    const w = obj(item, p);
    const t0 = num(w.t0, `${p}.t0`);
    const t1 = num(w.t1, `${p}.t1`);
    if (t1 <= t0) fail(`${p}.t1`, 'must be greater than t0');
    const membersRaw = obj(w.members, `${p}.members`);
    const members: Record<string, MemberJudgement> = {};
    for (const [id, mj] of Object.entries(membersRaw)) {
      if (!memberIds.has(id)) fail(`${p}.members.${id}`, 'unknown member id');
      members[id] = parseMemberJudgement(mj, `${p}.members.${id}`);
    }
    return {
      t0,
      t1,
      bar: num(w.bar, `${p}.bar`),
      count: num(w.count, `${p}.count`),
      half: num(w.half, `${p}.half`),
      team: parseTeam(w.team, `${p}.team`),
      members,
      pattern: nullableOneOf(w.pattern, WINDOW_PATTERNS, `${p}.pattern`),
      tags: w.tags === undefined || w.tags === null ? [] : arr(w.tags, `${p}.tags`).map((tag, j) => str(tag, `${p}.tags[${j}]`)),
    };
  });
  for (let i = 1; i < windows.length; i++) {
    if (windows[i].t0 < windows[i - 1].t0) fail(`judgements.windows[${i}].t0`, 'windows must be sorted by time');
  }
  return { unit: str(o.unit, 'judgements.unit'), thresholds, windows };
}

function parseEvents(value: unknown): AnalysisEvents {
  const o = obj(value ?? { stopPoints: [], waves: [], transitions: [] }, 'events');
  const stopPoints = arr(o.stopPoints ?? [], 'events.stopPoints').map((item, i): StopPoint => {
    const p = `events.stopPoints[${i}]`;
    const s = obj(item, p);
    return {
      t: num(s.t, `${p}.t`),
      member: str(s.member, `${p}.member`),
      limb: str(s.limb, `${p}.limb`),
      nearestBeat: num(s.nearestBeat, `${p}.nearestBeat`),
      errSec: num(s.errSec, `${p}.errSec`),
    };
  });
  const waves = arr(o.waves ?? [], 'events.waves').map((item, i): WaveEvent => {
    const p = `events.waves[${i}]`;
    const w = obj(item, p);
    const order = arr(w.order, `${p}.order`).map((id, j) => str(id, `${p}.order[${j}]`));
    const lagSec = numArray(w.lagSec, `${p}.lagSec`);
    if (lagSec.length !== order.length) fail(`${p}.lagSec`, 'must have the same length as order');
    return {
      t0: num(w.t0, `${p}.t0`),
      t1: num(w.t1, `${p}.t1`),
      direction: str(w.direction, `${p}.direction`),
      order,
      lagSec,
      spacingCv: nullableNum(w.spacingCv, `${p}.spacingCv`),
    };
  });
  const transitions = arr(o.transitions ?? [], 'events.transitions').map((item, i): TransitionEvent => {
    const p = `events.transitions[${i}]`;
    const tr = obj(item, p);
    return {
      t0: num(tr.t0, `${p}.t0`),
      t1: num(tr.t1, `${p}.t1`),
      movers: arr(tr.movers, `${p}.movers`).map((id, j) => str(id, `${p}.movers[${j}]`)),
      departSpreadSec: nullableNum(tr.departSpreadSec, `${p}.departSpreadSec`),
      arriveSpreadSec: nullableNum(tr.arriveSpreadSec, `${p}.arriveSpreadSec`),
    };
  });
  const events: AnalysisEvents = { stopPoints, waves, transitions };
  if (o.roleExempt !== undefined && o.roleExempt !== null) {
    events.roleExempt = arr(o.roleExempt, 'events.roleExempt').map((item, i): RoleExemptEntry => {
      const p = `events.roleExempt[${i}]`;
      const r = obj(item, p);
      return {
        member: nonEmptyStr(r.member, `${p}.member`),
        status: oneOf(r.status, ROLE_EXEMPT_STATUSES, `${p}.status`),
        frac: nullableNum(r.frac ?? null, `${p}.frac`),
        othersMedian: nullableNum(r.othersMedian ?? null, `${p}.othersMedian`),
        windows: nullableNum(r.windows ?? null, `${p}.windows`),
        excludedFrac: nullableNum(r.excludedFrac ?? null, `${p}.excludedFrac`),
        medianErrDeg: nullableNum(r.medianErrDeg ?? null, `${p}.medianErrDeg`),
        othersMedianErrDeg: nullableNum(r.othersMedianErrDeg ?? null, `${p}.othersMedianErrDeg`),
      };
    });
  }
  if (o.idUncertain !== undefined && o.idUncertain !== null) {
    events.idUncertain = arr(o.idUncertain, 'events.idUncertain').map((item, i): IdUncertainSpan => {
      const p = `events.idUncertain[${i}]`;
      const r = obj(item, p);
      const t0 = num(r.t0, `${p}.t0`);
      const t1 = num(r.t1, `${p}.t1`);
      if (t1 <= t0) fail(`${p}.t1`, 'must be greater than t0');
      return {
        member: nonEmptyStr(r.member, `${p}.member`),
        t0,
        t1,
        reason: nonEmptyStr(r.reason, `${p}.reason`),
        minConfidence: num(r.minConfidence, `${p}.minConfidence`),
      };
    });
  }
  return events;
}

function parseSummary(value: unknown): AnalysisSummary {
  const o = obj(value, 'summary');
  const gc = obj(o.gradeCounts, 'summary.gradeCounts');
  const gradeCounts = {} as Record<Grade, number>;
  for (const g of GRADES) gradeCounts[g] = num(gc[g] ?? 0, `summary.gradeCounts.${g}`);
  const members: Record<string, { total: number | null; rank: number }> = {};
  for (const [id, m] of Object.entries(obj(o.members, 'summary.members'))) {
    const mm = obj(m, `summary.members.${id}`);
    members[id] = { total: nullableNum(mm.total, `summary.members.${id}.total`), rank: num(mm.rank, `summary.members.${id}.rank`) };
  }
  let coverage: AnalysisCoverage | undefined;
  if (o.coverage !== undefined && o.coverage !== null) {
    const c = obj(o.coverage, 'summary.coverage');
    coverage = {
      judged: num(c.judged, 'summary.coverage.judged'),
      total: num(c.total, 'summary.coverage.total'),
      arm: num(c.arm, 'summary.coverage.arm'),
      ratio: num(c.ratio, 'summary.coverage.ratio'),
      sufficient: bool(c.sufficient, 'summary.coverage.sufficient'),
    };
  }
  return {
    total: nullableNum(o.total, 'summary.total'),
    arm: nullableNum(o.arm, 'summary.arm'),
    leg: nullableNum(o.leg, 'summary.leg'),
    timing: nullableNum(o.timing, 'summary.timing'),
    formation: nullableNum(o.formation, 'summary.formation'),
    gradeCounts,
    bestBar: nullableNum(o.bestBar, 'summary.bestBar'),
    members,
    ...(coverage ? { coverage } : {}),
  };
}

/** Validates an unknown value as `kc-analysis-v3`; throws {@link AnalysisParseError} with a JSON path. */
export function parseAnalysisV3(input: unknown): AnalysisV3 {
  const o = obj(input, '');
  if (o.schema !== ANALYSIS_SCHEMA) {
    fail('schema', `expected ${JSON.stringify(ANALYSIS_SCHEMA)}, got ${JSON.stringify(o.schema)}`);
  }
  const members = parseMembers(o.members);
  const memberIds = new Set(members.map((m) => m.id));
  return {
    schema: ANALYSIS_SCHEMA,
    createdAt: str(o.createdAt, 'createdAt'),
    source: parseSource(o.source),
    pipeline: parsePipeline(o.pipeline),
    audio: parseAudio(o.audio),
    members,
    frames: parseFrames(o.frames),
    floor: parseFloor(o.floor),
    judgements: parseJudgements(o.judgements, memberIds),
    events: parseEvents(o.events),
    summary: parseSummary(o.summary),
  };
}

/** Validates an unknown value as `kc-ids-v1`; throws {@link AnalysisParseError}. */
export function parseIdsV1(input: unknown): IdsV1 {
  const o = obj(input, '');
  if (o.schema !== IDS_SCHEMA) fail('schema', `expected ${JSON.stringify(IDS_SCHEMA)}, got ${JSON.stringify(o.schema)}`);
  const merge = arr(o.merge ?? [], 'merge').map((item, i): [string, string] => {
    const a = arr(item, `merge[${i}]`);
    if (a.length !== 2) fail(`merge[${i}]`, 'must be [fromId, toMemberId]');
    return [nonEmptyStr(a[0], `merge[${i}][0]`), nonEmptyStr(a[1], `merge[${i}][1]`)];
  });
  const rename: Record<string, string> = {};
  for (const [id, name] of Object.entries(obj(o.rename ?? {}, 'rename'))) rename[id] = str(name, `rename.${id}`);
  const split = arr(o.split ?? [], 'split').map((item, i) => {
    const s = obj(item, `split[${i}]`);
    return { id: nonEmptyStr(s.id, `split[${i}].id`), at: num(s.at, `split[${i}].at`), newId: nonEmptyStr(s.newId, `split[${i}].newId`) };
  });
  const exclude = arr(o.exclude ?? [], 'exclude').map((id, i) => nonEmptyStr(id, `exclude[${i}]`));
  const ids: IdsV1 = { schema: IDS_SCHEMA, merge, rename, split, exclude };
  // kept only when present, so a file without them stays byte-for-byte what it was
  if (o.roleExempt !== undefined) ids.roleExempt = arr(o.roleExempt, 'roleExempt').map((id, i) => nonEmptyStr(id, `roleExempt[${i}]`));
  if (o.roleInclude !== undefined) ids.roleInclude = arr(o.roleInclude, 'roleInclude').map((id, i) => nonEmptyStr(id, `roleInclude[${i}]`));
  return ids;
}
