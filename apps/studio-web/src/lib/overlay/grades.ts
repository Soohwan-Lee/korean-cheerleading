import type { Grade } from '@kc/shared-domain';

export const GRADE_ORDER: readonly Grade[] = ['PERFECT', 'GREAT', 'GOOD', 'MISS'];

/** Grade "ink": text, bars and marks on the light UI (same values as the `--color-<grade>` CSS tokens). */
export const GRADE_COLORS: Record<Grade, string> = {
  PERFECT: '#13795B',
  GREAT: '#64780F',
  GOOD: '#B0640F',
  MISS: '#C23B3B',
};

/** Grade "paint": strokes drawn on the dark video / stage canvas, lighter so they read on dark footage. */
export const GRADE_PAINT: Record<Grade, string> = {
  PERFECT: '#34B38A',
  GREAT: '#B3C54A',
  GOOD: '#E7A14B',
  MISS: '#EC6A6A',
};

/** Colour for a skeleton limb that has no judgement (abstain / unassigned). */
export const NEUTRAL_LIMB = '#9A9AA6';

/**
 * Member colours, assigned by member order in the web app (the analyzer's palette is replaced on load).
 * Mid lightness so they read on the dark stage and on white.
 */
export const MEMBER_PALETTE: readonly string[] = [
  '#4C7BD9', '#E0645A', '#3AA57A', '#D99A2B', '#8A67D6', '#2FA3B8',
  '#D8679E', '#7D9B3C', '#C47A4A', '#5B8FBF', '#B05F8F', '#6F7FA0',
];

export function memberColorAt(index: number): string {
  const n = MEMBER_PALETTE.length;
  return MEMBER_PALETTE[((index % n) + n) % n];
}

/** The same analysis with its members recoloured from {@link MEMBER_PALETTE} in member order. */
export function withMemberPalette<T extends { members: { color: string }[] }>(analysis: T): T {
  return { ...analysis, members: analysis.members.map((m, i) => ({ ...m, color: memberColorAt(i) })) };
}

export const GRADE_LABELS_KO: Record<Grade, string> = {
  PERFECT: '퍼펙트',
  GREAT: '그레이트',
  GOOD: '굿',
  MISS: '미스',
};

export function gradeColor(grade: Grade | null | undefined, fallback: string = NEUTRAL_LIMB): string {
  return grade ? GRADE_COLORS[grade] : fallback;
}

/** Canvas variant of {@link gradeColor} for the dark stage. */
export function gradePaint(grade: Grade | null | undefined, fallback: string = NEUTRAL_LIMB): string {
  return grade ? GRADE_PAINT[grade] : fallback;
}

/** Grade for a 0..100 score using the same cut-offs the demo generator and UI share. */
export function gradeFromScore(score: number | null | undefined): Grade | null {
  if (score === null || score === undefined || !Number.isFinite(score)) return null;
  if (score >= 90) return 'PERFECT';
  if (score >= 78) return 'GREAT';
  if (score >= 60) return 'GOOD';
  return 'MISS';
}

/** Grade ink for a 0..100 score (UI text and bars). */
export function scoreColor(score: number | null | undefined): string {
  return gradeColor(gradeFromScore(score));
}

/** Grade paint for a 0..100 score (canvas on the dark stage). */
export function scorePaint(score: number | null | undefined): string {
  return gradePaint(gradeFromScore(score));
}

export function worseGrade(a: Grade | null | undefined, b: Grade | null | undefined): Grade | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return GRADE_ORDER.indexOf(a) >= GRADE_ORDER.indexOf(b) ? a : b;
}

/** `#rrggbb` -> `rgba(r,g,b,a)` */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

const GRADE_VARS: Record<Grade, string> = {
  PERFECT: 'var(--color-perfect)',
  GREAT: 'var(--color-great)',
  GOOD: 'var(--color-good)',
  MISS: 'var(--color-miss)',
};

/** Grade ink as a CSS variable, for DOM styles: follows the theme (dark player = lighter paint values). */
export function gradeInk(grade: Grade | null | undefined): string {
  return grade ? GRADE_VARS[grade] : 'var(--color-faint)';
}

/** {@link gradeInk} for a 0..100 score. */
export function scoreInk(score: number | null | undefined): string {
  return gradeInk(gradeFromScore(score));
}
