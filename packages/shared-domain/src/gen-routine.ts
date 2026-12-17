/**
 * `kc-gen-routine-v1`: choreography routine emitted by `services/posebench/generate4.py`
 * (`<KC_MEDIA_ROOT>/posebench/gen/<name>/routine.json`) and served by `apps/studio-web`
 * (`GET /api/create/results/[jobId]/routine.json`).
 *
 * Conventions:
 * - `bars` lists the 0-based song bar numbers generated; `notation[bi]` holds the 8 counts of `bars[bi]`.
 * - Each count gives left/right arm shapes (`pair: [L, R]`), transition (`move`: `snap | hold | circle`),
 *   optional leg action (`leg`, `leg_side`, `jump`), formation label, and `travel` flag.
 * - Floor coordinates (`start_coords`, `from_coords`, `to_coords`, `member_deltas`) are `[x, z]` in stage
 *   metres (+x viewer right, +z audience front). Note: current `generate4.py` omits per-count member floor
 *   positions (`per_count_coords`) from `routine.json` (per-frame `member_pos` is written only to `params.npz`),
 *   so `formation.per_count_coords` and count-level `member_positions` are optional and preserved when present.
 */

import { BAR_COUNTS } from './index.ts';

export const GEN_ROUTINE_SCHEMA = 'kc-gen-routine-v1' as const;

export const GEN_MOVES = ['snap', 'hold', 'circle'] as const;
export type GenMove = (typeof GEN_MOVES)[number];

export const GEN_LEG_SIDES = ['L', 'R', 'both'] as const;
export type GenLegSide = (typeof GEN_LEG_SIDES)[number];

export type GenFloorCoord = [number, number];

export interface GenRoutineCount {
  /** `[leftArm, rightArm]` canonical cheer shape labels. */
  pair: [string, string];
  move: GenMove;
  template?: string;
  slot?: string;
  mirrored?: boolean;
  second_half?: string;
  leg?: string;
  leg_side?: GenLegSide | null;
  jump?: boolean;
  travel?: boolean;
  formation?: string;
  /** On travel counts, the step taken, e.g. `step L (side)`, `close R (side)`, `step out (front/back)`. */
  travel_step?: string;
  /** Optional per-member `[x, z]` floor positions in metres for this count (not yet emitted by generate4.py). */
  member_positions?: GenFloorCoord[];
}

export interface GenTravelSlipSummary {
  n_member_travels?: number;
  events?: number;
  median_mps: number;
  p90_mps: number;
  max_mps?: number;
}

export interface GenRoutineReference {
  window: string;
  member: number;
  leg_library_clips?: number;
  travel_library_clips?: number;
  travel_slip?: GenTravelSlipSummary;
  bars?: number[];
}

export interface GenFormationEvent {
  bar: number;
  bar_idx: number;
  /** 1..8 */
  count_in_bar: number;
  /** 0-based flat count index into the generated routine. */
  count_start: number;
  count_end: number;
  n_counts: number;
  kind: string;
  from_formation: string;
  to_formation: string;
  from_x_shift: number;
  to_x_shift: number;
  from_coords: GenFloorCoord[];
  to_coords: GenFloorCoord[];
  member_deltas: GenFloorCoord[];
  med_dist_m: number;
  max_dist_m: number;
}

export interface GenRoutineFormation {
  n_members: number;
  mirrored_pairs: [number, number][];
  center_member: number | null;
  start_formation: string;
  start_coords: GenFloorCoord[];
  events: GenFormationEvent[];
  travel_counts: number[];
  omitted_travel_types?: string[];
  /** Optional per-count member floor coordinates (stripped by current generate4.py). */
  per_count_coords?: GenFloorCoord[][];
}

export interface GenRoutineV1 {
  schema: typeof GEN_ROUTINE_SCHEMA;
  audio: string;
  bars: number[];
  members: number;
  seed: number;
  reference: GenRoutineReference;
  notation: GenRoutineCount[][];
  formation?: GenRoutineFormation;
  /** Optional per-count start times (seconds in preview.mp4), length = bars.length * 8. */
  count_times?: number[];
  /** Optional end time (seconds in preview.mp4) of the final count (next bar's downbeat - preview start). */
  count_end_time?: number;
}

export class GenRoutineParseError extends TypeError {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path || '(root)'}: ${message}`);
    this.name = 'GenRoutineParseError';
    this.path = path;
  }
}

function fail(path: string, message: string): never {
  throw new GenRoutineParseError(path, message);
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
  if (!Number.isFinite(value)) fail(path, 'must be finite');
  return value;
}

function intNum(value: unknown, path: string): number {
  const n = num(value, path);
  if (!Number.isInteger(n)) fail(path, 'must be an integer');
  return n;
}

function nonNegInt(value: unknown, path: string): number {
  const n = intNum(value, path);
  if (n < 0) fail(path, 'must be a non-negative integer');
  return n;
}

function posInt(value: unknown, path: string): number {
  const n = intNum(value, path);
  if (n < 1) fail(path, 'must be an integer >= 1');
  return n;
}

function nonNegNum(value: unknown, path: string): number {
  const n = num(value, path);
  if (n < 0) fail(path, 'must be >= 0');
  return n;
}

function nonEmptyStr(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(path, 'must be a non-empty string');
  return value;
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, `must be a boolean (got ${value === null ? 'null' : typeof value})`);
  return value;
}

function oneOf<T extends string>(value: unknown, tokens: readonly T[], path: string): T {
  if (typeof value !== 'string' || !tokens.includes(value as T)) {
    fail(path, `must be one of ${tokens.join(' | ')} (got ${JSON.stringify(value)})`);
  }
  return value as T;
}

function parseCoord(value: unknown, path: string): GenFloorCoord {
  const a = arr(value, path);
  if (a.length !== 2) fail(path, 'must be [x, z]');
  return [num(a[0], `${path}[0]`), num(a[1], `${path}[1]`)];
}

function parseCoordList(value: unknown, path: string, expectedLen?: number): GenFloorCoord[] {
  const list = arr(value, path).map((pt, i) => parseCoord(pt, `${path}[${i}]`));
  if (expectedLen !== undefined && list.length !== expectedLen) {
    fail(path, `must have ${expectedLen} member coordinates (got ${list.length})`);
  }
  return list;
}

function parseCount(value: unknown, path: string, expectedMembers?: number): GenRoutineCount {
  const o = obj(value, path);
  const rawPair = arr(o.pair, `${path}.pair`);
  if (rawPair.length !== 2) fail(`${path}.pair`, 'must be [leftArm, rightArm]');
  const pair: [string, string] = [
    nonEmptyStr(rawPair[0], `${path}.pair[0]`),
    nonEmptyStr(rawPair[1], `${path}.pair[1]`),
  ];
  const count: GenRoutineCount = {
    pair,
    move: oneOf(o.move, GEN_MOVES, `${path}.move`),
  };
  if (o.template !== undefined) count.template = nonEmptyStr(o.template, `${path}.template`);
  if (o.slot !== undefined) count.slot = nonEmptyStr(o.slot, `${path}.slot`);
  if (o.mirrored !== undefined) count.mirrored = bool(o.mirrored, `${path}.mirrored`);
  if (o.second_half !== undefined) count.second_half = nonEmptyStr(o.second_half, `${path}.second_half`);
  if (o.leg !== undefined) count.leg = nonEmptyStr(o.leg, `${path}.leg`);
  if (o.leg_side !== undefined) {
    count.leg_side = o.leg_side === null ? null : oneOf(o.leg_side, GEN_LEG_SIDES, `${path}.leg_side`);
  }
  if (o.jump !== undefined) count.jump = bool(o.jump, `${path}.jump`);
  if (o.travel !== undefined) count.travel = bool(o.travel, `${path}.travel`);
  if (o.formation !== undefined) count.formation = nonEmptyStr(o.formation, `${path}.formation`);
  if (o.travel_step !== undefined && o.travel_step !== null) count.travel_step = nonEmptyStr(o.travel_step, `${path}.travel_step`);
  if (o.member_positions !== undefined && o.member_positions !== null) {
    count.member_positions = parseCoordList(o.member_positions, `${path}.member_positions`, expectedMembers);
  }
  return count;
}

function parseReference(value: unknown): GenRoutineReference {
  const o = obj(value, 'reference');
  const ref: GenRoutineReference = {
    window: nonEmptyStr(o.window, 'reference.window'),
    member: posInt(o.member, 'reference.member'),
  };
  if (o.leg_library_clips !== undefined) ref.leg_library_clips = nonNegInt(o.leg_library_clips, 'reference.leg_library_clips');
  if (o.travel_library_clips !== undefined) ref.travel_library_clips = nonNegInt(o.travel_library_clips, 'reference.travel_library_clips');
  if (o.travel_slip !== undefined && o.travel_slip !== null) {
    const s = obj(o.travel_slip, 'reference.travel_slip');
    const slip: GenTravelSlipSummary = {
      median_mps: nonNegNum(s.median_mps, 'reference.travel_slip.median_mps'),
      p90_mps: nonNegNum(s.p90_mps, 'reference.travel_slip.p90_mps'),
    };
    if (s.n_member_travels !== undefined) slip.n_member_travels = nonNegInt(s.n_member_travels, 'reference.travel_slip.n_member_travels');
    if (s.events !== undefined) slip.events = nonNegInt(s.events, 'reference.travel_slip.events');
    if (s.max_mps !== undefined) slip.max_mps = nonNegNum(s.max_mps, 'reference.travel_slip.max_mps');
    ref.travel_slip = slip;
  }
  if (o.bars !== undefined) {
    ref.bars = arr(o.bars, 'reference.bars').map((b, i) => nonNegInt(b, `reference.bars[${i}]`));
  }
  return ref;
}

function parseFormationEvent(value: unknown, path: string, nMembers: number): GenFormationEvent {
  const o = obj(value, path);
  const countInBar = intNum(o.count_in_bar, `${path}.count_in_bar`);
  if (countInBar < 1 || countInBar > BAR_COUNTS) fail(`${path}.count_in_bar`, `must be an integer 1..${BAR_COUNTS}`);
  const countStart = nonNegInt(o.count_start, `${path}.count_start`);
  const countEnd = nonNegInt(o.count_end, `${path}.count_end`);
  if (countEnd < countStart) fail(`${path}.count_end`, 'must be >= count_start');
  return {
    bar: nonNegInt(o.bar, `${path}.bar`),
    bar_idx: nonNegInt(o.bar_idx, `${path}.bar_idx`),
    count_in_bar: countInBar,
    count_start: countStart,
    count_end: countEnd,
    n_counts: posInt(o.n_counts, `${path}.n_counts`),
    kind: nonEmptyStr(o.kind, `${path}.kind`),
    from_formation: nonEmptyStr(o.from_formation, `${path}.from_formation`),
    to_formation: nonEmptyStr(o.to_formation, `${path}.to_formation`),
    from_x_shift: num(o.from_x_shift, `${path}.from_x_shift`),
    to_x_shift: num(o.to_x_shift, `${path}.to_x_shift`),
    from_coords: parseCoordList(o.from_coords, `${path}.from_coords`, nMembers),
    to_coords: parseCoordList(o.to_coords, `${path}.to_coords`, nMembers),
    member_deltas: parseCoordList(o.member_deltas, `${path}.member_deltas`, nMembers),
    med_dist_m: nonNegNum(o.med_dist_m, `${path}.med_dist_m`),
    max_dist_m: nonNegNum(o.max_dist_m, `${path}.max_dist_m`),
  };
}

function parseFormation(value: unknown, expectedMembers?: number): GenRoutineFormation {
  const o = obj(value, 'formation');
  const nMembers = posInt(o.n_members, 'formation.n_members');
  if (expectedMembers !== undefined && nMembers !== expectedMembers) {
    fail('formation.n_members', `must match members (${expectedMembers}, got ${nMembers})`);
  }
  const mirroredPairs = arr(o.mirrored_pairs, 'formation.mirrored_pairs').map((item, i): [number, number] => {
    const p = `formation.mirrored_pairs[${i}]`;
    const pair = arr(item, p);
    if (pair.length !== 2) fail(p, 'must be [memberA, memberB]');
    return [posInt(pair[0], `${p}[0]`), posInt(pair[1], `${p}[1]`)];
  });
  const centerMember =
    o.center_member === null || o.center_member === undefined
      ? null
      : posInt(o.center_member, 'formation.center_member');
  const formation: GenRoutineFormation = {
    n_members: nMembers,
    mirrored_pairs: mirroredPairs,
    center_member: centerMember,
    start_formation: nonEmptyStr(o.start_formation, 'formation.start_formation'),
    start_coords: parseCoordList(o.start_coords, 'formation.start_coords', nMembers),
    events: arr(o.events, 'formation.events').map((ev, i) => parseFormationEvent(ev, `formation.events[${i}]`, nMembers)),
    travel_counts: arr(o.travel_counts, 'formation.travel_counts').map((c, i) => nonNegInt(c, `formation.travel_counts[${i}]`)),
  };
  if (o.omitted_travel_types !== undefined && o.omitted_travel_types !== null) {
    formation.omitted_travel_types = arr(o.omitted_travel_types, 'formation.omitted_travel_types').map((t, i) =>
      nonEmptyStr(t, `formation.omitted_travel_types[${i}]`),
    );
  }
  if (o.per_count_coords !== undefined && o.per_count_coords !== null) {
    formation.per_count_coords = arr(o.per_count_coords, 'formation.per_count_coords').map((frame, i) =>
      parseCoordList(frame, `formation.per_count_coords[${i}]`, nMembers),
    );
  }
  return formation;
}

/**
 * Validates an unknown JSON payload from `generate4.py` (or a previously normalized `kc-gen-routine-v1` object).
 * Raw `generate4.py` output omits `schema`; when present, `schema` must equal `'kc-gen-routine-v1'`.
 * Throws {@link GenRoutineParseError} with a JSON path on invalid data.
 */
export function parseGenRoutineV1(input: unknown): GenRoutineV1 {
  const o = obj(input, '');
  if (o.schema !== undefined && o.schema !== GEN_ROUTINE_SCHEMA) {
    fail('schema', `expected ${JSON.stringify(GEN_ROUTINE_SCHEMA)}, got ${JSON.stringify(o.schema)}`);
  }
  const audio = nonEmptyStr(o.audio, 'audio');
  const rawBars = arr(o.bars, 'bars');
  if (rawBars.length === 0) fail('bars', 'must contain at least one bar');
  const bars = rawBars.map((b, i) => nonNegInt(b, `bars[${i}]`));
  const seed = intNum(o.seed, 'seed');

  let formation: GenRoutineFormation | undefined;
  let members: number;
  if (o.members !== undefined) {
    members = posInt(o.members, 'members');
    if (o.formation !== undefined && o.formation !== null) {
      formation = parseFormation(o.formation, members);
    }
  } else if (o.formation !== undefined && o.formation !== null) {
    formation = parseFormation(o.formation);
    members = formation.n_members;
  } else {
    fail('members', 'must be an integer >= 1');
  }

  const rawNotation = arr(o.notation, 'notation');
  if (rawNotation.length !== bars.length) {
    fail('notation', `must have ${bars.length} bars to match bars[] (got ${rawNotation.length})`);
  }
  const notation = rawNotation.map((rawBar, bi) => {
    const bp = `notation[${bi}]`;
    const counts = arr(rawBar, bp);
    if (counts.length !== BAR_COUNTS) {
      fail(bp, `must have ${BAR_COUNTS} counts (got ${counts.length})`);
    }
    return counts.map((c, ci) => parseCount(c, `${bp}[${ci}]`, members));
  });

  const out: GenRoutineV1 = {
    schema: GEN_ROUTINE_SCHEMA,
    audio,
    bars,
    members,
    seed,
    reference: parseReference(o.reference),
    notation,
  };
  if (formation) out.formation = formation;
  if (o.count_times !== undefined && o.count_times !== null) {
    const rawTimes = arr(o.count_times, 'count_times');
    const expected = bars.length * BAR_COUNTS;
    if (rawTimes.length !== expected) {
      fail('count_times', `must have ${expected} entries to match notation (got ${rawTimes.length})`);
    }
    const times = rawTimes.map((t, i) => nonNegNum(t, `count_times[${i}]`));
    for (let i = 1; i < times.length; i++) {
      if (times[i] < times[i - 1]) fail(`count_times[${i}]`, 'must be non-decreasing');
    }
    out.count_times = times;
  }
  if (o.count_end_time !== undefined && o.count_end_time !== null) {
    const endTime = nonNegNum(o.count_end_time, 'count_end_time');
    if (out.count_times && out.count_times.length > 0 && endTime < out.count_times[out.count_times.length - 1]) {
      fail('count_end_time', 'must be >= last count_times entry');
    }
    out.count_end_time = endTime;
  }
  return out;
}
