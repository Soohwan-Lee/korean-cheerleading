import type { KcSheetV1 } from '@kc/shared-domain';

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

/**
 * A practice span around counts [from, to] (sheet count indices): `lead` counts before, one count after.
 * Returns [start, end] in video seconds.
 */
export function practiceSpan(sheet: KcSheetV1, from: number, to: number, lead = 2): [number, number] {
  const n = sheet.counts.length;
  const len = countLength(sheet);
  const a = Math.max(0, Math.min(n - 1, from - lead));
  const b = Math.max(0, Math.min(n - 1, to + 1));
  return [sheet.counts[a].t, sheet.counts[b].t + (b === to ? len : 0) + len * 0.5];
}
