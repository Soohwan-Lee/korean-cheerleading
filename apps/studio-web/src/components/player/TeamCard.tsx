'use client';

import type { AnalysisSummary } from '@kc/shared-domain';
import type { Hud } from '@/lib/analysis/hud';
import { TEAM_SYNC_HELP, formatBarCount } from '@/lib/analysis/format';
import { GRADE_LABELS_KO, gradeInk, scoreInk } from '@/lib/overlay/grades';
import { useAnimatedNumber } from './useAnimatedNumber';

// what the comparison is against right now: plain text with a coloured dot for the kind
const TONE: Record<string, { text: string; dot: string }> = {
  same: { text: 'text-muted', dot: 'var(--color-perfect)' },
  mirror: { text: 'text-muted', dot: '#7d9cf0' },
  shift: { text: 'text-muted', dot: '#a98bea' },
  route: { text: 'text-muted', dot: '#e08ab5' },
  excluded: { text: 'text-faint', dot: 'var(--color-faint)' },
  ref: { text: 'text-warn', dot: 'var(--color-warn)' },
};

export function ComparePill({ hud }: { hud: Hud }) {
  const tone = TONE[hud.compare.tone] ?? TONE.excluded;
  return (
    <span className={`inline-flex h-8 items-center gap-1.5 px-1 text-[12.5px] ${tone.text}`}>
      <span className="size-1.5 rounded-full" style={{ background: tone.dot }} />
      {hud.compare.text}
    </span>
  );
}

/**
 * The page's one display number: whole-video team sync, set neutral (Strava/Whoop style) with its meaning in one
 * line. Under a hairline, the live state at the playhead: this half-beat's grade and the running score.
 */
export function TeamCard({ hud, summary, big, detail }: { hud: Hud; summary: AnalysisSummary; big: boolean; detail: boolean }) {
  const live = useAnimatedNumber(hud.teamLive);
  const total = summary.total;
  const thin = total === null && summary.coverage && !summary.coverage.sufficient ? summary.coverage : null;
  const grade = hud.grade;
  return (
    <section className="px-5 pb-5 pt-5" data-testid="team-card">
      <div className="flex items-center justify-between">
        <span className="rail-label cursor-help underline decoration-line2 decoration-dotted underline-offset-4" title={TEAM_SYNC_HELP}>
          팀 싱크
        </span>
        <span className="text-[12px] text-faint">영상 전체</span>
      </div>
      {thin ? (
        <div className={`mt-2 font-[600] leading-none tracking-[-0.02em] text-muted ${big ? 'text-[40px]' : 'text-[30px]'}`}>근거 부족</div>
      ) : (
        <div className={`mt-2 font-[600] leading-none tracking-[-0.035em] tabular-nums text-fg ${big ? 'text-[72px]' : 'text-[44px]'}`}>
          {total === null ? '–' : total.toFixed(1)}
          {total !== null && <span className={`ml-1 font-[450] tracking-normal text-faint ${big ? 'text-[28px]' : 'text-[20px]'}`}>%</span>}
        </div>
      )}
      <p className={`mt-2.5 leading-snug text-muted ${big ? 'text-[15px]' : 'text-[12.5px]'}`}>
        {thin ? `판정할 수 있었던 구간이 적어요 (${thin.judged}/${thin.total}). 점수 대신 연습할 곳을 보세요.` : '같은 박자에 같은 동작을 한 정도예요.'}
      </p>

      <div className={`mt-4 flex items-center justify-between gap-3 border-t border-line pt-3 ${big ? 'text-[15px]' : 'text-[12.5px]'}`} data-testid="team-live">
        {hud.wi < 0 ? (
          <span className="text-faint">재생하면 박자마다 판정이 나와요</span>
        ) : (
          <>
            <span className="flex min-w-0 items-center gap-2">
              <span className="tabular-nums text-faint">{hud.count ? formatBarCount(hud.count.bar, hud.count.count) : '지금'}</span>
              {grade ? (
                <span className="flex items-center gap-1.5 font-[550] text-fg">
                  <span className="size-1.5 rounded-full" style={{ background: gradeInk(grade) }} />
                  {GRADE_LABELS_KO[grade]}
                </span>
              ) : (
                <span className="text-faint">판정 없음</span>
              )}
              {hud.combo >= 2 && <span className="truncate tabular-nums text-muted">{hud.combo}연속</span>}
            </span>
            <span className="shrink-0 tabular-nums text-faint">
              여기까지 <span className="font-[550]" style={{ color: live === null ? undefined : scoreInk(live) }}>{live === null ? '–' : live.toFixed(1)}</span>
            </span>
          </>
        )}
      </div>
      {detail && hud.wi >= 0 && <div className="mt-2 truncate text-[12px] text-muted">{hud.line}</div>}
    </section>
  );
}
