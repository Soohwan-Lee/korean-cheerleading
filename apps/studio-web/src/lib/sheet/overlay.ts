/**
 * Parsers and binary decoder for `kc-overlay-v1` (`overlay.json` + `overlay.bin`) and
 * `kc-crops-v1` (`crops.json` + `crops/bar-<n>.jpg`), exported by `services/posebench/overlay_export.py`.
 *
 * Binary layout (`overlay.bin`):
 *   C-order little-endian int16 of shape `(frames, members, joints, 2)`.
 *   Valid coordinates are normalised image positions scaled to `0..scale` (default 30000);
 *   missing or occluded joints are encoded as `missing` (default -1) on both axes.
 */

export const OVERLAY_SCHEMA = 'kc-overlay-v1' as const;
export const CROPS_SCHEMA = 'kc-crops-v1' as const;
export const OVERLAY_SCALE = 30000;
export const OVERLAY_MISSING = -1;

export const OVERLAY_JOINTS = [
  'nose',
  'l_shoulder',
  'r_shoulder',
  'l_elbow',
  'r_elbow',
  'l_wrist',
  'r_wrist',
  'l_middle_tip',
  'r_middle_tip',
  'l_hip',
  'r_hip',
  'l_knee',
  'r_knee',
  'l_ankle',
  'r_ankle',
  'l_heel',
  'r_heel',
  'l_big_toe',
  'r_big_toe',
] as const;

export type OverlayJointName = (typeof OVERLAY_JOINTS)[number] | (string & {});

/** Normalised `[x, y]` in `0..1` of video width/height, or `null` when missing/occluded. */
export type OverlayPoint = [number, number] | null;

export interface OverlayVideo {
  width: number;
  height: number;
}

export interface OverlayHeader {
  schema: typeof OVERLAY_SCHEMA;
  window: string;
  fps: number;
  frames: number;
  /** Video time (seconds in the full source video) of frame 0. */
  t0: number;
  video: OverlayVideo;
  /** Member numbers in sheet order (e.g. `['1', '2', ...]`). */
  members: string[];
  /** Joint names in binary channel order. */
  joints: OverlayJointName[];
  /** Normalisation ceiling in int16 units (default 30000). */
  scale: number;
  /** Sentinel value for missing/occluded coordinates (default -1). */
  missing: number;
  /** Optional pose model identifier. */
  source?: string;
}

export interface DecodedOverlay {
  readonly header: OverlayHeader;
  readonly frames: number;
  readonly members: readonly string[];
  readonly joints: readonly OverlayJointName[];
  /** O(1) lookup of member index in `members`, or `-1` if absent. */
  memberIndex(memberId: string): number;
  /** O(1) lookup of joint index in `joints`, or `-1` if absent. */
  jointIndex(jointName: string): number;
  /** Video time (seconds in the full video) of frame `fi`. */
  frameTime(fi: number): number;
  /** Nearest frame index for video time `t` (seconds), or `-1` when outside the overlay span. */
  frameIndexAt(t: number): number;
  /** One normalised joint `[x, y]` in `0..1`, or `null` if missing/occluded or out of range. */
  joint(fi: number, memberIdx: number, jointIdx: number): OverlayPoint;
  /** All joints for one member at frame `fi`, or `null` if `fi` or `memberIdx` is out of range. */
  memberFrame(fi: number, memberIdx: number): OverlayPoint[] | null;
  /** All members' joints (`members.length` x `joints.length`) at frame `fi`, or `null` if `fi` is out of range. */
  frame(fi: number): OverlayPoint[][] | null;
  /** Convenience lookup at video time `t` (seconds); returns `null` if outside the overlay span. */
  atTime(t: number): { fi: number; members: OverlayPoint[][] } | null;
}

export interface CropsBar {
  /** Sprite filename under `crops/`, e.g. `bar-1.jpg`. */
  file: string;
  /** Overlay frame index used for each count column 1..cols, or `null` when that count is absent. */
  frames: (number | null)[];
  /** Source video timestamp (seconds) for each count column 1..cols, or `null` when absent. */
  times?: (number | null)[];
  /** 0-based `[row, col]` coordinates of empty cells in this sprite. */
  empty: [number, number][];
}

export interface CropsManifest {
  schema: typeof CROPS_SCHEMA;
  window: string;
  cell: { width: number; height: number };
  cols: number;
  /** Member numbers in sheet order (row 0 = `rows[0]`, ...). */
  rows: string[];
  refMember: string | null;
  /** Keyed by bar number as string (e.g. `"0"`, `"1"`, ...). */
  bars: Record<string, CropsBar>;
}

export interface CropRect {
  file: string;
  x: number;
  y: number;
  width: number;
  height: number;
  frame: number | null;
}

export class OverlayParseError extends TypeError {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path || '(root)'}: ${message}`);
    this.name = 'OverlayParseError';
    this.path = path;
  }
}

function fail(path: string, message: string): never {
  throw new OverlayParseError(path, message);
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

function posNum(value: unknown, path: string): number {
  const n = num(value, path);
  if (n <= 0) fail(path, 'must be > 0');
  return n;
}

function nonNegInt(value: unknown, path: string): number {
  const n = num(value, path);
  if (!Number.isInteger(n) || n < 0) fail(path, 'must be a non-negative integer');
  return n;
}

function posInt(value: unknown, path: string): number {
  const n = num(value, path);
  if (!Number.isInteger(n) || n <= 0) fail(path, 'must be a positive integer');
  return n;
}

function nonEmptyStr(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(path, 'must be a non-empty string');
  return value;
}

function uniqueStrings(value: unknown, path: string): string[] {
  const items = arr(value, path);
  if (items.length === 0) fail(path, 'must not be empty');
  const out: string[] = [];
  const seen = new Set<string>();
  items.forEach((item, i) => {
    const s = nonEmptyStr(item, `${path}[${i}]`);
    if (seen.has(s)) fail(`${path}[${i}]`, `duplicate entry ${JSON.stringify(s)}`);
    seen.add(s);
    out.push(s);
  });
  return out;
}

/** Validates an unknown value as a `kc-overlay-v1` header; throws {@link OverlayParseError} with a JSON path. */
export function parseOverlayHeader(input: unknown): OverlayHeader {
  const o = obj(input, '');
  if (o.schema !== OVERLAY_SCHEMA) {
    fail('schema', `expected ${JSON.stringify(OVERLAY_SCHEMA)}, got ${JSON.stringify(o.schema)}`);
  }
  const windowId = nonEmptyStr(o.window, 'window');
  const fps = posNum(o.fps, 'fps');
  const frames = nonNegInt(o.frames, 'frames');
  const t0 = num(o.t0, 't0');
  const videoRaw = obj(o.video, 'video');
  const video: OverlayVideo = {
    width: posNum(videoRaw.width, 'video.width'),
    height: posNum(videoRaw.height, 'video.height'),
  };
  const members = uniqueStrings(o.members, 'members');
  const joints = uniqueStrings(o.joints, 'joints');
  const scale = o.scale === undefined ? OVERLAY_SCALE : posInt(o.scale, 'scale');
  if (scale > 32767) fail('scale', 'must fit in signed int16 (<= 32767)');
  const missing = o.missing === undefined ? OVERLAY_MISSING : num(o.missing, 'missing');
  if (!Number.isInteger(missing) || missing >= 0 || missing < -32768) {
    fail('missing', 'must be a negative int16 sentinel (e.g. -1)');
  }
  const header: OverlayHeader = {
    schema: OVERLAY_SCHEMA,
    window: windowId,
    fps,
    frames,
    t0,
    video,
    members,
    joints,
    scale,
    missing,
  };
  if (o.source !== undefined) {
    header.source = nonEmptyStr(o.source, 'source');
  }
  return header;
}

/** Expected byte size of `overlay.bin` for a given header. */
export function overlayByteLength(header: Pick<OverlayHeader, 'frames' | 'members' | 'joints'>): number {
  return header.frames * header.members.length * header.joints.length * 4;
}

/**
 * Wraps an `overlay.bin` binary payload (little-endian int16, `frames x members x joints x 2`)
 * in a fast per-frame accessor validated against `header`.
 */
export function decodeOverlay(buf: ArrayBuffer | ArrayBufferView, header: OverlayHeader): DecodedOverlay {
  const view =
    buf instanceof ArrayBuffer
      ? new DataView(buf)
      : new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const nFrames = header.frames;
  const nMembers = header.members.length;
  const nJoints = header.joints.length;
  const expected = nFrames * nMembers * nJoints * 4;
  if (view.byteLength !== expected) {
    fail('buffer', `expected ${expected} bytes (${nFrames}x${nMembers}x${nJoints}x2 int16), got ${view.byteLength}`);
  }

  const invScale = 1 / header.scale;
  const missing = header.missing;
  const strideMember = nJoints * 4;
  const strideFrame = nMembers * strideMember;
  const memberMap = new Map<string, number>(header.members.map((m, i) => [m, i]));
  const jointMap = new Map<string, number>(header.joints.map((j, i) => [j, i]));

  const readJoint = (fi: number, m: number, j: number): OverlayPoint => {
    if (fi < 0 || fi >= nFrames || m < 0 || m >= nMembers || j < 0 || j >= nJoints) return null;
    const off = fi * strideFrame + m * strideMember + j * 4;
    const qx = view.getInt16(off, true);
    const qy = view.getInt16(off + 2, true);
    if (qx < 0 || qy < 0 || qx === missing || qy === missing) return null;
    return [qx * invScale, qy * invScale];
  };

  const readMemberFrame = (fi: number, m: number): OverlayPoint[] | null => {
    if (fi < 0 || fi >= nFrames || m < 0 || m >= nMembers) return null;
    const out: OverlayPoint[] = new Array(nJoints);
    const base = fi * strideFrame + m * strideMember;
    for (let j = 0; j < nJoints; j++) {
      const off = base + j * 4;
      const qx = view.getInt16(off, true);
      const qy = view.getInt16(off + 2, true);
      out[j] = qx < 0 || qy < 0 || qx === missing || qy === missing ? null : [qx * invScale, qy * invScale];
    }
    return out;
  };

  const readFrame = (fi: number): OverlayPoint[][] | null => {
    if (fi < 0 || fi >= nFrames) return null;
    const out: OverlayPoint[][] = new Array(nMembers);
    for (let m = 0; m < nMembers; m++) {
      out[m] = readMemberFrame(fi, m)!;
    }
    return out;
  };

  const frameIndexAt = (t: number): number => {
    if (nFrames === 0 || !Number.isFinite(t)) return -1;
    const raw = (t - header.t0) * header.fps;
    if (raw < -1 || raw > nFrames) return -1;
    const idx = Math.round(raw);
    if (idx < 0) return 0;
    if (idx >= nFrames) return nFrames - 1;
    return idx;
  };

  return {
    header,
    frames: nFrames,
    members: header.members,
    joints: header.joints,
    memberIndex: (id: string) => memberMap.get(id) ?? -1,
    jointIndex: (name: string) => jointMap.get(name) ?? -1,
    frameTime: (fi: number) => header.t0 + fi / header.fps,
    frameIndexAt,
    joint: readJoint,
    memberFrame: readMemberFrame,
    frame: readFrame,
    atTime: (t: number) => {
      const fi = frameIndexAt(t);
      if (fi < 0) return null;
      const members = readFrame(fi);
      return members ? { fi, members } : null;
    },
  };
}

/** Validates an unknown value as a `kc-crops-v1` manifest; throws {@link OverlayParseError} with a JSON path. */
export function parseCropsManifest(input: unknown): CropsManifest {
  const o = obj(input, '');
  if (o.schema !== CROPS_SCHEMA) {
    fail('schema', `expected ${JSON.stringify(CROPS_SCHEMA)}, got ${JSON.stringify(o.schema)}`);
  }
  const windowId = nonEmptyStr(o.window, 'window');
  const cellRaw = obj(o.cell, 'cell');
  const cell = {
    width: posInt(cellRaw.width, 'cell.width'),
    height: posInt(cellRaw.height, 'cell.height'),
  };
  const cols = posInt(o.cols, 'cols');
  const rows = uniqueStrings(o.rows, 'rows');
  const rowSet = new Set(rows);
  const refMember = o.refMember === null || o.refMember === undefined ? null : nonEmptyStr(o.refMember, 'refMember');
  if (refMember !== null && !rowSet.has(refMember)) {
    fail('refMember', `unknown member id ${JSON.stringify(refMember)}`);
  }
  const barsRaw = obj(o.bars, 'bars');
  const bars: Record<string, CropsBar> = {};
  for (const [barKey, rawBar] of Object.entries(barsRaw)) {
    const p = `bars[${JSON.stringify(barKey)}]`;
    if (!/^\d+$/.test(barKey)) fail(p, 'bar key must be a non-negative integer string');
    const b = obj(rawBar, p);
    const file = nonEmptyStr(b.file, `${p}.file`);
    const framesArr = arr(b.frames, `${p}.frames`);
    if (framesArr.length !== cols) fail(`${p}.frames`, `must have length ${cols}`);
    const frames = framesArr.map((v, i) => (v === null ? null : nonNegInt(v, `${p}.frames[${i}]`)));
    const empty = arr(b.empty, `${p}.empty`).map((pair, i): [number, number] => {
      const ep = `${p}.empty[${i}]`;
      const tup = arr(pair, ep);
      if (tup.length !== 2) fail(ep, 'must be [row, col]');
      const r = nonNegInt(tup[0], `${ep}[0]`);
      const c = nonNegInt(tup[1], `${ep}[1]`);
      if (r >= rows.length) fail(`${ep}[0]`, `row ${r} out of range (0..${rows.length - 1})`);
      if (c >= cols) fail(`${ep}[1]`, `col ${c} out of range (0..${cols - 1})`);
      return [r, c];
    });
    const entry: CropsBar = { file, frames, empty };
    if (b.times !== undefined) {
      const timesArr = arr(b.times, `${p}.times`);
      if (timesArr.length !== cols) fail(`${p}.times`, `must have length ${cols}`);
      entry.times = timesArr.map((v, i) => (v === null ? null : num(v, `${p}.times[${i}]`)));
    }
    bars[barKey] = entry;
  }
  return {
    schema: CROPS_SCHEMA,
    window: windowId,
    cell,
    cols,
    rows,
    refMember,
    bars,
  };
}

/**
 * Returns the pixel rectangle inside `crops/bar-<bar>.jpg` for a 1-based count (`1..cols`)
 * and member id, or `null` if that bar/member/count is missing or marked empty.
 */
export function cropCellRect(manifest: CropsManifest, bar: number | string, member: string, count: number): CropRect | null {
  const b = manifest.bars[String(bar)];
  if (!b) return null;
  const row = manifest.rows.indexOf(member);
  const col = count - 1;
  if (row < 0 || !Number.isInteger(col) || col < 0 || col >= manifest.cols) return null;
  for (const [er, ec] of b.empty) {
    if (er === row && ec === col) return null;
  }
  return {
    file: b.file,
    x: col * manifest.cell.width,
    y: row * manifest.cell.height,
    width: manifest.cell.width,
    height: manifest.cell.height,
    frame: b.frames[col] ?? null,
  };
}
