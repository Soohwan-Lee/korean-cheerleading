import type { Grade } from '@kc/shared-domain';

export const GRADE_ORDER: readonly Grade[] = ['PERFECT', 'GREAT', 'GOOD', 'MISS'];

export const GRADE_COLORS: Record<Grade, string> = {
  PERFECT: '#3CCB7F',
  GREAT: '#F5D04A',
  GOOD: '#FF9A3D',
  MISS: '#FF5A5F',
};

/** Colour for a skeleton limb that has no judgement (abstain / unassigned). */
export const NEUTRAL_LIMB = '#8A90A2';

export const GRADE_LABELS_KO: Record<Grade, string> = {
  PERFECT: '퍼펙트',
  GREAT: '그레이트',
  GOOD: '굿',
  MISS: '미스',
};

export function gradeColor(grade: Grade | null | undefined, fallback: string = NEUTRAL_LIMB): string {
  return grade ? GRADE_COLORS[grade] : fallback;
}

/** Grade for a 0..100 score using the same cut-offs the demo generator and UI share. */
export function gradeFromScore(score: number | null | undefined): Grade | null {
  if (score === null || score === undefined || !Number.isFinite(score)) return null;
  if (score >= 90) return 'PERFECT';
  if (score >= 78) return 'GREAT';
  if (score >= 60) return 'GOOD';
  return 'MISS';
}

/** Smooth red -> yellow -> mint ramp for score bars. */
export function scoreColor(score: number | null | undefined): string {
  return gradeColor(gradeFromScore(score));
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
