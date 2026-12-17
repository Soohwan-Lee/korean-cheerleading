import { gradedMembers, type KcSheetV1 } from '@kc/shared-domain';
import { barScore, gradeOf, type Grade } from './grade.ts';
import { barsOf } from './shapes.ts';

/**
 * A one-glance summary of a count sheet for the video list: one grade per 8-count (the colour strip on the card),
 * the whole team's score, and the 8-count to practise first.
 */
export interface SheetDigest {
  members: number;
  /** analysed span in seconds (first to last count) */
  seconds: number;
  bars: { bar: number; grade: Grade }[];
  /** share of judged arm-counts that matched or nearly matched (near), over the whole video */
  score: number | null;
  /** the 8-count with the lowest score among those with enough judged arms, or null */
  worstBar: number | null;
}

export function sheetDigest(sheet: KcSheetV1): SheetDigest {
  let judged = 0;
  let off = 0;
  let worst: { bar: number; score: number } | null = null;
  const gradedCount = gradedMembers(sheet).length;
  const bars = barsOf(sheet).map((b) => {
    const r = barScore(sheet, b, null);
    judged += r.judged;
    off += r.off;
    // ignore 8-counts where only a handful of arms could be judged: their score is mostly noise
    if (r.score !== null && r.judged >= gradedCount * 4 && (!worst || r.score < worst.score)) worst = { bar: b.bar, score: r.score };
    return { bar: b.bar, grade: gradeOf(r.score) };
  });
  const first = sheet.counts[0]?.t ?? 0;
  const last = sheet.counts[sheet.counts.length - 1]?.t ?? first;
  return {
    members: sheet.members.length,
    seconds: Math.max(0, last - first),
    bars,
    score: judged ? 1 - off / judged : null,
    worstBar: (worst as { bar: number } | null)?.bar ?? null,
  };
}
