'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { IdsV1 } from '@kc/shared-domain';
import { excludedSpans, isSpanExcluded } from '@/lib/analysis/id-exclude';
import { ID_SPAN_TOP, activeIdSpans, groupIdSpansByMember, ID_UNGRADED_TEXT, idSpanMembers, idSpanRows, prioritizeIdSpans, type IdSpanRow } from '@/lib/analysis/id-uncertain';
import { memberName } from '@/lib/analysis/ids';
import type { AnalysisModel } from '@/lib/analysis/model';

function span(t0: number, t1: number): string {
  return `${t0.toFixed(1)}–${t1.toFixed(1)}초`;
}

/**
 * "ID 확인 필요": time spans where the analyzer is not sure a member label belongs to the right person
 * (`events.idUncertain`). Jump-to-time per row; the (?) explains what is and is not graded there.
 */
export function IdUncertainCard({ model, ids, time, busy, onSeek, onExclude, onRestore }: {
  model: AnalysisModel;
  ids: IdsV1;
  time: number;
  /** a recalculation is running: decisions are disabled until it finishes */
  busy: boolean;
  onSeek: (t: number) => void;
  /** "이 사람 아님": the person labelled this member in this span is not the member */
  onExclude: (row: IdSpanRow) => void;
  onRestore: (parkedId: string) => void;
}) {
  const spans = model.analysis.events.idUncertain;
  const rows = useMemo(() => idSpanRows(spans, model.members, ids), [spans, model.members, ids]);
  const [help, setHelp] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const active = useMemo(() => new Set(activeIdSpans(rows, time).map((r) => r.key)), [rows, time]);
  // the row to keep in view: the one playing now, else the next one coming up (else the last)
  const anchor = useMemo(() => {
    const now = rows.find((r) => active.has(r.key)) ?? rows.find((r) => r.t0 >= time) ?? rows[rows.length - 1];
    return now?.key ?? null;
  }, [rows, active, time]);
  useEffect(() => {
    const list = listRef.current;
    if (!list || !anchor) return;
    const el = list.querySelector<HTMLElement>(`[data-key="${anchor}"]`);
    if (!el) return;
    // scroll only the list itself (never the page)
    if (el.offsetTop < list.scrollTop || el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTo({ top: Math.max(0, el.offsetTop - 4), behavior: 'smooth' });
    }
  }, [anchor]);
  const parked = useMemo(() => excludedSpans(ids), [ids]);
  if (rows.length === 0 && parked.length === 0) return null;
  const nameOf = (id: string) => {
    const m = model.memberById.get(id);
    return m ? memberName(m, ids) : id;
  };
  const members = idSpanMembers(rows);
  const decided = new Set(rows.filter((r) => isSpanExcluded(ids, r.memberId, r.t0, r.t1)).map((r) => r.key));
  const { top, rest } = prioritizeIdSpans(rows, ID_SPAN_TOP, decided);
  const shownRows = showAll ? rows : top;
  const groups = groupIdSpansByMember(shownRows);

  return (
    <section className="panel border-l-2 border-l-[#F5C84B] p-3.5" data-testid="id-uncertain">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-bold">{rows.length > 0 ? `번호 확인 필요 · ${rows.length}곳` : '번호 확인'}</div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            {rows.length > 0 ? `${members}명의 번호가 다른 사람과 바뀌었을 수 있는 구간이에요. 영상에서는 점선으로 흐리게 보여요.` : '더 확인할 구간이 없어요.'}
          </p>
        </div>
        <button
          type="button"
          className="grid size-7 shrink-0 place-items-center rounded-full border border-line2 text-[12px] font-bold text-muted transition-colors hover:bg-hover hover:text-ink"
          aria-expanded={help}
          aria-label="이 구간에서 무엇을 평가하지 않나요?"
          title={ID_UNGRADED_TEXT}
          onClick={() => setHelp((v) => !v)}
          data-testid="id-uncertain-help"
        >
          ?
        </button>
      </div>
      {help && (
        <p className="mt-2 rounded-lg border border-line2 bg-black/30 p-2.5 text-[12px] leading-relaxed text-muted" data-testid="id-uncertain-explain">
          {ID_UNGRADED_TEXT}
        </p>
      )}
      {rows.length > 0 && (
        <div className="mt-2.5">
          {!showAll && <div className="mb-1.5 text-[11.5px] font-semibold text-faint">가장 헷갈리는 {top.length}곳부터 보여드려요</div>}
          <div ref={listRef} className={`relative space-y-2.5 ${showAll ? 'max-h-[320px] overflow-y-auto pr-1' : ''}`} data-testid="id-uncertain-list">
            {groups.map((g) => (
              <div key={g.memberId} data-group={g.memberId}>
                <div className="mb-1 flex items-center gap-1.5 text-[12px] font-bold">
                  <span className="size-2 rounded-full" style={{ background: g.color ?? '#8A90A2' }} />
                  {g.name}
                  <span className="font-medium text-faint">{g.rows.length}곳</span>
                </div>
                <ul className="space-y-1.5">
                  {g.rows.map((r) => {
                    const done = isSpanExcluded(ids, r.memberId, r.t0, r.t1);
                    return (
                      <li key={r.key} data-key={r.key} className={`panel-raised flex items-stretch transition-colors ${active.has(r.key) ? '!border-[#F5C84B]' : ''}`}>
                        <button
                          type="button"
                          onClick={() => onSeek(Math.max(0, r.t0 - 0.3))}
                          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-l-[inherit] px-3 py-2 text-left text-[12.5px] hover:bg-hover"
                          data-testid="id-uncertain-row"
                          data-member={r.memberId}
                          data-t0={r.t0}
                          data-reason={r.reason}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-baseline gap-x-2">
                              <span className="tabular-nums font-semibold">{span(r.t0, r.t1)}</span>
                              <span className="text-[11.5px] font-semibold text-[#F5C84B]">{r.reasonLabel}</span>
                            </span>
                            <span className="block text-faint">{r.reasonText}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || done}
                          onClick={() => onExclude(r)}
                          title={`이 구간에서 ${r.name}(으)로 잡힌 사람은 ${r.name}이(가) 아니에요. 그 구간의 이 사람을 분석에서 빼요`}
                          className="w-[84px] shrink-0 whitespace-nowrap border-l border-line px-2 text-[11.5px] font-semibold text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-45"
                          data-testid="id-exclude"
                        >
                          {done ? '제외함' : '이 사람 아님'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
          {rest.length > 0 && (
            <button type="button" className="mt-2 text-[12px] font-semibold text-accent hover:underline" onClick={() => setShowAll((v) => !v)} data-testid="id-uncertain-more" aria-expanded={showAll}>
              {showAll ? '중요한 곳만 보기' : `나머지 ${rest.length}곳 더 보기`}
            </button>
          )}
        </div>
      )}
      {parked.length > 0 && (
        <div className="mt-3 border-t border-line pt-2.5" data-testid="id-excluded">
          <div className="text-[11.5px] font-semibold text-faint">제외한 구간 {parked.length}곳 · 점수에서 빠져 있어요</div>
          <ul className="mt-1.5 space-y-1.5">
            {parked.map((p) => (
              <li key={p.parkedId} className="flex items-center justify-between gap-2 text-[12.5px]">
                <button type="button" className="min-w-0 truncate text-left text-muted hover:text-ink" onClick={() => onSeek(Math.max(0, p.t0 - 0.3))}>
                  {nameOf(p.member)} · {span(p.t0, p.t1)}
                </button>
                <button type="button" disabled={busy} className="btn !h-7 shrink-0 !px-2.5 !text-[12px] disabled:opacity-50" onClick={() => onRestore(p.parkedId)} data-testid="id-restore">
                  되돌리기
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
