import type { IdsV1, IdUncertainSpan, Member } from '@kc/shared-domain';
import { ID_UNCERTAIN_THRESHOLD } from '@kc/shared-domain';
import { memberName } from './ids.ts';

/** Plain-Korean cause of an identity doubt. Unknown tokens (a newer analyzer) fall back to the generic text. */
const REASON_TEXT: Record<string, string> = {
  'ambiguous-stitch': '끊겼다 다시 잡힌 사람을 이 번호에 이을 때, 다른 사람과 구분하기 어려웠어요',
  crossing: '사람들이 겹치거나 교차해서 번호가 서로 바뀌었을 수 있어요',
  'long-gap': '오래 안 보이다가 다시 나타나서 같은 사람인지 확실하지 않아요',
  'weak-continuity': '이동 경로가 이어진다는 근거가 약해요',
};
const GENERIC_REASON = '이 번호가 맞는지 확실하지 않아요';

export function idReasonText(reason: string): string {
  return REASON_TEXT[reason] ?? GENERIC_REASON;
}

/** What the analyzer does NOT grade for a member while its identity is in doubt (analyze.py ID_MIN_CONF). */
export const ID_UNGRADED_TEXT =
  '이 구간에서는 번호가 다른 사람과 바뀌었을 수 있어서, 해당 단원의 박자(타이밍)와 대형(위치) 점수는 계산하지 않았어요. 팔·다리 각도 판정은 그대로예요.';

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
