'use client';

import type { IdsV1 } from '@kc/shared-domain';
import { memberName } from '@/lib/analysis/ids';
import { formatBarCount } from '@/lib/analysis/format';
import { memberStats, type AnalysisModel } from '@/lib/analysis/model';
import { GRADE_COLORS, scoreColor } from '@/lib/overlay/grades';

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
    <div data-stage-ui className="animate-pop absolute inset-0 z-20 grid place-items-center bg-black/55 p-6 backdrop-blur-sm" onClick={(e) => e.stopPropagation()}>
      <div className="panel-raised w-full max-w-[520px] p-7 shadow-[var(--shadow-pop)]">
        <div className="flex items-center justify-between">
          <div className="eyebrow">최종 결과</div>
          <button type="button" onClick={onClose} className="text-faint hover:text-fg" aria-label="닫기">✕</button>
        </div>
        <div className="mt-3 flex items-end gap-3">
          {s.total === null && s.coverage && !s.coverage.sufficient ? (
            <>
              <div className="text-[36px] font-black leading-[1.05] tracking-tight text-muted">
                근거 부족
              </div>
              <div className="mb-1 text-[13px] leading-snug text-muted">
                {s.coverage.judged}/{s.coverage.total} 구간만 판정됨<br />{model.bars.length}개 8카운트
              </div>
            </>
          ) : (
            <>
              <div className="text-[76px] font-black leading-[0.85] tracking-tighter" style={{ color: scoreColor(s.total) }}>
                {s.total === null ? '–' : s.total.toFixed(1)}
                <span className="ml-1 text-[28px] opacity-60">%</span>
              </div>
              <div className="mb-1 text-[13px] leading-snug text-muted">팀 평균 싱크<br />{model.bars.length}개 8카운트</div>
            </>
          )}
        </div>
        <div className="mt-6 grid grid-cols-4 gap-2">
          {sub.map(([k, v]) => (
            <div key={k} className="rounded-xl bg-white/4 p-3 text-center">
              <div className="text-[11.5px] font-medium text-faint">{k}</div>
              <div className="mt-0.5 text-[20px] font-extrabold" style={{ color: scoreColor(v) }}>{v === null ? '–' : v.toFixed(0)}</div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-[12.5px]">
          {(['PERFECT', 'GREAT', 'GOOD', 'MISS'] as const).map((g) => (
            <span key={g} className="chip" style={{ color: GRADE_COLORS[g] }}>{g} {s.gradeCounts[g]}</span>
          ))}
        </div>
        <div className="mt-5 space-y-1.5 text-[13.5px] leading-relaxed text-muted">
          {best && <div><b className="text-fg">{memberName(best.m, ids)}</b> 님이 가장 안정적이었어요 ({(best.st.total as number).toFixed(1)}%).</div>}
          {worst && weakest && <div>팀 전체로는 <b className="text-fg">{label[weakest.k]}</b>이 가장 아쉬웠고, <b className="text-fg">{memberName(worst.m, ids)}</b> 님 구간을 먼저 다시 보면 좋아요.</div>}
          {bestBar && <div>가장 잘 맞은 구간은 <b className="text-fg">{formatBarCount(bestBar.bar, 1).replace(' 1카운트', '')}</b>입니다.</div>}
        </div>
        <div className="mt-6 flex gap-2">
          <button type="button" className="btn btn-primary flex-1" onClick={onReplay}>처음부터 다시 보기</button>
          {onBest && <button type="button" className="btn flex-1" onClick={onBest}>★ 베스트 8카운트 보기</button>}
        </div>
      </div>
    </div>
  );
}
