'use client';

import type { Hud } from '@/lib/analysis/hud';
import { formatBarCount } from '@/lib/analysis/format';
import { GRADE_COLORS, GRADE_LABELS_KO, scoreColor } from '@/lib/overlay/grades';
import { useAnimatedNumber } from './useAnimatedNumber';

const TONE: Record<string, string> = {
  same: 'border-accent/40 bg-accent-soft text-[#d6d9ff]',
  mirror: 'border-[#4F8CFF]/45 bg-[#4F8CFF]/15 text-[#bcd3ff]',
  shift: 'border-[#B28CFF]/45 bg-[#B28CFF]/15 text-[#dccbff]',
  route: 'border-[#FF7AC6]/45 bg-[#FF7AC6]/15 text-[#ffc4e6]',
  excluded: 'border-line2 bg-white/5 text-muted',
  ref: 'border-[#F5C84B]/50 bg-[#F5C84B]/14 text-[#ffe3a0]',
};

export function ComparePill({ hud }: { hud: Hud }) {
  return (
    <span className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-semibold ${TONE[hud.compare.tone]}`}>
      <span className="size-1.5 rounded-full bg-current opacity-80" />
      {hud.compare.text}
    </span>
  );
}

export function TeamCard({ hud, coach }: { hud: Hud; coach: boolean }) {
  const shown = useAnimatedNumber(hud.teamLive);
  const color = scoreColor(shown);
  const grade = hud.grade;
  return (
    <section className="panel relative overflow-hidden p-5">
      <div
        className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full opacity-25 blur-3xl transition-colors duration-300"
        style={{ background: grade ? GRADE_COLORS[grade] : '#7c83ff' }}
      />
      <div className="relative flex items-center justify-between">
        <div className="eyebrow">팀 싱크</div>
        <div className="text-[12px] font-semibold text-muted">{hud.count ? formatBarCount(hud.count.bar, hud.count.count) : '재생 전'}</div>
      </div>
      <div className="relative mt-2 flex items-end gap-4">
        <div className={`font-black leading-[0.9] tracking-tighter ${coach ? 'text-[84px]' : 'text-[64px]'}`} style={{ color }}>
          {shown === null ? <span className={`font-bold tracking-tight text-faint ${coach ? 'text-[30px]' : 'text-[24px]'}`}>아직 없음</span> : shown.toFixed(1)}
          {shown !== null && <span className={`ml-1 font-extrabold opacity-60 ${coach ? 'text-[32px]' : 'text-[24px]'}`}>%</span>}
        </div>
        <div className="mb-1.5 flex flex-col items-start gap-1.5">
          <div className="text-[10.5px] font-semibold tracking-wide text-faint">이번 박 판정</div>
          <div className="text-[19px] font-extrabold leading-none tracking-tight" style={{ color: grade ? GRADE_COLORS[grade] : '#646b7d' }}>
            {grade ?? '–'}
            <span className="ml-1.5 text-[12px] font-semibold opacity-60">{grade ? GRADE_LABELS_KO[grade] : ''}</span>
          </div>
          {hud.combo >= 2 && (
            <div className="rounded-md bg-perfect/15 px-2 py-0.5 text-[11.5px] font-extrabold tracking-wide text-perfect">{hud.combo} COMBO</div>
          )}
        </div>
      </div>
      <div className="relative mt-4 flex flex-wrap items-center gap-2">
        <ComparePill hud={hud} />
      </div>
      <div className="relative mt-3 truncate text-[13px] text-muted">{hud.line}</div>
    </section>
  );
}
