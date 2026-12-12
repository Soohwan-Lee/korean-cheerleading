import { ROUTINE_POSES, mirrorRoutinePose, type RoutinePose } from './routine.ts';
import type { MotionLibrary, MotionMove, MotionSnippet } from './motion-lib.ts';

/**
 * `kc-motion-curation-v1`: human review of motion-library snippets (approve / reject / relabel, plus bulk rules
 * for systematic source errors such as a costume the pose estimator misreads). Local only; see
 * docs/rebuild/CONTRACT.md. Snippet ids are the *base* ids (a mirrored `~m` id maps to its base id).
 */
export const MOTION_CURATION_SCHEMA = 'kc-motion-curation-v1';

export type CurationStatus = 'approved' | 'rejected';

export interface SnippetCuration {
  status: CurationStatus;
  /** only with `approved`: the pose the snippet really shows (moves it to that pose's hold move) */
  label?: RoutinePose;
}

export type CurationRule =
  | { type: 'exclude-member'; clipId: string; member: string; note?: string }
  | { type: 'exclude-clip'; clipId: string; note?: string };

export interface MotionCuration {
  schema: typeof MOTION_CURATION_SCHEMA;
  updatedAt: string;
  snippets: Record<string, SnippetCuration>;
  rules: CurationRule[];
}

export class MotionCurationParseError extends Error {
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'MotionCurationParseError';
  }
}

function fail(path: string, message: string): never {
  throw new MotionCurationParseError(path, message);
}

export function emptyCuration(): MotionCuration {
  return { schema: MOTION_CURATION_SCHEMA, updatedAt: new Date(0).toISOString(), snippets: {}, rules: [] };
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Validates a `kc-motion-curation-v1` document (unknown keys are dropped). */
export function parseMotionCuration(input: unknown): MotionCuration {
  if (!isRecord(input)) fail('curation', 'must be an object');
  if (input.schema !== MOTION_CURATION_SCHEMA) fail('schema', `must be "${MOTION_CURATION_SCHEMA}"`);
  const updatedAt = typeof input.updatedAt === 'string' ? input.updatedAt : new Date(0).toISOString();
  const snippets: Record<string, SnippetCuration> = {};
  if (input.snippets !== undefined) {
    if (!isRecord(input.snippets)) fail('snippets', 'must be an object');
    for (const [id, raw] of Object.entries(input.snippets)) {
      const p = `snippets["${id}"]`;
      if (!id || id.endsWith('~m')) fail(p, 'key must be a non-empty base snippet id (no ~m suffix)');
      if (!isRecord(raw)) fail(p, 'must be an object');
      if (raw.status !== 'approved' && raw.status !== 'rejected') fail(`${p}.status`, 'must be "approved" or "rejected"');
      const entry: SnippetCuration = { status: raw.status };
      if (raw.label !== undefined) {
        if (typeof raw.label !== 'string' || !(ROUTINE_POSES as readonly string[]).includes(raw.label)) fail(`${p}.label`, `unknown pose "${String(raw.label)}"`);
        if (raw.status === 'approved') entry.label = raw.label as RoutinePose;
      }
      snippets[id] = entry;
    }
  }
  const rules: CurationRule[] = [];
  if (input.rules !== undefined) {
    if (!Array.isArray(input.rules)) fail('rules', 'must be an array');
    input.rules.forEach((raw: unknown, i) => {
      const p = `rules[${i}]`;
      if (!isRecord(raw)) fail(p, 'must be an object');
      if (typeof raw.clipId !== 'string' || !raw.clipId) fail(`${p}.clipId`, 'must be a non-empty string');
      const note = typeof raw.note === 'string' && raw.note ? { note: raw.note } : {};
      if (raw.type === 'exclude-member') {
        if (typeof raw.member !== 'string' || !raw.member) fail(`${p}.member`, 'must be a non-empty string');
        rules.push({ type: 'exclude-member', clipId: raw.clipId, member: raw.member, ...note });
      } else if (raw.type === 'exclude-clip') {
        rules.push({ type: 'exclude-clip', clipId: raw.clipId, ...note });
      } else fail(`${p}.type`, 'must be "exclude-member" or "exclude-clip"');
    });
  }
  return { schema: MOTION_CURATION_SCHEMA, updatedAt, snippets, rules };
}

/** `abc:m1:3.10~m` -> `abc:m1:3.10`. */
export const baseSnippetId = (id: string): string => (id.endsWith('~m') ? id.slice(0, -2) : id);

export type SnippetVerdict = 'approved' | 'rejected' | 'pending';

/** Whether a rule excludes this clip/member (rules never touch individually approved snippets). */
export function ruleExcludes(rules: readonly CurationRule[], clipId: string, member: string): boolean {
  return rules.some((r) => r.clipId === clipId && (r.type === 'exclude-clip' || r.member === member));
}

/**
 * Effective verdict of a snippet. An explicit per-snippet decision wins over bulk rules, so a reviewer can
 * rescue one good snippet from an excluded member by approving it.
 */
export function snippetVerdict(curation: MotionCuration, snippet: { id: string; clipId: string; member: string }): SnippetVerdict {
  const own = curation.snippets[baseSnippetId(snippet.id)];
  if (own) return own.status;
  return ruleExcludes(curation.rules, snippet.clipId, snippet.member) ? 'rejected' : 'pending';
}

/** Pose a snippet counts as after curation (its own label if relabelled, else null = unchanged). */
export function curatedLabel(curation: MotionCuration, snippetId: string): RoutinePose | null {
  const own = curation.snippets[baseSnippetId(snippetId)];
  return own?.status === 'approved' && own.label ? own.label : null;
}

/**
 * Applies a curation to a library (pure, idempotent): rejected snippets are dropped, approved ones get
 * `approved: true`, relabelled ones move to the 1-beat hold move of their new pose (created when missing).
 * Moves left empty are kept so `mirrorOf` and transition references stay valid.
 */
export function applyCuration(library: MotionLibrary, curation: MotionCuration): MotionLibrary {
  const moves: MotionMove[] = library.moves.map((m) => ({ ...m, snippets: [] as MotionSnippet[] }));
  const byId = new Map(moves.map((m) => [m.id, m]));
  const holdFor = (pose: RoutinePose): MotionMove => {
    const found = moves.find((m) => m.kind === 'hold' && m.pose === pose && m.beats === 1);
    if (found) return found;
    const mirror = mirrorRoutinePose(pose);
    const mirrorMove = mirror !== pose ? moves.find((m) => m.kind === 'hold' && m.pose === mirror && m.beats === 1) : undefined;
    const created: MotionMove = { id: `${pose}-hold`, label: pose, pose, kind: 'hold', beats: 1, mirrorOf: mirrorMove ? mirrorMove.id : null, snippets: [] };
    // keep ids unique (a differently shaped library could already use this id)
    if (byId.has(created.id)) created.id = `${pose}-hold-curated`;
    moves.push(created);
    byId.set(created.id, created);
    return created;
  };
  for (const [index, source] of library.moves.entries()) {
    for (const snippet of source.snippets) {
      const verdict = snippetVerdict(curation, snippet);
      if (verdict === 'rejected') continue;
      const next: MotionSnippet = verdict === 'approved' ? { ...snippet, approved: true } : snippet;
      const label = curatedLabel(curation, snippet.id);
      const holdMove = source.kind === 'hold' && source.beats === 1;
      if (label && holdMove && label !== source.pose) holdFor(label).snippets.push(next);
      else moves[index].snippets.push(next);
    }
  }
  return { ...library, moves };
}

/** Per-move review progress. */
export function curationProgress(library: MotionLibrary, curation: MotionCuration): { moveId: string; total: number; approved: number; rejected: number }[] {
  return library.moves.map((m) => {
    let approved = 0;
    let rejected = 0;
    for (const s of m.snippets) {
      const v = snippetVerdict(curation, s);
      if (v === 'approved') approved++;
      else if (v === 'rejected') rejected++;
    }
    return { moveId: m.id, total: m.snippets.length, approved, rejected };
  });
}
