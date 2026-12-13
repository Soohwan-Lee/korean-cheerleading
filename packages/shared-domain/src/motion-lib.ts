import { ROUTINE_POSES, type RoutinePose } from './routine.ts';

/**
 * `kc-motion-lib-v1`: a library of real human motion snippets (COCO-17 keypoints cut from analysed corpus
 * clips) that the generator sequences onto a song's beats. See docs/rebuild/CONTRACT.md.
 *
 * Normalisation: root = hip midpoint at (0, 0), y UP, unit = torso length (shoulder-mid to hip-mid) = 1,
 * facing the audience (viewer-left = the performer's right, as in the video). Snippets are resampled to a
 * fixed `stepsPerBeat` grid so a snippet of `beats` beats has `beats * stepsPerBeat + 1` frames.
 */
export const MOTION_LIB_SCHEMA = 'kc-motion-lib-v1';

export const COCO_17 = [
  'nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear',
  'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist',
  'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle',
] as const;

/** COCO indices of the same joint on the other side of the body (mirroring swaps them and negates x). */
export const COCO_MIRROR = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15] as const;

/** One joint: [x, y, confidence]. */
export type MotionKeypoint = [number, number, number];
/** One frame: 17 joints. */
export type MotionFrame = MotionKeypoint[];

export type MotionKind = 'hold' | 'phrase' | 'step' | 'transition';
const KINDS: readonly MotionKind[] = ['hold', 'phrase', 'step', 'transition'];
/** the analyzer's `--literal-phrase-kinds` spelling; read as `phrase` with `beats` 8 / 4 */
const LITERAL_PHRASE_KINDS: Readonly<Record<string, number>> = { phrase8: 8, phrase4: 4 };

export interface MotionSnippet {
  id: string;
  clipId: string;
  member: string;
  t0: number;
  t1: number;
  /** 0..1 */
  quality: number;
  /** fraction of the snippet at which the snap lands; null for steps */
  snapAt: number | null;
  /** optional: a human approved this snippet (`kc-motion-curation-v1`); samplers prefer approved snippets */
  approved?: boolean;
  /** optional metadata from the analyzer (A8b): pose id per beat (null = unlabelled beat); holds have one entry */
  labels?: (string | null)[];
  /** dominant lower-body class (`stand`, `wide`, `step-L/R`, `kneel`, `crouch`, `lift-L/R`, `mixed` for phrases) */
  legs?: string | null;
  /** phrases: lower-body class per beat (null = not classified) */
  legsByBeat?: (string | null)[];
  /** phrases: number of adjacent beats whose arms differ by >= 25 deg */
  changes?: number;
  /** phrases: how many other members did the same thing on the same counts */
  agree?: number;
  /** phrases: 0-based beats that failed the frontal/confidence gate (the pose there is not trustworthy) */
  weakBeats?: number[];
  kp: MotionFrame[];
}

export interface MotionMove {
  id: string;
  label: string;
  pose: RoutinePose | null;
  kind: MotionKind;
  beats: number;
  mirrorOf: string | null;
  snippets: MotionSnippet[];
}

export interface MotionSource {
  clipId: string;
  title: string;
  bpm: number;
}

export interface MotionTransition {
  from: string;
  to: string;
  count: number;
}

export interface MotionLibrary {
  schema: typeof MOTION_LIB_SCHEMA;
  createdAt: string;
  stepsPerBeat: number;
  sources: MotionSource[];
  moves: MotionMove[];
  transitions: MotionTransition[];
  /** extra, optional: set by tooling that builds a stand-in library (the UI marks such libraries "provisional") */
  provisional?: boolean;
}

export class MotionLibParseError extends Error {
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'MotionLibParseError';
  }
}

function fail(path: string, message: string): never {
  throw new MotionLibParseError(path, message);
}

function obj(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(path, 'must be an object');
  return value as Record<string, unknown>;
}

function arr(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, 'must be an array');
  return value;
}

function num(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'must be a finite number');
  return value;
}

function str(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'must be a string');
  return value;
}

function nonEmpty(value: unknown, path: string): string {
  const s = str(value, path);
  if (!s) fail(path, 'must not be empty');
  return s;
}

/** Validates a `kc-motion-lib-v1` document (shape, finite numbers, frame counts, unique ids, known poses). */
export function parseMotionLib(input: unknown): MotionLibrary {
  const root = obj(input, 'motionLib');
  if (root.schema !== MOTION_LIB_SCHEMA) fail('schema', `must be "${MOTION_LIB_SCHEMA}"`);
  const stepsPerBeat = num(root.stepsPerBeat, 'stepsPerBeat');
  if (!Number.isInteger(stepsPerBeat) || stepsPerBeat < 2 || stepsPerBeat > 96) fail('stepsPerBeat', 'must be an integer 2..96');

  const sources = arr(root.sources, 'sources').map((item, i): MotionSource => {
    const p = `sources[${i}]`;
    const s = obj(item, p);
    return { clipId: nonEmpty(s.clipId, `${p}.clipId`), title: str(s.title, `${p}.title`), bpm: num(s.bpm, `${p}.bpm`) };
  });

  const ids = new Set<string>();
  const snippetIds = new Set<string>();
  const moves = arr(root.moves, 'moves').map((item, i): MotionMove => {
    const p = `moves[${i}]`;
    const m = obj(item, p);
    const id = nonEmpty(m.id, `${p}.id`);
    if (ids.has(id)) fail(`${p}.id`, `duplicate move id "${id}"`);
    ids.add(id);
    const pose = m.pose === null || m.pose === undefined ? null : str(m.pose, `${p}.pose`);
    if (pose !== null && !(ROUTINE_POSES as readonly string[]).includes(pose)) fail(`${p}.pose`, `unknown pose "${pose}"`);
    const rawKind = str(m.kind, `${p}.kind`);
    const literalBeats = LITERAL_PHRASE_KINDS[rawKind];
    const kind = (literalBeats !== undefined ? 'phrase' : rawKind) as MotionKind;
    if (!KINDS.includes(kind)) fail(`${p}.kind`, `must be one of ${KINDS.join(', ')}, phrase8, phrase4`);
    const beats = num(m.beats, `${p}.beats`);
    if (!Number.isInteger(beats) || beats < 1 || beats > 64) fail(`${p}.beats`, 'must be an integer 1..64');
    if (literalBeats !== undefined && beats !== literalBeats) fail(`${p}.beats`, `kind "${rawKind}" needs beats ${literalBeats}`);
    const frameCount = beats * stepsPerBeat + 1;
    const snippets = arr(m.snippets, `${p}.snippets`).map((sn, j): MotionSnippet => {
      const sp = `${p}.snippets[${j}]`;
      const s = obj(sn, sp);
      const sid = nonEmpty(s.id, `${sp}.id`);
      if (snippetIds.has(sid)) fail(`${sp}.id`, `duplicate snippet id "${sid}"`);
      snippetIds.add(sid);
      const quality = num(s.quality, `${sp}.quality`);
      if (quality < 0 || quality > 1) fail(`${sp}.quality`, 'must be 0..1');
      const snapAt = s.snapAt === null || s.snapAt === undefined ? null : num(s.snapAt, `${sp}.snapAt`);
      if (snapAt !== null && (snapAt < 0 || snapAt > 1)) fail(`${sp}.snapAt`, 'must be 0..1');
      const frames = arr(s.kp, `${sp}.kp`);
      if (frames.length !== frameCount) fail(`${sp}.kp`, `needs ${frameCount} frames (beats * stepsPerBeat + 1), got ${frames.length}`);
      const kp = frames.map((frame, f): MotionFrame => {
        const fp = `${sp}.kp[${f}]`;
        const joints = arr(frame, fp);
        if (joints.length !== 17) fail(fp, 'needs 17 joints');
        return joints.map((joint, k): MotionKeypoint => {
          const jp = `${fp}[${k}]`;
          const j = arr(joint, jp);
          if (j.length !== 3) fail(jp, 'must be [x, y, confidence]');
          return [num(j[0], `${jp}[0]`), num(j[1], `${jp}[1]`), num(j[2], `${jp}[2]`)];
        });
      });
      const snippet: MotionSnippet = {
        id: sid,
        clipId: nonEmpty(s.clipId, `${sp}.clipId`),
        member: str(s.member, `${sp}.member`),
        t0: num(s.t0, `${sp}.t0`),
        t1: num(s.t1, `${sp}.t1`),
        quality,
        snapAt,
        kp,
      };
      if (s.approved === true) snippet.approved = true;
      if (s.labels !== undefined) snippet.labels = arr(s.labels, `${sp}.labels`).map((l, k) => (l === null ? null : str(l, `${sp}.labels[${k}]`)));
      if (s.legs !== undefined) snippet.legs = s.legs === null ? null : str(s.legs, `${sp}.legs`);
      if (s.legsByBeat !== undefined) snippet.legsByBeat = arr(s.legsByBeat, `${sp}.legsByBeat`).map((l, k) => (l === null ? null : str(l, `${sp}.legsByBeat[${k}]`)));
      if (s.changes !== undefined) snippet.changes = num(s.changes, `${sp}.changes`);
      if (s.agree !== undefined) snippet.agree = num(s.agree, `${sp}.agree`);
      if (s.weakBeats !== undefined) {
        snippet.weakBeats = arr(s.weakBeats, `${sp}.weakBeats`).map((w, k) => {
          const n = num(w, `${sp}.weakBeats[${k}]`);
          if (!Number.isInteger(n) || n < 0 || n >= beats) fail(`${sp}.weakBeats[${k}]`, `must be a beat index 0..${beats - 1}`);
          return n;
        });
      }
      return snippet;
    });
    return {
      id,
      label: str(m.label, `${p}.label`),
      pose: pose as RoutinePose | null,
      kind,
      beats,
      mirrorOf: m.mirrorOf === null || m.mirrorOf === undefined ? null : str(m.mirrorOf, `${p}.mirrorOf`),
      snippets,
    };
  });
  for (const [i, move] of moves.entries()) {
    if (move.mirrorOf !== null && !ids.has(move.mirrorOf)) fail(`moves[${i}].mirrorOf`, `unknown move "${move.mirrorOf}"`);
  }

  const transitions = arr(root.transitions ?? [], 'transitions').map((item, i): MotionTransition => {
    const p = `transitions[${i}]`;
    const t = obj(item, p);
    return { from: nonEmpty(t.from, `${p}.from`), to: nonEmpty(t.to, `${p}.to`), count: num(t.count, `${p}.count`) };
  });

  const out: MotionLibrary = {
    schema: MOTION_LIB_SCHEMA,
    createdAt: str(root.createdAt, 'createdAt'),
    stepsPerBeat,
    sources,
    moves,
    transitions,
  };
  if (root.provisional === true) out.provisional = true;
  return out;
}

/** Left/right mirrored copy of a frame: swap the paired joints and negate x. */
export function mirrorMotionFrame(frame: MotionFrame): MotionFrame {
  return COCO_MIRROR.map((from) => {
    const [x, y, c] = frame[from];
    return [-x, y, c] as MotionKeypoint;
  });
}

export function mirrorMotionSnippet(snippet: MotionSnippet): MotionSnippet {
  // toggles: mirroring a mirrored snippet gives the original id back
  const id = snippet.id.endsWith('~m') ? snippet.id.slice(0, -2) : `${snippet.id}~m`;
  return { ...snippet, id, kp: snippet.kp.map(mirrorMotionFrame) };
}
