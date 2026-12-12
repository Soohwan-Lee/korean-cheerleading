import type { IdsV1 } from '@kc/shared-domain';

/**
 * "이 사람 아님": during [t0, t1) the person labelled `member` is not that member (crew crossing the stage, a neighbour).
 * ids.json has no time-limited exclude, so it is written as the analyzer's own primitives, applied in file order:
 *   split  member -> X  from t0
 *   split  X -> member  from t1     (everyone after the span is the member again)
 *   exclude X                       (the person inside the span is dropped)
 * Net effect in `identity.apply_overrides`: only the frames of `member` inside the span are removed.
 */
const PAD = 0.01; // the analyzer's split is "first frame at or after `at`"; span times are rounded to 1 ms
const NEAR = 0.05;

export interface ExcludedSpan {
  member: string;
  t0: number;
  t1: number;
  /** synthetic label the span is parked on */
  parkedId: string;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

function parkedIdFor(ids: IdsV1, member: string, t0: number): string {
  const taken = new Set([...ids.split.map((s) => s.newId), ...ids.exclude, ...ids.merge.flat()]);
  const digits = member.replace(/\D/g, '') || '0';
  let id = `t9${digits}${Math.round(t0 * 1000)}`;
  while (taken.has(id)) id += '0';
  return id;
}

/** Spans already excluded through this helper (recognised by the split / split-back / exclude triple). */
export function excludedSpans(ids: IdsV1): ExcludedSpan[] {
  const out: ExcludedSpan[] = [];
  ids.split.forEach((a, i) => {
    if (!ids.exclude.includes(a.newId)) return;
    const back = ids.split.find((b, j) => j > i && b.id === a.newId && b.newId === a.id);
    if (!back) return;
    out.push({ member: a.id, t0: round3(a.at + PAD), t1: round3(back.at + PAD), parkedId: a.newId });
  });
  return out.sort((x, y) => x.t0 - y.t0);
}

export function isSpanExcluded(ids: IdsV1, member: string, t0: number, t1: number): boolean {
  return excludedSpans(ids).some((s) => s.member === member && Math.abs(s.t0 - t0) <= NEAR && Math.abs(s.t1 - t1) <= NEAR);
}

export function withSpanExcluded(ids: IdsV1, member: string, t0: number, t1: number): IdsV1 {
  if (!(t1 > t0) || isSpanExcluded(ids, member, t0, t1)) return ids;
  const parked = parkedIdFor(ids, member, t0);
  return {
    ...ids,
    split: [...ids.split, { id: member, at: round3(t0 - PAD), newId: parked }, { id: parked, at: round3(t1 - PAD), newId: member }],
    exclude: [...ids.exclude, parked],
  };
}

export function withSpanRestored(ids: IdsV1, parkedId: string): IdsV1 {
  return {
    ...ids,
    split: ids.split.filter((s) => s.newId !== parkedId && s.id !== parkedId),
    exclude: ids.exclude.filter((e) => e !== parkedId),
  };
}
