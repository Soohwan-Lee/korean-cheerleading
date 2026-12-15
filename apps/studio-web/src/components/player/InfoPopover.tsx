'use client';

import { useEffect, useRef, useState } from 'react';
import type { AnalysisModel } from '@/lib/analysis/model';
import { GRADE_COLORS, GRADE_LABELS_KO } from '@/lib/overlay/grades';

/** Judgement thresholds, kept out of the main layout and shown on demand. */
export function InfoPopover({ model }: { model: AnalysisModel }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  const th = model.analysis.judgements.thresholds;
  const rows: [string, number[], string][] = [
    ['팔 각도', th.arm, '°'],
    ['다리 각도', th.leg, '°'],
    ['박자', th.timing, '초'],
    ['위치', th.position, 'm'],
  ];
  return (
    <div ref={ref} className="relative">
      <button type="button" className="chip" data-on={open} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <svg viewBox="0 0 20 20" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="10" cy="10" r="8" /><path d="M10 9v5M10 6.3v.1" /></svg>
        판정 기준
      </button>
      {open && (
        <div className="panel-raised animate-pop absolute right-0 top-full z-40 mt-2 w-[340px] p-4 max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:mt-0 max-sm:w-auto">
          <div className="text-[13.5px] font-semibold">판정 기준 <span className="font-normal text-faint">· 반박자마다 판정</span></div>
          <table className="mt-3 w-full text-[12.5px]">
            <thead>
              <tr className="text-faint">
                <th className="pb-2 text-left font-semibold" />
                {(['PERFECT', 'GREAT', 'GOOD'] as const).map((g) => (
                  <th key={g} className="pb-2 text-right font-semibold" style={{ color: GRADE_COLORS[g] }}>{GRADE_LABELS_KO[g]}<span className="block text-[10.5px] font-medium text-faint">{g}</span></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, v, unit]) => (
                <tr key={name} className="border-t border-line">
                  <td className="py-1.5 text-muted">{name}</td>
                  {v.slice(0, 3).map((x, i) => (
                    <td key={i} className="py-1.5 text-right font-medium tabular-nums">≤ {x}{unit}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[11.5px] leading-relaxed text-faint">이 값은 분석 파일에 기록된 기준입니다. 이 기준보다 크게 틀리면 MISS(미스)입니다. 가려짐·역할 제외 구간은 판정하지 않습니다.</p>
        </div>
      )}
    </div>
  );
}
