import type { IdsV1, IdUncertainSpan, Member } from '@kc/shared-domain';
import { ID_UNCERTAIN_THRESHOLD } from '@kc/shared-domain';
import { memberName } from './ids.ts';

/** Plain-Korean cause of an identity doubt (short label + one sentence). Unknown tokens fall back to the generic text. */
const REASONS: Record<string, { label: string; text: string }> = {
  crossing: { label: '엇갈림', text: '사람들이 겹치거나 엇갈려서 번호가 서로 바뀌었을 수 있어요' },
  'ambiguous-stitch': { label: '다시 나타남', text: '잠깐 안 보였다 다시 나타났는데, 다른 사람과 구분하기 어려웠어요' },
  'long-gap': { label: '오래 안 보임', text: '오래 안 보이다가 다시 나타나서 같은 사람인지 확실하지 않아요' },
  'weak-continuity': { label: '연속성 약함', text: '위치·크기·모습이 이전과 달라서 같은 사람이라는 근거가 약해요' },
};
const GENERIC_REASON = { label: '확실하지 않음', text: '이 번호가 맞는지 확실하지 않아요' };

export function idReasonLabel(reason: string): string {
  return (REASONS[reason] ?? GENERIC_REASON).label;
}

export function idReasonText(reason: string): string {
  return (REASONS[reason] ?? GENERIC_REASON).text;
}

/** What the analyzer does NOT grade for a member while its identity is in doubt (analyze.py ID_MIN_CONF). */
export const ID_UNGRADED_TEXT =
  '이 구간은 타이밍·대형 점수를 매기지 않아요. 번호가 다른 사람과 바뀌었을 수 있어서, 그 단원의 박자와 위치 점수는 빼 두었어요. 팔·다리 각도 판정은 그대로예요.';

/** identity confidence (absent = fully confident) below the threshold means "label may be wrong". */
export function isIdUncertain(conf: number | null | undefined): boolean {
  return typeof conf === 'number' && conf < ID_UNCERTAIN_THRESHOLD;
}

export interface IdSpanRow {
  key: string;
  memberId: string;
  name: string;
  color: string | null;
  t0: number;
  t1: number;
  reason: string;
  reasonLabel: string;
  reasonText: string;
  minConfidence: number;
}

/** `events.idUncertain` as display rows sorted by time. Spans of members the analysis does not list are kept (named by id). */
export function idSpanRows(spans: readonly IdUncertainSpan[] | undefined, members: readonly Member[], ids: IdsV1): IdSpanRow[] {
  if (!spans?.length) return [];
  const byId = new Map(members.map((m) => [m.id, m]));
  return spans
    .map((s, i): IdSpanRow => {
      const m = byId.get(s.member);
      return {
        key: `${s.member}-${s.t0}-${i}`,
        memberId: s.member,
        name: m ? memberName(m, ids) : s.member,
        color: m?.color ?? null,
        t0: s.t0,
        t1: s.t1,
        reason: s.reason,
        reasonLabel: idReasonLabel(s.reason),
        reasonText: idReasonText(s.reason),
        minConfidence: s.minConfidence,
      };
    })
    .sort((a, b) => a.t0 - b.t0 || a.memberId.localeCompare(b.memberId));
}

/** How many distinct members are affected (for the headline). */
export function idSpanMembers(rows: readonly IdSpanRow[]): number {
  return new Set(rows.map((r) => r.memberId)).size;
}

/** Spans that contain `t` (used to highlight the row for the current time). */
export function activeIdSpans(rows: readonly IdSpanRow[], t: number): IdSpanRow[] {
  return rows.filter((r) => t >= r.t0 && t <= r.t1);
}
