'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/** One numbered step of the "노래 -> 인원·난이도 -> 만들기" bar. */
export function Step({ n, label, children, done = false }: { n: number; label: string; children: ReactNode; done?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <span className="flex items-center gap-2">
        <span className={`grid size-6 shrink-0 place-items-center rounded-full text-[12px] font-bold ${done ? 'bg-accent text-white' : 'bg-accent-soft text-accent-ink'}`}>{n}</span>
        <span className="whitespace-nowrap text-[13px] font-semibold text-fg">{label}</span>
      </span>
      {children}
    </div>
  );
}

export function StepArrow() {
  return (
    <svg viewBox="0 0 16 16" className="hidden size-4 shrink-0 text-line2 lg:block" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m6 3.5 4.5 4.5L6 12.5" />
    </svg>
  );
}

/** A labelled setting inside the 고급 설정 panel: title, one-line explanation, control. */
export function Setting({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] font-semibold text-fg">{title}</div>
      {hint && <p className="mt-0.5 text-[12px] leading-snug text-faint">{hint}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** Both downloads behind one button, each with what it is for. */
export function ExportMenu({ disabled, onSheet, onReference }: { disabled: boolean; onSheet: () => void; onReference: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const item = (title: string, hint: string, run: () => void, testId: string) => (
    <button
      type="button"
      role="menuitem"
      className="flex w-full flex-col rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-subtle"
      onClick={() => {
        run();
        setOpen(false);
      }}
      data-testid={testId}
    >
      <span className="text-[13px] font-medium text-fg">{title}</span>
      <span className="mt-0.5 text-[11.5px] leading-snug text-faint">{hint}</span>
    </button>
  );
  return (
    <div ref={ref} className="relative">
      <button type="button" className="btn" disabled={disabled} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((v) => !v)} data-testid="export">
        <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 12.5h10" />
        </svg>
        내보내기
      </button>
      {open && (
        <div className="panel-raised animate-pop absolute right-0 top-full z-40 mt-2 w-[300px] p-1.5 max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:mt-0 max-sm:w-auto" role="menu">
          {item('8카운트표 받기', '연습 때 나눠 줄 8카운트별 동작표예요 (.md)', onSheet, 'export-sheet')}
          {item('기준 안무 파일 받기', '분석 화면의 "기준 안무와 비교"에서 불러와 단원별로 비교해요 (.json)', onReference, 'export-reference')}
        </div>
      )}
    </div>
  );
}
