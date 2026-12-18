/**
 * `kc-sheet-v1`: part-aware 8-count cheer sheet exported by `services/posebench/sheet_export.py`
 * and consumed by `apps/studio-web` (`GET /api/library/[clipId]/sheet`). See docs/rebuild/CONTRACT.md.
 *
 * Conventions: `t` in seconds of the source video; `box` normalised 0..1 (`[x0, y0, x1, y1]`);
 * arm shapes use the English labels of `cheer_canon.VOCAB` (`"moving"` = transit). Missing values are `null`, never NaN.
 */

export const SHEET_SCHEMA = 'kc-sheet-v1' as const;

export const SHEET_SHAPES = [
  'up',
  'high diagonal out',
  'T side',
  'low diagonal out',
  'down',
  'front high',
  'front',
  'front low',
  'across high',
  'across',
  'across low',
  'hand on hip',
  'hand on opposite shoulder',
  'hand at neck',
  'hand beside own ear / back of head',
  'hand beside opposite ear / back of head',
  'over face',
  'fist at chest',
  'moving',
] as const;

export type SheetShape = (typeof SHEET_SHAPES)[number] | (string & {});

export const SHEET_RELATIONS = ['match', 'near', 'off'] as const;
export type SheetRelation = (typeof SHEET_RELATIONS)[number];

export const SHEET_LEGS = [
  'stand',
  'kneel',
  'squat',
  'lunge',
  'heel kick L',
  'heel kick R',
  'jump',
  'moving',
  'unknown',
] as const;
export type SheetLeg = (typeof SHEET_LEGS)[number];

export const SHEET_LEG_GRADES = ['match', 'off', 'level', 'none'] as const;
export type SheetLegGrade = (typeof SHEET_LEG_GRADES)[number];

export const SHEET_COUNT_PHASES = ['entrance', 'exit'] as const;
export type SheetCountPhase = (typeof SHEET_COUNT_PHASES)[number];

export const PART_RELATION_KINDS = ['different', 'canon', 'mirror'] as const;
export type PartRelationKind = (typeof PART_RELATION_KINDS)[number];

export const FORMATION_VERDICTS = ['symmetric', 'broken', 'asymmetric', 'unknown'] as const;
export type FormationVerdict = (typeof FORMATION_VERDICTS)[number];

export const FORMATION_AXES = ['x', 'y', 'unpaired'] as const;
export type FormationAxis = (typeof FORMATION_AXES)[number];

export const FORMATION_DIRECTIONS = ['left', 'right', 'front', 'back'] as const;
export type FormationDirection = (typeof FORMATION_DIRECTIONS)[number];

export const SHEET_WAVE_DIRECTIONS = ['left_to_right', 'right_to_left'] as const;
export type SheetWaveDirection = (typeof SHEET_WAVE_DIRECTIONS)[number];

export interface SheetVideo {
  width: number;
  height: number;
}

export interface SheetCell {
  L: SheetShape | null;
  R: SheetShape | null;
  refL: SheetShape | null;
  refR: SheetShape | null;
  relL: SheetRelation | null;
  relR: SheetRelation | null;
  /** Normalised `[x0, y0, x1, y1]` in `0..1` around the member's 2D keypoints (padded 15%), or `null` if missing. */
  box: [number, number, number, number] | null;
  /** Present and `true` when `L` was filled from 2D keypoints because 3D was unobserved at this count. */
  inferL?: boolean;
  /** Present and `true` when `R` was filled from 2D keypoints because 3D was unobserved at this count. */
  inferR?: boolean;
  /** Optional coarse leg class detected for this member at this count. */
  leg?: SheetLeg | null;
  /** Optional expected coarse leg class for this member's part at this count. */
  refLeg?: SheetLeg | null;
  /** Optional conservative leg grade (`'match'` | `'off'` | `'level'` | `'none'`) relative to `refLeg`. */
  legGrade?: SheetLegGrade | null;
}

export interface SheetCount {
  /** Seconds in the source video. */
  t: number;
  bar: number;
  /** 1..8 */
  count: number;
  /** Present when this count falls in an auto-detected entrance or exit segment (excluded from grading). */
  phase?: SheetCountPhase;
  cells: Record<string, SheetCell>;
}

export interface SheetTrim {
  startSec: number;
  endSec: number;
}

export interface SheetPartRelation {
  kind: PartRelationKind;
  share?: number;
  counts_later?: number;
}

export interface SheetBarParts {
  parts: string[][];
  relations: SheetPartRelation[];
}

export interface SheetFormationOffender {
  member: string;
  partner: string | null;
  axis: FormationAxis;
  /** Direction of the offset from the audience's view (`left`/`right` along x, `front`/`back` along y). */
  direction: FormationDirection;
  metres: number;
  ambiguous: boolean;
}

export interface SheetBarFormation {
  verdict: FormationVerdict;
  moving: boolean;
  /** Depth-clustered rows (front-to-back), each listing member IDs left-to-right. */
  rows: string[][];
  /** Estimated formation symmetry centre line in stage metres. */
  centreX: number;
  /** Per-member ground-contact floor positions `[x, y]` in stage metres (rounded to 2 decimals). */
  positions: Record<string, [number, number]>;
  /** Present when `verdict === 'broken'` (only emitted when not moving, nobody missing, offset >= 0.4 m). */
  worstOffender?: SheetFormationOffender;
}

export interface SheetWave {
  bar: number;
  direction: SheetWaveDirection;
  /** Signed even delay step between adjacent dancers in beats (+ = left to right, - = right to left). */
  stepBeats: number;
  /** Participating member IDs ordered left to right as seen on screen. */
  order: string[];
  /** Per-member delay error relative to the even step in beats (+ = late, - = early). */
  offBeats: Record<string, number>;
}

export interface SheetMemberSummary {
  judged: number;
  match: number;
  matchOrNear: number;
  /** Optional count of arm cells downgraded from "off" to unjudged ("unsure") due to competing local 3D evidence. */
  unsure?: number;
}

export interface SheetMemberEntry {
  id: string;
  roleExempt?: boolean;
}

export type SheetMemberInput = string | SheetMemberEntry;

export interface KcSheetV1 {
  schema: typeof SHEET_SCHEMA;
  window: string;
  /** Optional posebench `cheer_canon.CANON_VERSION` used to generate this sheet (cache freshness check). */
  canonVersion?: number;
  fps: number;
  refMember: string | null;
  video: SheetVideo;
  members: string[];
  /** Optional list of role-exempt member IDs (not graded; parsed from `members[]` `{ id, roleExempt: true }` entries). */
  roleExempt?: string[];
  counts: SheetCount[];
  parts: Record<string, SheetBarParts>;
  /** Optional per-bar floor formation symmetry & member floor positions, keyed by bar number. */
  formation?: Record<string, SheetBarFormation>;
  /** Optional 8-count bars detected as waves (파도타기) by `wave.py`. */
  waves?: SheetWave[];
  /** Optional seconds trimmed at start/end for entrance/exit segments. */
  trim?: SheetTrim;
  summary: Record<string, SheetMemberSummary>;
}

export function isRoleExemptMember(sheet: Pick<KcSheetV1, 'roleExempt'>, member: string): boolean {
  return Boolean(sheet.roleExempt?.includes(member));
}

export function gradedMembers(sheet: Pick<KcSheetV1, 'members' | 'roleExempt'>): string[] {
  const ex = sheet.roleExempt;
  return ex?.length ? sheet.members.filter((m) => !ex.includes(m)) : sheet.members;
}

export class SheetParseError extends TypeError {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path || '(root)'}: ${message}`);
    this.name = 'SheetParseError';
    this.path = path;
  }
}

function fail(path: string, message: string): never {
  throw new SheetParseError(path, message);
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

function unitNum(value: unknown, path: string): number {
  const n = num(value, path);
  if (n < 0 || n > 1) fail(path, 'must be in 0..1');
  return n;
}

function nonNegInt(value: unknown, path: string): number {
  const n = num(value, path);
  if (!Number.isInteger(n) || n < 0) fail(path, 'must be a non-negative integer');
  return n;
}

function nonEmptyStr(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(path, 'must be a non-empty string');
  return value;
}

function nullableShape(value: unknown, path: string): SheetShape | null {
  if (value === null || value === undefined) return null;
  return nonEmptyStr(value, path);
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

function parseBox(value: unknown, path: string): [number, number, number, number] | null {
  if (value === null || value === undefined) return null;
  const a = arr(value, path);
  if (a.length !== 4) fail(path, 'must be [x0, y0, x1, y1]');
  const x0 = unitNum(a[0], `${path}[0]`);
  const y0 = unitNum(a[1], `${path}[1]`);
  const x1 = unitNum(a[2], `${path}[2]`);
  const y1 = unitNum(a[3], `${path}[3]`);
  if (x1 < x0 || y1 < y0) fail(path, 'must satisfy x0 <= x1 and y0 <= y1');
  return [x0, y0, x1, y1];
}

function optionalBool(value: unknown, path: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') fail(path, `must be a boolean (got ${value === null ? 'null' : typeof value})`);
  return value;
}

function parseCell(value: unknown, path: string): SheetCell {
  const o = obj(value, path);
  const cell: SheetCell = {
    L: nullableShape(o.L, `${path}.L`),
    R: nullableShape(o.R, `${path}.R`),
    refL: nullableShape(o.refL, `${path}.refL`),
    refR: nullableShape(o.refR, `${path}.refR`),
    relL: nullableOneOf(o.relL, SHEET_RELATIONS, `${path}.relL`),
    relR: nullableOneOf(o.relR, SHEET_RELATIONS, `${path}.relR`),
    box: parseBox(o.box, `${path}.box`),
  };
  const inferL = optionalBool(o.inferL, `${path}.inferL`);
  const inferR = optionalBool(o.inferR, `${path}.inferR`);
  if (inferL !== undefined) cell.inferL = inferL;
  if (inferR !== undefined) cell.inferR = inferR;
  if (o.leg !== undefined) cell.leg = nullableOneOf(o.leg, SHEET_LEGS, `${path}.leg`);
  if (o.refLeg !== undefined) cell.refLeg = nullableOneOf(o.refLeg, SHEET_LEGS, `${path}.refLeg`);
  if (o.legGrade !== undefined) cell.legGrade = nullableOneOf(o.legGrade, SHEET_LEG_GRADES, `${path}.legGrade`);
  return cell;
}

function clearCellGrades(cell: SheetCell, clearRefs: boolean): void {
  cell.relL = null;
  cell.relR = null;
  if (clearRefs) {
    cell.refL = null;
    cell.refR = null;
  }
  if (cell.refLeg !== undefined) cell.refLeg = null;
  if (cell.legGrade !== undefined) cell.legGrade = 'none';
}

function parseCounts(value: unknown, memberIds: Set<string>, exemptIds: Set<string>): SheetCount[] {
  let prevT = -Infinity;
  return arr(value, 'counts').map((item, i): SheetCount => {
    const p = `counts[${i}]`;
    const c = obj(item, p);
    const t = num(c.t, `${p}.t`);
    if (t < prevT) fail(`${p}.t`, 'counts must be sorted by time');
    prevT = t;
    const bar = nonNegInt(c.bar, `${p}.bar`);
    const count = num(c.count, `${p}.count`);
    if (!Number.isInteger(count) || count < 1 || count > 8) fail(`${p}.count`, 'must be an integer 1..8');
    const cellsRaw = obj(c.cells, `${p}.cells`);
    const cells: Record<string, SheetCell> = {};
    for (const [id, rawCell] of Object.entries(cellsRaw)) {
      if (!memberIds.has(id)) fail(`${p}.cells.${id}`, 'unknown member id');
      const cell = parseCell(rawCell, `${p}.cells.${id}`);
      if (exemptIds.has(id)) clearCellGrades(cell, true);
      cells[id] = cell;
    }
    const entry: SheetCount = { t, bar, count, cells };
    if (c.phase !== undefined && c.phase !== null) {
      entry.phase = oneOf(c.phase, SHEET_COUNT_PHASES, `${p}.phase`);
      // Entrance/exit counts are excluded from grading; drop any stray relation or leg grade labels.
      for (const cell of Object.values(entry.cells)) {
        clearCellGrades(cell, false);
      }
    }
    return entry;
  });
}

function parseParts(value: unknown, memberIds: Set<string>): Record<string, SheetBarParts> {
  const o = obj(value, 'parts');
  const out: Record<string, SheetBarParts> = {};
  for (const [barKey, rawBar] of Object.entries(o)) {
    const p = `parts[${JSON.stringify(barKey)}]`;
    if (!barKey) fail(p, 'bar key must not be empty');
    const b = obj(rawBar, p);
    const parts = arr(b.parts, `${p}.parts`).map((group, gi) =>
      arr(group, `${p}.parts[${gi}]`).map((id, mi) => {
        const m = nonEmptyStr(id, `${p}.parts[${gi}][${mi}]`);
        if (!memberIds.has(m)) fail(`${p}.parts[${gi}][${mi}]`, 'unknown member id');
        return m;
      }),
    );
    const relations = arr(b.relations, `${p}.relations`).map((rel, ri): SheetPartRelation => {
      const rp = `${p}.relations[${ri}]`;
      const r = obj(rel, rp);
      const entry: SheetPartRelation = {
        kind: oneOf(r.kind, PART_RELATION_KINDS, `${rp}.kind`),
      };
      if (r.share !== undefined && r.share !== null) {
        entry.share = unitNum(r.share, `${rp}.share`);
      }
      if (r.counts_later !== undefined && r.counts_later !== null) {
        const cl = num(r.counts_later, `${rp}.counts_later`);
        if (!Number.isInteger(cl)) fail(`${rp}.counts_later`, 'must be an integer');
        entry.counts_later = cl;
      }
      return entry;
    });
    out[barKey] = { parts, relations };
  }
  return out;
}

function parseFormationOffender(value: unknown, path: string, memberIds: Set<string>): SheetFormationOffender {
  const o = obj(value, path);
  const member = nonEmptyStr(o.member, `${path}.member`);
  if (!memberIds.has(member)) fail(`${path}.member`, 'unknown member id');
  const partner = o.partner === null || o.partner === undefined ? null : nonEmptyStr(o.partner, `${path}.partner`);
  if (partner !== null && !memberIds.has(partner)) fail(`${path}.partner`, 'unknown member id');
  const axis = oneOf(o.axis, FORMATION_AXES, `${path}.axis`);
  const direction = oneOf(o.direction, FORMATION_DIRECTIONS, `${path}.direction`);
  const metres = posNum(o.metres, `${path}.metres`);
  if (typeof o.ambiguous !== 'boolean') {
    fail(`${path}.ambiguous`, `must be a boolean (got ${o.ambiguous === null ? 'null' : typeof o.ambiguous})`);
  }
  return { member, partner, axis, direction, metres, ambiguous: o.ambiguous };
}

function parseFormation(value: unknown, memberIds: Set<string>): Record<string, SheetBarFormation> {
  const o = obj(value, 'formation');
  const out: Record<string, SheetBarFormation> = {};
  for (const [barKey, rawBar] of Object.entries(o)) {
    const p = `formation[${JSON.stringify(barKey)}]`;
    if (!barKey) fail(p, 'bar key must not be empty');
    const b = obj(rawBar, p);
    const verdict = oneOf(b.verdict, FORMATION_VERDICTS, `${p}.verdict`);
    if (typeof b.moving !== 'boolean') {
      fail(`${p}.moving`, `must be a boolean (got ${b.moving === null ? 'null' : typeof b.moving})`);
    }
    const rows = arr(b.rows, `${p}.rows`).map((row, ri) =>
      arr(row, `${p}.rows[${ri}]`).map((id, mi) => {
        const m = nonEmptyStr(id, `${p}.rows[${ri}][${mi}]`);
        if (!memberIds.has(m)) fail(`${p}.rows[${ri}][${mi}]`, 'unknown member id');
        return m;
      }),
    );
    const centreX = num(b.centreX, `${p}.centreX`);
    const posRaw = obj(b.positions, `${p}.positions`);
    const positions: Record<string, [number, number]> = {};
    for (const [id, rawPos] of Object.entries(posRaw)) {
      const pp = `${p}.positions.${id}`;
      if (!memberIds.has(id)) fail(pp, 'unknown member id');
      const coords = arr(rawPos, pp);
      if (coords.length !== 2) fail(pp, 'must be [x, y] in metres');
      positions[id] = [num(coords[0], `${pp}[0]`), num(coords[1], `${pp}[1]`)];
    }
    const entry: SheetBarFormation = {
      verdict,
      moving: b.moving,
      rows,
      centreX,
      positions,
    };
    if (b.worstOffender !== undefined && b.worstOffender !== null) {
      entry.worstOffender = parseFormationOffender(b.worstOffender, `${p}.worstOffender`, memberIds);
    } else if (verdict === 'broken') {
      fail(`${p}.worstOffender`, 'required when verdict is "broken"');
    }
    out[barKey] = entry;
  }
  return out;
}

function parseWaves(
  value: unknown,
  memberIds: Set<string>,
  exemptIds: Set<string>,
  counts: SheetCount[],
): SheetWave[] {
  const countBars = new Set<number>();
  const edgeBars = new Set<number>();
  for (const c of counts) {
    countBars.add(c.bar);
    if (c.phase === 'entrance' || c.phase === 'exit') edgeBars.add(c.bar);
  }
  const seenBars = new Set<number>();
  return arr(value, 'waves').map((item, i): SheetWave => {
    const p = `waves[${i}]`;
    const w = obj(item, p);
    const bar = nonNegInt(w.bar, `${p}.bar`);
    if (seenBars.has(bar)) fail(`${p}.bar`, `duplicate wave bar ${bar}`);
    if (!countBars.has(bar)) fail(`${p}.bar`, `wave bar ${bar} is not present in counts`);
    if (edgeBars.has(bar)) fail(`${p}.bar`, `wave bar ${bar} is an entrance/exit bar`);
    seenBars.add(bar);
    const direction = oneOf(w.direction, SHEET_WAVE_DIRECTIONS, `${p}.direction`);
    const stepBeats = num(w.stepBeats, `${p}.stepBeats`);
    if (stepBeats === 0) fail(`${p}.stepBeats`, 'must be non-zero');
    if (direction === 'left_to_right' && stepBeats < 0) fail(`${p}.stepBeats`, 'must be > 0 for left_to_right');
    if (direction === 'right_to_left' && stepBeats > 0) fail(`${p}.stepBeats`, 'must be < 0 for right_to_left');
    const orderRaw = arr(w.order, `${p}.order`);
    if (orderRaw.length < 3) fail(`${p}.order`, 'must list at least 3 members');
    const orderSet = new Set<string>();
    const order = orderRaw.map((id, mi) => {
      const m = nonEmptyStr(id, `${p}.order[${mi}]`);
      if (!memberIds.has(m)) fail(`${p}.order[${mi}]`, 'unknown member id');
      if (exemptIds.has(m)) fail(`${p}.order[${mi}]`, `role-exempt member ${JSON.stringify(m)} cannot be in wave order`);
      if (orderSet.has(m)) fail(`${p}.order[${mi}]`, `duplicate member id ${JSON.stringify(m)}`);
      orderSet.add(m);
      return m;
    });
    const offRaw = obj(w.offBeats, `${p}.offBeats`);
    const offBeats: Record<string, number> = {};
    for (const [id, rawVal] of Object.entries(offRaw)) {
      const op = `${p}.offBeats.${id}`;
      if (!memberIds.has(id)) fail(op, 'unknown member id');
      if (!orderSet.has(id)) fail(op, 'member not in wave order');
      offBeats[id] = num(rawVal, op);
    }
    for (const m of order) {
      if (!(m in offBeats)) fail(`${p}.offBeats`, `missing offBeats entry for member ${JSON.stringify(m)}`);
    }
    return { bar, direction, stepBeats, order, offBeats };
  });
}

function parseSummary(
  value: unknown,
  memberIds: Set<string>,
  exemptIds: Set<string>,
): Record<string, SheetMemberSummary> {
  const o = obj(value, 'summary');
  const out: Record<string, SheetMemberSummary> = {};
  for (const [id, raw] of Object.entries(o)) {
    const p = `summary.${id}`;
    if (!memberIds.has(id)) fail(p, 'unknown member id');
    const s = obj(raw, p);
    const parsed: SheetMemberSummary = {
      judged: nonNegInt(s.judged, `${p}.judged`),
      match: unitNum(s.match, `${p}.match`),
      matchOrNear: unitNum(s.matchOrNear, `${p}.matchOrNear`),
    };
    if (s.unsure !== undefined) {
      parsed.unsure = nonNegInt(s.unsure, `${p}.unsure`);
    }
    if (!exemptIds.has(id) && parsed.judged > 0) out[id] = parsed;
  }
  return out;
}

/** Validates an unknown value as `kc-sheet-v1`; throws {@link SheetParseError} with a JSON path. */
export function parseKcSheetV1(input: unknown): KcSheetV1 {
  const o = obj(input, '');
  if (o.schema !== SHEET_SCHEMA) {
    fail('schema', `expected ${JSON.stringify(SHEET_SCHEMA)}, got ${JSON.stringify(o.schema)}`);
  }
  const windowId = nonEmptyStr(o.window, 'window');
  const fps = posNum(o.fps, 'fps');
  const videoRaw = obj(o.video, 'video');
  const video: SheetVideo = {
    width: posNum(videoRaw.width, 'video.width'),
    height: posNum(videoRaw.height, 'video.height'),
  };
  const membersRaw = arr(o.members, 'members');
  if (membersRaw.length === 0) fail('members', 'must list at least one member');
  const members: string[] = [];
  const memberIds = new Set<string>();
  const exemptIds = new Set<string>();
  membersRaw.forEach((item, i) => {
    const p = `members[${i}]`;
    let id: string;
    let isExempt = false;
    if (typeof item === 'string') {
      id = nonEmptyStr(item, p);
    } else if (isRecord(item)) {
      id = nonEmptyStr(item.id, `${p}.id`);
      isExempt = optionalBool(item.roleExempt, `${p}.roleExempt`) === true;
    } else {
      fail(p, 'must be a non-empty string or { id, roleExempt? }');
    }
    if (memberIds.has(id)) fail(p, `duplicate member id ${JSON.stringify(id)}`);
    memberIds.add(id);
    members.push(id);
    if (isExempt) exemptIds.add(id);
  });
  if (o.roleExempt !== undefined) {
    const seen = new Set<string>();
    arr(o.roleExempt, 'roleExempt').forEach((item, i) => {
      const p = `roleExempt[${i}]`;
      const id = nonEmptyStr(item, p);
      if (!memberIds.has(id)) fail(p, `unknown member id ${JSON.stringify(id)}`);
      if (seen.has(id)) fail(p, `duplicate member id ${JSON.stringify(id)}`);
      seen.add(id);
      exemptIds.add(id);
    });
  }
  const refMember = o.refMember === null || o.refMember === undefined ? null : nonEmptyStr(o.refMember, 'refMember');
  if (refMember !== null && !memberIds.has(refMember)) {
    fail('refMember', `unknown member id ${JSON.stringify(refMember)}`);
  }
  if (refMember !== null && exemptIds.has(refMember)) {
    fail('refMember', `role-exempt member ${JSON.stringify(refMember)} cannot be refMember`);
  }
  const sheet: KcSheetV1 = {
    schema: SHEET_SCHEMA,
    window: windowId,
    fps,
    refMember,
    video,
    members,
    counts: parseCounts(o.counts, memberIds, exemptIds),
    parts: parseParts(o.parts, memberIds),
    summary: parseSummary(o.summary, memberIds, exemptIds),
  };
  if (o.canonVersion !== undefined && o.canonVersion !== null) {
    const cv = nonNegInt(o.canonVersion, 'canonVersion');
    if (cv < 1) fail('canonVersion', 'must be a positive integer');
    sheet.canonVersion = cv;
  }
  if (exemptIds.size > 0) {
    sheet.roleExempt = members.filter((id) => exemptIds.has(id));
  }
  if (o.formation !== undefined) {
    sheet.formation = parseFormation(o.formation, memberIds);
  }
  if (o.waves !== undefined) {
    sheet.waves = parseWaves(o.waves, memberIds, exemptIds, sheet.counts);
  }
  if (o.trim !== undefined && o.trim !== null) {
    const tr = obj(o.trim, 'trim');
    const startSec = num(tr.startSec, 'trim.startSec');
    const endSec = num(tr.endSec, 'trim.endSec');
    if (startSec < 0) fail('trim.startSec', 'must be >= 0');
    if (endSec < 0) fail('trim.endSec', 'must be >= 0');
    sheet.trim = { startSec, endSec };
  }
  return sheet;
}
