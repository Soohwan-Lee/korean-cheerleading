'use client';

import type { AnalysisSummary } from '@kc/shared-domain';
import type { Hud } from '@/lib/analysis/hud';
import { formatBarCount } from '@/lib/analysis/format';
import { GRADE_COLORS, GRADE_LABELS_KO, scoreColor } from '@/lib/overlay/grades';
import { useAnimatedNumber } from './useAnimatedNumber';

// what the comparison is against right now: neutral chip, a coloured dot says which kind
const TONE: Record<string, { box: string; dot: string }> = {
  same: { box: 'border-line2 bg-surface text-fg', dot: '#13795B' },
  mirror: { box: 'border-line2 bg-surface text-fg', dot: '#3F6CC9' },
  shift: { box: 'border-line2 bg-surface text-fg', dot: '#7A57C6' },
  route: { box: 'border-line2 bg-surface text-fg', dot: '#C2558B' },
  excluded: { box: 'border-line bg-subtle text-muted', dot: '#8B8B96' },
  ref: { box: 'border-warn/30 bg-warn-soft text-warn', dot: '#A8670A' },
};

export function ComparePill({ hud }: { hud: Hud }) {
  const tone = TONE[hud.compare.tone] ?? TONE.excluded;
  return (
    <span className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-medium ${tone.box}`}>
      <span className="size-1.5 rounded-full" style={{ background: tone.dot }} />
      {hud.compare.text}
    </span>
  );
}

export const TEAM_SYNC_HELP = '팀 싱크는 같은 박자에 멤버들의 팔·다리 각도와 타이밍이 서로 얼마나 같은지를 반박자마다 0~100으로 매긴 점수예요. 높을수록 칼군무에 가까워요.';

/**
 * The one number a first-time viewer needs: the whole-video team sync, with what it means in one line.
 * Below it, the live state at the playhead (this beat's grade and the running score).
 */
export function TeamCard({ hud, summary, big, detail }: { hud: Hud; summary: AnalysisSummary; big: boolean; detail: boolean }) {
  const live = useAnimatedNumber(hud.teamLive);
  const total = summary.total;
  const thin = total === null && summary.coverage && !summary.coverage.sufficient ? summary.coverage : null;
  const grade = hud.grade;
  return (
    <section className="side-section" data-testid="team-card">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="side-title">팀 싱크</span>
          <span className="help-dot" title={TEAM_SYNC_HELP} aria-label={TEAM_SYNC_HELP} role="img">?</span>
        </div>
        <span className="text-[12px] text-faint">영상 전체</span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-3">
        {thin ? (
          <div className={`font-bold leading-none tracking-[-0.02em] text-muted ${big ? 'text-[44px]' : 'text-[34px]'}`}>근거 부족</div>
        ) : (
          <div className={`font-bold leading-none tracking-[-0.035em] tabular-nums ${big ? 'text-[80px]' : 'text-[56px]'}`} style={{ color: total === null ? undefined : scoreColor(total) }}>
            {total === null ? '–' : total.toFixed(1)}
            {total !== null && <span className={`ml-1 font-semibold ${big ? 'text-[30px]' : 'text-[22px]'}`}>%</span>}
          </div>
        )}
      </div>
      <p className={`mt-2 leading-snug text-muted ${big ? 'text-[14px]' : 'text-[12.5px]'}`}>
        {thin ? `판정할 수 있었던 구간이 적어요 (${thin.judged}/${thin.total}). 점수 대신 연습할 곳을 참고하세요.` : '멤버들이 같은 박자에 같은 동작을 한 정도예요 (0–100).'}
      </p>

      <div className="mt-3.5 flex items-center justify-between gap-3 rounded-lg bg-subtle px-3 py-2.5" data-testid="team-live">
        {hud.wi < 0 ? (
          <span className="text-[12.5px] text-muted">재생하면 박자마다 판정이 여기 나와요</span>
        ) : (
          <>
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="text-[12px] text-faint">{hud.count ? formatBarCount(hud.count.bar, hud.count.count) : '지금'}</span>
              <span className={`font-semibold ${big ? 'text-[18px]' : 'text-[14px]'}`} style={{ color: grade ? GRADE_COLORS[grade] : undefined }}>
                {grade ? GRADE_LABELS_KO[grade] : <span className="font-medium text-faint">판정 없음</span>}
              </span>
              {hud.combo >= 2 && <span className="truncate text-[12px] font-medium tabular-nums text-perfect">{hud.combo}연속</span>}
            </span>
            <span className="shrink-0 text-[12px] tabular-nums text-muted">
              여기까지 <span className="font-semibold" style={{ color: live === null ? undefined : scoreColor(live) }}>{live === null ? '–' : `${live.toFixed(1)}%`}</span>
            </span>
          </>
        )}
      </div>
      {detail && hud.wi >= 0 && <div className="mt-2 truncate text-[12px] text-muted">{hud.line}</div>}
    </section>
  );
}
