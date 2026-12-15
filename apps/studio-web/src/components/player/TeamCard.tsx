'use client';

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

export function TeamCard({ hud, coach }: { hud: Hud; coach: boolean }) {
  const shown = useAnimatedNumber(hud.teamLive);
  const color = scoreColor(shown);
  const grade = hud.grade;
  return (
    <section className="side-section">
      <div className="flex items-center justify-between">
        <div className="label">팀 싱크</div>
        <div className="text-[12px] tabular-nums text-faint">{hud.count ? formatBarCount(hud.count.bar, hud.count.count) : '재생 전'}</div>
      </div>
      <div className="mt-1 flex items-end justify-between gap-4">
        <div className={`font-bold leading-none tracking-[-0.035em] tabular-nums ${coach ? 'text-[72px]' : 'text-[56px]'}`} style={{ color: shown === null ? undefined : color }}>
          {shown === null ? <span className={`font-semibold tracking-[-0.02em] text-faint ${coach ? 'text-[28px]' : 'text-[22px]'}`}>아직 없음</span> : shown.toFixed(1)}
          {shown !== null && <span className={`ml-1 font-semibold ${coach ? 'text-[28px]' : 'text-[22px]'}`}>%</span>}
        </div>
        <div className="mb-1 text-right">
          <div className="text-[11.5px] text-faint">이번 박 판정</div>
          <div className="mt-1 text-[15px] font-semibold leading-none tracking-[-0.01em]" style={{ color: grade ? GRADE_COLORS[grade] : undefined }}>
            {grade ? GRADE_LABELS_KO[grade] : <span className="text-faint">–</span>}
          </div>
          {hud.combo >= 2 && <div className="mt-1.5 text-[11.5px] font-semibold tabular-nums text-perfect">{hud.combo}연속 퍼펙트</div>}
        </div>
      </div>
      <div className="mt-3 truncate text-[12.5px] text-muted">{hud.line}</div>
    </section>
  );
}
