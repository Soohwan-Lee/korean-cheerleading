/**
 * Pure curation, timing, and keyboard-navigation helpers for `/create/library`.
 *
 * Isolates immutable curation mutations, still-frame URL generation, phone-extension
 * style pose-number entry, and 2D card grid neighbor lookup so they can be unit tested
 * without a browser.
 */

import {
  ROUTINE_POSES,
  baseSnippetId,
  snippetVerdict,
  type CurationRule,
  type MotionCuration,
  type MotionSnippet,
  type SnippetVerdict,
} from '@kc/shared-domain';

export type ReviewFilter = 'all' | 'pending' | 'approved' | 'rejected';

export const REVIEW_FILTERS: { id: ReviewFilter; label: string }[] = [
  { id: 'pending', label: '대기' },
  { id: 'all', label: '전체' },
  { id: 'approved', label: '승인' },
  { id: 'rejected', label: '제외' },
];

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export const VERDICT_STYLE: Record<SnippetVerdict, string> = {
  approved: 'border-right/60 bg-surface',
  rejected: 'border-line2 bg-surface opacity-50',
  pending: 'border-line2 bg-surface',
};

/** Fraction within `[0.4, 0.9]` where the still and silhouette show the landed snap pose. */
export const viewFraction = (s: Pick<MotionSnippet, 'snapAt'>): number =>
  Math.min(0.9, Math.max(0.4, (s.snapAt ?? 0.25) + 0.1));

/** Timestamp (seconds) of the landed snap instant inside the source clip. */
export const arrivalTime = (s: Pick<MotionSnippet, 't0' | 't1' | 'snapAt'>): number =>
  s.t0 + viewFraction(s) * (s.t1 - s.t0);

/** API URL for cropping the member's still frame at `arrivalTime(s)`. */
export const stillUrl = (s: Pick<MotionSnippet, 'clipId' | 'member' | 't0' | 't1' | 'snapAt'>): string =>
  `/api/motion-library/frame?clip=${encodeURIComponent(s.clipId)}&member=${encodeURIComponent(s.member)}&t=${arrivalTime(s).toFixed(3)}`;

/**
 * State machine for phone-extension style pose numbering (`1`..`17`).
 * Digits that cannot extend to a valid two-digit pose number (e.g. `2`..`9` when `maxPose=17`)
 * commit immediately; `1` waits in the buffer for a possible second digit or Enter.
 */
export function nextDigit(
  buffer: string,
  digit: string,
  maxPose = ROUTINE_POSES.length,
): { buffer: string; commit: number | null } {
  let buf = buffer + digit;
  let n = Number(buf);
  if (n === 0) return { buffer: '', commit: null };
  if (n > maxPose) {
    buf = digit;
    n = Number(digit);
    if (n === 0 || n > maxPose) return { buffer: '', commit: null };
  }
  if (n * 10 > maxPose || buf.length === 2) return { buffer: '', commit: n };
  return { buffer: buf, commit: null };
}

/**
 * Returns an updated `MotionCuration` with a snippet entry set or cleared (keyed by
 * `baseSnippetId`). Returns the original reference when clearing an already-absent entry.
 */
export function withSnippetEntry(
  curation: MotionCuration,
  id: string,
  entry: MotionCuration['snippets'][string] | null,
): MotionCuration {
  const key = baseSnippetId(id);
  if (entry === null) {
    if (!(key in curation.snippets)) return curation;
    const snippets = { ...curation.snippets };
    delete snippets[key];
    return { ...curation, snippets };
  }
  return { ...curation, snippets: { ...curation.snippets, [key]: entry } };
}

/**
 * Appends an `exclude-member` rule for `(clipId, member)` unless an existing clip-wide or
 * same-member rule already covers it.
 */
export function withExcludeMemberRule(
  curation: MotionCuration,
  snippet: Pick<MotionSnippet, 'clipId' | 'member'>,
): MotionCuration {
  if (curation.rules.some((r) => r.clipId === snippet.clipId && (r.type === 'exclude-clip' || r.member === snippet.member))) {
    return curation;
  }
  const rule: CurationRule = { type: 'exclude-member', clipId: snippet.clipId, member: snippet.member };
  return { ...curation, rules: [...curation.rules, rule] };
}

/** Removes the exclusion rule at `index`. */
export function withoutRuleAt(curation: MotionCuration, index: number): MotionCuration {
  return { ...curation, rules: curation.rules.filter((_, i) => i !== index) };
}

/**
 * After deciding on `fromId`, picks the next visible card that is still `pending`, falling
 * back to the immediately following card (or `null` when at the end).
 */
export function nextFocusAfterDecision(
  visible: readonly MotionSnippet[],
  curation: MotionCuration,
  fromId: string,
): string | null {
  const i = visible.findIndex((s) => s.id === fromId);
  if (i < 0) return null;
  const pending = visible.slice(i + 1).find((s) => snippetVerdict(curation, s) === 'pending' && s.id !== fromId);
  return (pending ?? visible[i + 1])?.id ?? null;
}

/** Aggregates per-move progress entries into overall counts and rounded completion percent. */
export function summarizeProgress(entries: Iterable<{ total: number; approved: number; rejected: number }>): {
  total: number;
  approved: number;
  rejected: number;
  reviewedPct: number;
} {
  let total = 0;
  let approved = 0;
  let rejected = 0;
  for (const p of entries) {
    total += p.total;
    approved += p.approved;
    rejected += p.rejected;
  }
  const reviewedPct = total ? Math.round(((approved + rejected) / total) * 100) : 0;
  return { total, approved, rejected, reviewedPct };
}

export interface CardRect {
  id: string;
  top: number;
  left: number;
}

/**
 * Finds the closest card in the next row above (`dir = -1`) or below (`dir = 1`) for
 * Up/Down arrow navigation in a responsive CSS auto-fill grid.
 */
export function findVerticalNeighbor(cards: readonly CardRect[], focusId: string | null, dir: 1 | -1): string | null {
  const cur = focusId ? cards.find((c) => c.id === focusId) : undefined;
  if (!cur) return cards[0]?.id ?? null;
  // Require at least 8 px vertical separation so cards on the same row are never picked.
  const best = cards
    .filter((o) => (dir > 0 ? o.top > cur.top + 8 : o.top < cur.top - 8))
    .sort((a, b) => Math.abs(a.top - cur.top) - Math.abs(b.top - cur.top) || Math.abs(a.left - cur.left) - Math.abs(b.left - cur.left))[0];
  return best?.id ?? null;
}
