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
}

function PlayIcon({ playing }: { playing: boolean }) {
  return playing ? (
    <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden>
      <rect x="5" y="4" width="3.4" height="12" rx="1" />
      <rect x="11.6" y="4" width="3.4" height="12" rx="1" />
    </svg>
  ) : (
    <svg viewBox="0 0 20 20" className="size-4 translate-x-px" fill="currentColor" aria-hidden>
      <path d="M6.5 4.3v11.4a.7.7 0 0 0 1.06.6l9.2-5.7a.7.7 0 0 0 0-1.2l-9.2-5.7a.7.7 0 0 0-1.06.6Z" />
    </svg>
  );
}

/**
 * One-line media transport (Frame.io-style): play, clock and position on the left, playback settings as icon buttons
 * on the right. Each setting shows its state by brightness; the tooltip says what it does.
 */
export function Transport({ playing, time, duration, count, toggles, onToggle, onPlay }: Props) {
  return (
    <div className="flex h-12 items-center gap-3 px-3 sm:px-4" data-testid="transport">
      <button
        type="button"
        onClick={onPlay}
        title="재생 / 일시정지 (Space)"
        aria-label={playing ? '일시정지' : '재생'}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-bg transition-opacity duration-100 hover:opacity-85"
        data-testid="play"
      >
        <PlayIcon playing={playing} />
      </button>
      <div className="flex min-w-0 items-baseline gap-3 tabular-nums">
        <span className="text-[13px] font-[550] text-fg">
          {formatTime(time)}
          <span className="font-normal text-faint"> / {formatTime(duration)}</span>
        </span>
        <span className="truncate text-[12.5px] text-muted">{count ? formatBarCount(count.bar, count.count) : '박자 시작 전'}</span>
      </div>
      <div className="ml-auto flex items-center gap-0.5" data-testid="play-status">
        <button
          type="button"
          className="btn-quiet !px-2 tabular-nums"
          aria-pressed={toggles.slow}
          onClick={() => onToggle('slow')}
          title={toggles.slow ? '보통 속도로' : '절반 속도로 재생'}
          data-testid="tool-slow"
        >
          {toggles.slow ? '0.5×' : '1×'}
        </button>
        <button type="button" className="btn-quiet icon" aria-pressed={toggles.loop} onClick={() => onToggle('loop')} title="지금 8카운트 반복" aria-label="지금 8카운트 반복" data-testid="tool-loop">
          <svg viewBox="0 0 20 20" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M4 9V8a3 3 0 0 1 3-3h8.5M13 2.5 15.5 5 13 7.5M16 11v1a3 3 0 0 1-3 3H4.5M7 17.5 4.5 15 7 12.5" />
          </svg>
        </button>
        <button type="button" className="btn-quiet icon" aria-pressed={toggles.metronome} onClick={() => onToggle('metronome')} title="박자마다 딸깍 소리" aria-label="박자 소리" data-testid="tool-metronome">
          <svg viewBox="0 0 20 20" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M7.6 3h4.8l3 13.5H4.6L7.6 3ZM10 12.5l4.5-6.5M6.2 12.5h7.6" />
          </svg>
        </button>
      </div>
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
