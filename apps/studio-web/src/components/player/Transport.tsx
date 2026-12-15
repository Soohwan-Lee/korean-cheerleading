'use client';

import { formatBarCount, formatTime } from '@/lib/analysis/format';

export interface ToggleState {
  skeleton: boolean;
  labels: boolean;
  fx: boolean;
  memberColor: boolean;
  slow: boolean;
  loop: boolean;
  metronome: boolean;
  editor: boolean;
}

interface Props {
  playing: boolean;
  time: number;
  duration: number;
  count: { bar: number; count: number } | null;
  toggles: ToggleState;
  onToggle: <K extends keyof ToggleState>(key: K) => void;
  onPlay: () => void;
  coach?: boolean;
}

function Icon({ playing }: { playing: boolean }) {
  return playing ? (
    <svg viewBox="0 0 20 20" className="size-[18px]" fill="currentColor"><rect x="4.5" y="3.5" width="4" height="13" rx="1.2" /><rect x="11.5" y="3.5" width="4" height="13" rx="1.2" /></svg>
  ) : (
    <svg viewBox="0 0 20 20" className="size-[18px]" fill="currentColor"><path d="M6 3.8v12.4a.8.8 0 0 0 1.2.7l10-6.2a.8.8 0 0 0 0-1.4l-10-6.2A.8.8 0 0 0 6 3.8Z" /></svg>
  );
}

export function Transport({ playing, time, duration, count, toggles, onToggle, onPlay, coach }: Props) {
  const chip = (key: keyof ToggleState, label: string, title?: string) => (
    <button key={key} type="button" title={title} className="chip" data-on={toggles[key]} aria-pressed={toggles[key]} onClick={() => onToggle(key)}>
      {label}
    </button>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex items-center gap-3 pr-1">
        <button type="button" onClick={onPlay} title="재생 / 일시정지 (Space)" aria-label={playing ? '일시정지' : '재생'} className="grid size-10 place-items-center rounded-full bg-fg text-white transition-colors hover:bg-[#2c2c31]">
          <Icon playing={playing} />
        </button>
        <div className="leading-tight">
          <div className="text-[15px] font-semibold tabular-nums">
            {formatTime(time)} <span className="font-normal text-faint">/ {formatTime(duration)}</span>
          </div>
          <div className="mt-0.5 text-[12px] text-muted">{count ? formatBarCount(count.bar, count.count) : '박자 시작 전'}</div>
        </div>
      </div>
      {!coach && <div className="flex flex-wrap items-center gap-1.5 border-line sm:border-l sm:pl-3">
        <span className="mr-0.5 hidden text-[12px] text-faint 2xl:inline">표시</span>
        {chip('skeleton', '관절 선', '영상 위에 분석된 관절(뼈대)을 선으로 그려요')}
        {chip('labels', '이름·점수', '사람 머리 위에 이름과 점수를 보여줘요')}
        {chip('fx', '바닥 효과', '발 밑에 판정 색 원을 그려요')}
        {chip('memberColor', '멤버 색상', '켜면 판정색 대신 멤버 고유색으로 표시')}
      </div>}
      <div className="flex flex-wrap items-center gap-1.5 border-line sm:border-l sm:pl-3">
        <span className="mr-0.5 hidden text-[12px] text-faint 2xl:inline">재생</span>
        {chip('slow', '0.5배속', '절반 속도로 재생해요')}
        {chip('loop', '8카운트 반복', '현재 8카운트를 반복 재생')}
        {chip('metronome', '박자 소리', '분석된 박자에 맞춰 소리를 내요')}
      </div>
      {!coach && <div className="flex items-center gap-1.5 2xl:ml-auto">{chip('editor', '사람 번호 고치기', '영상에서 사람을 눌러 번호가 바뀐 멤버를 고치거나, 멤버가 아닌 사람을 뺄 수 있어요')}</div>}
    </div>
  );
}

export function KeyHints() {
  return (
    <div className="hidden items-center gap-3 border-l border-line pl-3.5 text-[11.5px] text-faint xl:flex">
      <span><span className="kbd">Space</span> 재생</span>
      <span><span className="kbd">←</span><span className="kbd ml-1">→</span> 카운트 이동</span>
      <span><span className="kbd">,</span><span className="kbd ml-1">.</span> 프레임</span>
    </div>
  );
}
