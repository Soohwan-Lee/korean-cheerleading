import type { KcSheetV1 } from '@kc/shared-domain';
import type { SlipTiming } from '../../lib/sheet/feedback.ts';
import type { OverlayReason } from '../../lib/sheet/ghost-arm.ts';
import { shapeKo } from '../../lib/sheet/shapes.ts';
import type { StillCropMode, StillSide } from '../../lib/sheet/still.ts';

function stillQuery(t: number, member: string, h: number, crop: StillCropMode = 'full', side?: StillSide | null): string {
  const base = `t=${t.toFixed(3)}&m=${encodeURIComponent(member)}&h=${h}`;
  const c = crop !== 'full' ? `&crop=${crop}` : '';
  const s = side ? `&side=${side}` : '';
  return `${base}${c}${s}`;
}

/** URL of a sharp still of one member at a video time (cut from the source video, cached on the server). */
export const stillUrl = (
  clipId: string,
  t: number,
  member: string,
  h = 480,
  crop: StillCropMode = 'full',
  side?: StillSide | null,
) => `/api/library/${encodeURIComponent(clipId)}/still?${stillQuery(t, member, h, crop, side)}`;

/** URL of exact frame, crop, output pixel size, and normalised keypoints matching `stillUrl`. */
export const stillMetaUrl = (
  clipId: string,
  t: number,
  member: string,
  h = 480,
  crop: StillCropMode = 'full',
  side?: StillSide | null,
) => `/api/library/${encodeURIComponent(clipId)}/still-meta?${stillQuery(t, member, h, crop, side)}`;

/** URL of a clear front-facing photo of one member, for picking yourself. */
export const portraitUrl = (clipId: string, member: string) =>
  `/api/library/${encodeURIComponent(clipId)}/portrait?m=${encodeURIComponent(member)}`;

/** Index of the count `count` (1..8) of 8-count `bar`, or -1. */
export function countIndex(sheet: KcSheetV1, bar: number, count: number): number {
  return sheet.counts.findIndex((c) => c.bar === bar && c.count === count);
}

/** Median time between two counts, the length of one count in seconds. */
export function countLength(sheet: KcSheetV1): number {
  const d: number[] = [];
  for (let i = 1; i < sheet.counts.length; i++) {
    const x = sheet.counts[i].t - sheet.counts[i - 1].t;
    if (x > 0) d.push(x);
  }
  d.sort((a, b) => a - b);
  return d.length ? d[Math.floor(d.length / 2)] : 0.5;
}

/** Length of one count near count index `i`: the median gap of the few counts around it (tempo can change). */
export function localCountLength(sheet: KcSheetV1, i: number, reach = 4): number {
  const d: number[] = [];
  for (let k = Math.max(1, i - reach); k <= Math.min(sheet.counts.length - 1, i + reach); k++) {
    const x = sheet.counts[k].t - sheet.counts[k - 1].t;
    if (x > 0) d.push(x);
  }
  if (!d.length) return countLength(sheet);
  d.sort((a, b) => a - b);
  return d[Math.floor(d.length / 2)];
}

/**
 * A practice span around counts [from, to] (sheet count indices): `lead` counts before, one count after, in video
 * seconds. The lead-in is measured in time, so it also works at the very first count of the sheet.
 */
export function practiceSpan(sheet: KcSheetV1, from: number, to: number, lead = 2): [number, number] {
  const n = sheet.counts.length;
  if (!n) return [0, 0];
  const a = Math.max(0, Math.min(n - 1, from));
  const b = Math.max(a, Math.min(n - 1, to));
  const lenA = localCountLength(sheet, a);
  const lenB = localCountLength(sheet, b);
  return [Math.max(0, sheet.counts[a].t - lead * lenA), sheet.counts[b].t + 1.5 * lenB];
}

/** Video time as m:ss, so a moment can also be found in any player. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
/**
 * What the arm looked like, without a subject: "‘X’(으)로 보여요", or for a likely timing slip
 * "앞 카운트 동작(‘X’)이 남아 있는 것 같아요" / "다음 카운트 동작(‘X’)을 미리 한 것 같아요".
 * Worded as a guess: one count of evidence cannot tell a late arm from a skipped move for sure.
 */
export function timingWords(timing: SlipTiming | null, from: string): string {
  const shape = `\u2018${shapeKo(from)}\u2019`;
  if (timing === 'late') return `앞 카운트 동작(${shape})이 남아 있는 것 같아요`;
  if (timing === 'early') return `다음 카운트 동작(${shape})을 미리 한 것 같아요`;
  return `${shape}(으)로 보여요`;
}

export const GREEN_LEGEND_TEXT = '초록 선: 같은 카운트의 참고 자세 (내 몸 비율로 다시 그림)';
/** Team cards show several members, so the green line is re-drawn at each one's own proportions. */
export const GREEN_LEGEND_TEXT_TEAM = '초록 선: 같은 카운트의 참고 자세 (각자 몸 비율로 다시 그림)';
export const WHITE_ARROW_LEGEND_TEXT = '흰 화살표: 손을 옮길 곳';
export const UNSURE_LEGEND_TEXT = '회색 선: 사진만으로는 확실하지 않아요 · ▶ 반복 영상으로 확인';

export type OverlayLookKind = 'me' | 'timing' | 'unsure';

export interface OverlayLook {
  tone: OverlayLookKind;
  arm: OverlayLookKind;
}

/**
 * Maps an overlay confidence decision (`OverlayReason`) and timing flag to the visual treatment
 * (frame ring tone and own-arm colour). Timing always wins (orange); doubtful own-arm readings
 * (`own-label-contradicts`, `own-on-target`) use the neutral `'unsure'` look; everything else
 * keeps the red `'me'` look.
 */
export function overlayLook(reason: OverlayReason | null, timing: boolean): OverlayLook {
  if (timing) return { tone: 'timing', arm: 'timing' };
  if (reason === 'own-label-contradicts' || reason === 'own-on-target') {
    return { tone: 'unsure', arm: 'unsure' };
  }
  return { tone: 'me', arm: 'me' };
}

export interface RefPoseToggleState {
  shown: boolean;
  /** An action label that names what a click does; no `aria-pressed`, which would read inverted. */
  label: '참고 자세 숨기기' | '참고 자세 보이기';
}

/** Pure state for the reference-pose visibility toggle on overlaid photos (default shown). */
export function refPoseToggleState(shown: boolean): RefPoseToggleState {
  return {
    shown,
    label: shown ? '참고 자세 숨기기' : '참고 자세 보이기',
  };
}

export function nextRefPoseShown(shown: boolean): boolean {
  return !shown;
}

export interface OverlayLegendPhoto {
  timing: boolean;
  kind: 'none' | 'own' | 'shape';
  arrow: boolean;
  unsure: boolean;
}

export interface OverlayLegendFlags {
  showGreen: boolean;
  showRed: boolean;
  showArrow: boolean;
  showTiming: boolean;
  showUnsure: boolean;
}

/**
 * Decides which overlay legend entries a card should display from its photos' settled statuses.
 * The green reference-pose item (and white arrow) appear only when at least one photo actually
 * draws a green arm; the red item appears only when a non-timing, non-unsure photo draws the
 * member's arm.
 */
export function overlayLegendFlags(photos: readonly OverlayLegendPhoto[]): OverlayLegendFlags {
  const showGreen = photos.some((p) => !p.timing && !p.unsure && p.kind === 'shape');
  const showRed = photos.some((p) => !p.timing && !p.unsure && (p.kind === 'shape' || p.kind === 'own'));
  const showArrow = photos.some((p) => !p.timing && !p.unsure && p.kind === 'shape' && p.arrow);
  const showTiming = photos.some((p) => p.timing);
  // The grey legend item explains a grey line, so it needs a photo that actually draws one (the badge covers the rest).
  const showUnsure = photos.some((p) => !p.timing && p.unsure && p.kind !== 'none');
  return { showGreen, showRed, showArrow, showTiming, showUnsure };
}
