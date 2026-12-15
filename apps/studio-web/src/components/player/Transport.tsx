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

/** Settings that change how playback behaves: when one is on it stays visible next to the play button. */
const STATUS: { key: keyof ToggleState; label: string }[] = [
  { key: 'slow', label: '0.5배속' },
  { key: 'loop', label: '8카운트 반복 중' },
  { key: 'metronome', label: '박자 소리' },
];

interface Props {
  playing: boolean;
  time: number;
  duration: number;
  count: { bar: number; count: number } | null;
  toggles: ToggleState;
  onToggle: <K extends keyof ToggleState>(key: K) => void;
  onPlay: () => void;
}

function Icon({ playing }: { playing: boolean }) {
  return playing ? (
    <svg viewBox="0 0 20 20" className="size-[18px]" fill="currentColor"><rect x="4.5" y="3.5" width="4" height="13" rx="1.2" /><rect x="11.5" y="3.5" width="4" height="13" rx="1.2" /></svg>
  ) : (
    <svg viewBox="0 0 20 20" className="size-[18px]" fill="currentColor"><path d="M6 3.8v12.4a.8.8 0 0 0 1.2.7l10-6.2a.8.8 0 0 0 0-1.4l-10-6.2A.8.8 0 0 0 6 3.8Z" /></svg>
  );
}

/** Play button, clock and the playback settings that are currently on (each one can be switched off here). */
export function Transport({ playing, time, duration, count, toggles, onToggle, onPlay }: Props) {
  const on = STATUS.filter((s) => toggles[s.key]);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onPlay} title="재생 / 일시정지 (Space)" aria-label={playing ? '일시정지' : '재생'} className="grid size-10 place-items-center rounded-full bg-fg text-white transition-colors hover:bg-[#2c2c31]" data-testid="play">
          <Icon playing={playing} />
        </button>
        <div className="leading-tight">
          <div className="text-[15px] font-semibold tabular-nums">
            {formatTime(time)} <span className="font-normal text-faint">/ {formatTime(duration)}</span>
          </div>
          <div className="mt-0.5 text-[12px] text-muted">{count ? formatBarCount(count.bar, count.count) : '박자 시작 전'}</div>
        </div>
      </div>
      {on.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="play-status">
          {on.map((s) => (
            <button key={s.key} type="button" className="chip" data-on="true" onClick={() => onToggle(s.key)} title={`${s.label} 끄기`} aria-label={`${s.label} 끄기`}>
              {s.label}
              <svg viewBox="0 0 16 16" className="-mr-0.5 size-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
              </svg>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function KeyHints({ className = '' }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-faint ${className}`}>
      <span><span className="kbd">Space</span> 재생</span>
      <span><span className="kbd">←</span><span className="kbd ml-1">→</span> 카운트 이동</span>
      <span><span className="kbd">,</span><span className="kbd ml-1">.</span> 프레임</span>
    </div>
  );
}
