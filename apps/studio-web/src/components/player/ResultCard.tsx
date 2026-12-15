'use client';

import type { IdsV1 } from '@kc/shared-domain';
import { memberName } from '@/lib/analysis/ids';
import { formatBarCount } from '@/lib/analysis/format';
import { memberStats, type AnalysisModel } from '@/lib/analysis/model';
import { GRADE_COLORS, GRADE_LABELS_KO, scoreColor } from '@/lib/overlay/grades';

export function ResultCard({ model, ids, onReplay, onBest, onClose }: { model: AnalysisModel; ids: IdsV1; onReplay: () => void; onBest: (() => void) | null; onClose: () => void }) {
  const s = model.analysis.summary;
  const stats = model.members.map((m) => ({ m, st: memberStats(model, m.id) })).filter((x) => x.st.total !== null);
  const best = stats.length ? stats.reduce((a, b) => ((b.st.total as number) > (a.st.total as number) ? b : a)) : null;
  const worst = stats.length > 1 ? stats.reduce((a, b) => ((b.st.total as number) < (a.st.total as number) ? b : a)) : null;
  const weakest = (['arm', 'leg', 'timing'] as const)
    .map((k) => ({ k, v: s[k] }))
    .filter((x): x is { k: 'arm' | 'leg' | 'timing'; v: number } => x.v !== null)
    .sort((a, b) => a.v - b.v)[0];
  const label = { arm: '팔 각도', leg: '다리 각도', timing: '박자' } as const;
  const bestBar = model.bestBar !== null ? model.bars.find((b) => b.bar === model.bestBar) : null;
  const sub = [
    ['팔', s.arm],
    ['다리', s.leg],
    ['박자', s.timing],
    ['대형', s.formation],
  ] as const;
  return (
    <div data-stage-ui className="animate-pop absolute inset-0 z-20 flex overflow-y-auto bg-stage/60 p-3 sm:p-5" onClick={(e) => e.stopPropagation()}>
      <div className="panel-raised m-auto w-full max-w-[460px] p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <div className="label">최종 결과</div>
          <button type="button" onClick={onClose} className="grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" aria-label="닫기">
            <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>
        <div className="mt-2 flex items-end gap-3">
          {s.total === null && s.coverage && !s.coverage.sufficient ? (
            <>
              <div className="text-[32px] font-bold leading-[1.05] tracking-[-0.02em] text-muted">근거 부족</div>
              <div className="mb-1 text-[13px] leading-snug text-muted">
                {s.coverage.judged}/{s.coverage.total} 구간만 판정됨
                <br />
                {model.bars.length}개 8카운트
              </div>
            </>
          ) : (
            <>
              <div className="text-[40px] sm:text-[52px] font-bold leading-[0.9] tracking-[-0.04em] tabular-nums" style={{ color: s.total === null ? undefined : scoreColor(s.total) }}>
                {s.total === null ? '–' : s.total.toFixed(1)}
                <span className="ml-1 text-[24px] font-semibold">%</span>
              </div>
              <div className="mb-1 text-[13px] leading-snug text-muted">
                팀 평균 싱크
                <br />
                {model.bars.length}개 8카운트
              </div>
            </>
          )}
        </div>
        <div className="mt-5 grid grid-cols-4 divide-x divide-line rounded-lg border border-line">
          {sub.map(([k, v]) => (
            <div key={k} className="px-2 py-2.5 text-center">
              <div className="text-[12px] text-faint">{k}</div>
              <div className="mt-0.5 text-[19px] font-semibold tabular-nums" style={{ color: v === null ? undefined : scoreColor(v) }}>{v === null ? '–' : v.toFixed(0)}</div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
          {(['PERFECT', 'GREAT', 'GOOD', 'MISS'] as const).map((g) => (
            <span key={g} className="flex items-center gap-1.5 text-muted">
              <span className="size-2 rounded-full" style={{ background: GRADE_COLORS[g] }} />
              {GRADE_LABELS_KO[g]} <b className="font-semibold tabular-nums text-fg">{s.gradeCounts[g]}</b>
            </span>
          ))}
        </div>
        <div className="mt-4 space-y-1 border-t border-line pt-3.5 text-[13px] leading-relaxed text-muted">
          {best && <div><b className="font-semibold text-fg">{memberName(best.m, ids)}</b> 님이 가장 안정적이었어요 ({(best.st.total as number).toFixed(1)}%).</div>}
          {worst && weakest && <div>팀 전체로는 <b className="font-semibold text-fg">{label[weakest.k]}</b>이 가장 아쉬웠고, <b className="font-semibold text-fg">{memberName(worst.m, ids)}</b> 님 구간을 먼저 다시 보면 좋아요.</div>}
          {bestBar && <div>가장 잘 맞은 구간은 <b className="font-semibold text-fg">{formatBarCount(bestBar.bar, 1).replace(' 1카운트', '')}</b>입니다.</div>}
        </div>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button type="button" className="btn btn-primary flex-1" onClick={onReplay}>처음부터 다시 보기</button>
          {onBest && <button type="button" className="btn flex-1" onClick={onBest}>★ 베스트 8카운트 보기</button>}
        </div>
      </div>
    </div>
  );
}
