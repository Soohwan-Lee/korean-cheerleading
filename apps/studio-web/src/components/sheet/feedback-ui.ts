import type { KcSheetV1 } from '@kc/shared-domain';
import type { SlipTiming } from '../../lib/sheet/feedback.ts';
import { shapeKo } from '../../lib/sheet/shapes.ts';

/** URL of a sharp still of one member at a video time (cut from the source video, cached on the server). */
export const stillUrl = (clipId: string, t: number, member: string, h = 480) =>
  `/api/library/${encodeURIComponent(clipId)}/still?t=${t.toFixed(3)}&m=${encodeURIComponent(member)}&h=${h}`;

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
/** "~(으)로 보여요", or for a timing slip "한 카운트 늦었어요 (아직 ~)" / "한 카운트 빨랐어요 (벌써 ~)". */
export function timingWords(timing: SlipTiming | null, from: string): string {
  const shape = `\u2018${shapeKo(from)}\u2019`;
  if (timing === 'late') return `한 카운트 늦었어요 (아직 ${shape})`;
  if (timing === 'early') return `한 카운트 빨랐어요 (벌써 ${shape})`;
  return `${shape}(으)로 보여요`;
}

