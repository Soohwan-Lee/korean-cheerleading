'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { IdsV1 } from '@kc/shared-domain';
import { activeIdSpans, ID_UNGRADED_TEXT, idSpanMembers, idSpanRows } from '@/lib/analysis/id-uncertain';
import type { AnalysisModel } from '@/lib/analysis/model';

function span(t0: number, t1: number): string {
  return `${t0.toFixed(1)}–${t1.toFixed(1)}초`;
}

/**
 * "ID 확인 필요": time spans where the analyzer is not sure a member label belongs to the right person
 * (`events.idUncertain`). Jump-to-time per row; the (?) explains what is and is not graded there.
 */
export function IdUncertainCard({ model, ids, time, onSeek }: {
  model: AnalysisModel;
  ids: IdsV1;
  time: number;
  onSeek: (t: number) => void;
}) {
  const spans = model.analysis.events.idUncertain;
  const rows = useMemo(() => idSpanRows(spans, model.members, ids), [spans, model.members, ids]);
  const [help, setHelp] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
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
  if (rows.length === 0) return null;
  const members = idSpanMembers(rows);

  return (
    <section className="panel border-l-2 border-l-[#F5C84B] p-3.5" data-testid="id-uncertain">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-bold">ID 확인 필요 · {rows.length}곳</div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            {members}명의 번호가 다른 사람과 바뀌었을 수 있는 구간이에요. 영상에서는 점선으로 흐리게 보여요.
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
      <ul ref={listRef} className="relative mt-2.5 max-h-[236px] space-y-1.5 overflow-y-auto pr-1" data-testid="id-uncertain-list">
        {rows.map((r) => (
          <li key={r.key} data-key={r.key}>
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, r.t0 - 0.3))}
              className={`panel-raised flex w-full items-start gap-2.5 px-3 py-2 text-left text-[12.5px] transition-colors hover:border-line2 hover:bg-hover ${active.has(r.key) ? '!border-[#F5C84B]' : ''}`}
              data-testid="id-uncertain-row"
              data-member={r.memberId}
              data-t0={r.t0}
              data-reason={r.reason}
            >
              <span className="mt-1 size-2 shrink-0 rounded-full" style={{ background: r.color ?? '#8A90A2' }} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-semibold">{r.name}</span>
                  <span className="tabular-nums text-muted">{span(r.t0, r.t1)}</span>
                </span>
                <span className="block text-faint">{r.reasonText}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
