'use client';

import { useEffect, useMemo, type ReactNode } from 'react';
import type { IdsV1 } from '@kc/shared-domain';
import { excludedSpans } from '@/lib/analysis/id-exclude';
import { activeIdSpans, idSpanMembers, idSpanRows } from '@/lib/analysis/id-uncertain';
import type { AnalysisModel } from '@/lib/analysis/model';

/** Right-hand sheet over the side column (same frame as the member drawer). Escape closes it. */
export function SideSheet({ title, sub, onClose, children, footer, testId }: { title: string; sub?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; testId?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <aside className="animate-slide-in fixed inset-y-0 right-0 z-50 flex w-[min(420px,100vw)] flex-col overflow-hidden border-l border-line bg-surface shadow-[var(--shadow-pop)]" role="dialog" aria-label={title} data-testid={testId}>
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <div className="text-[16px] font-semibold tracking-[-0.01em]">{title}</div>
          {sub && <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{sub}</p>}
        </div>
        <button type="button" onClick={onClose} className="-mr-1.5 grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg" aria-label="닫기">
          <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
            <path d="m4 4 8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-3">{children}</div>
      {footer && <div className="border-t border-line px-5 py-3.5">{footer}</div>}
    </aside>
  );
}

/**
 * One calm row in place of the long "번호 확인" list: how many spans may have swapped member numbers,
 * whether the playhead is inside one right now, and a button that opens the full list in a side sheet.
 */
export function IdNotice({ model, ids, time, onOpen }: { model: AnalysisModel; ids: IdsV1; time: number; onOpen: () => void }) {
  const spans = model.analysis.events.idUncertain;
  const rows = useMemo(() => idSpanRows(spans, model.members, ids), [spans, model.members, ids]);
  const parked = useMemo(() => excludedSpans(ids), [ids]);
  if (rows.length === 0 && parked.length === 0) return null;
  const now = activeIdSpans(rows, time).length > 0;
  const people = idSpanMembers(rows);
  return (
    <section className="px-3 py-2">
      <button type="button" onClick={onOpen} className="group flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors duration-100 hover:bg-subtle" data-testid="id-notice">
        <span className={`size-1.5 shrink-0 rounded-full ${rows.length > 0 ? 'bg-warn' : 'bg-faint'}`} />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] text-fg">
            {rows.length > 0 ? `번호가 헷갈린 곳 ${rows.length}곳` : `제외한 구간 ${parked.length}곳`}
            {now && <span className="ml-2 text-[12px] text-warn">지금 장면</span>}
          </span>
          <span className="block text-[12px] leading-snug text-faint">
            {rows.length > 0 ? `${people}명의 번호가 다른 사람과 바뀌었을 수 있어요` : '점수에서 빠져 있어요'}
          </span>
        </span>
        <span className="shrink-0 text-[12.5px] text-muted group-hover:text-fg">확인 ›</span>
      </button>
    </section>
  );
}

/** The full "번호 확인" list in a side sheet, with a way into the on-video editor. */
export function IdReviewSheet({ model, ids, onClose, onEditor, children }: { model: AnalysisModel; ids: IdsV1; onClose: () => void; onEditor: () => void; children: ReactNode }) {
  const spans = model.analysis.events.idUncertain;
  const rows = useMemo(() => idSpanRows(spans, model.members, ids), [spans, model.members, ids]);
  const people = idSpanMembers(rows);
  return (
    <SideSheet
      title={rows.length > 0 ? `번호가 헷갈린 곳 ${rows.length}곳` : '번호 확인'}
      sub={
        rows.length > 0
          ? `${people}명의 번호가 다른 사람과 바뀌었을 수 있어요. 줄을 누르면 그 장면으로 가요. 다른 사람이 잡혔다면 "이 사람 아님"을 눌러 점수에서 빼요.`
          : '더 확인할 구간이 없어요. 뺀 구간은 아래에서 되돌릴 수 있어요.'
      }
      onClose={onClose}
      testId="review-sheet"
      footer={
        <button type="button" className="btn w-full" onClick={onEditor}>
          영상에서 직접 번호 고치기
        </button>
      }
    >
      {children}
    </SideSheet>
  );
}
