'use client';

/**
 * Preview stage and audio transport bar for the `/create` page.
 *
 * Wraps the `SilhouetteStage` canvas with loading/missing/error overlays, the live
 * 8-count HUD, transient toast notifications, and the transport strip (play/pause,
 * scrubber, playback rate, metronome toggle, and lock badge).
 */

import type { RefObject } from 'react';
import { BAR_COUNTS, type AnalysisAudio, type RoutineBar } from '@kc/shared-domain';
import {
  FORMATION_LABELS,
  ROUTINE_PATTERN_LABELS,
  ROUTINE_POSE_LABELS,
  SECTION_LABELS,
  type Realization,
} from '@kc/gen';
import { barLabel } from '@/lib/create/grid';
import { PLAYBACK_RATES, type MotionLibState } from '@/lib/create/studio';
import { BuildMotionLibrary } from './BuildMotionLibrary';
import { SilhouetteStage } from './SilhouetteStage';
import { SECTION_COLORS, clock } from './labels';

function MotionMissing({ command, onRetry }: { command: string; onRetry: () => void }) {
  return (
    <div className="panel-raised absolute inset-x-0 top-[22%] z-10 mx-auto flex w-[min(620px,92%)] flex-col gap-3 !rounded-[4px] !border-line2 p-5 sm:p-6">
      <div>
        <div className="label mb-1.5">안무를 사람 모습으로 보려면</div>
        <h2 className="text-[18px] font-semibold tracking-[-0.01em]">먼저 실제 동작을 모아야 해요</h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">
          분석된 영상 속 실제 사람의 동작을 모아 두면, 만든 안무를 그 동작으로 보여줘요. 라이브러리에서 영상을 먼저 분석한 뒤 아래 버튼을 한 번 눌러 주세요. 만든 파일은 이 컴퓨터에만 저장돼요.
        </p>
      </div>
      <BuildMotionLibrary command={command} onDone={onRetry} />
    </div>
  );
}

interface CountCursor {
  k: number;
  bar: number;
  count: number;
}

export interface StagePanelProps {
  realization: Realization | null;
  timeRef: RefObject<number>;
  subscribe: (fn: (t: number) => void) => () => void;
  skeleton: boolean;
  numbers: boolean;
  topView: boolean;
  curBarSpec: RoutineBar | undefined;
  poseBar: RoutineBar | undefined;
  hasRoutine: boolean;
  audioGrid: AnalysisAudio | null;
  stageMessage: string | null;
  motion: MotionLibState;
  onRetryMotion: () => void;
  current: CountCursor;
  moving: CountCursor;
  toast: string | null;
  playing: boolean;
  time: number;
  duration: number;
  rate: number;
  metronome: boolean;
  lockedCount: number;
  onTogglePlay: () => void;
  onSeek: (t: number) => void;
  onSetRate: (rate: number) => void;
  onToggleMetronome: () => void;
}

/** Renders the silhouette preview stage and playback transport controls. */
export function StagePanel({
  realization,
  timeRef,
  subscribe,
  skeleton,
  numbers,
  topView,
  curBarSpec,
  poseBar,
  hasRoutine,
  audioGrid,
  stageMessage,
  motion,
  onRetryMotion,
  current,
  moving,
  toast,
  playing,
  time,
  duration,
  rate,
  metronome,
  lockedCount,
  onTogglePlay,
  onSeek,
  onSetRate,
  onToggleMetronome,
}: StagePanelProps) {
  return (
    <>
      {/* stage, edge to edge */}
      <div className="relative h-[clamp(300px,80vw,520px)] w-full overflow-hidden bg-[#eaecf0] shadow-[inset_0_-4px_0_#d3d7de] lg:h-[clamp(380px,calc(100dvh-380px),680px)]">
        <SilhouetteStage
          real={realization}
          timeRef={timeRef}
          subscribe={subscribe}
          skeleton={skeleton}
          numbers={numbers}
          topView={topView}
          formationLabel={curBarSpec ? FORMATION_LABELS[curBarSpec.formation] : '-'}
        />
        {stageMessage && (
          <div className="absolute inset-0 grid place-items-center bg-[#eaecf0]/85 px-6 text-center text-[13px] text-muted">{stageMessage}</div>
        )}
        {motion.status === 'missing' && <MotionMissing command={motion.command} onRetry={onRetryMotion} />}
        {motion.status === 'error' && (
          <div className="absolute inset-x-0 top-1/3 mx-auto w-[min(520px,90%)] rounded-[4px] border border-line2 bg-surface p-5 text-[13px]">
            <div className="font-[600] text-off">모션 라이브러리를 읽지 못했어요</div>
            <p className="mt-1 text-muted">{motion.message}</p>
            <button type="button" className="btn mt-3 !rounded-[4px]" onClick={onRetryMotion}>다시 시도</button>
          </div>
        )}
        {/* where we are: the count, large; section, 8-count, pattern and formation in one quiet line */}
        {hasRoutine && curBarSpec && (
          <div className="pointer-events-none absolute bottom-4 left-4 flex flex-col gap-1.5 rounded-[4px] border border-line2 bg-surface/90 px-3.5 py-2.5">
            <div className="flex items-center gap-2 whitespace-nowrap text-[12px] text-muted">
              <span className="size-1.5 rounded-full" style={{ background: SECTION_COLORS[curBarSpec.section] }} />
              <span className="font-semibold text-fg">{SECTION_LABELS[curBarSpec.section].replace(/\(.*\)/, '')}</span>
              <span>{audioGrid ? barLabel(audioGrid, current.bar) : `${current.bar + 1}번째 8카운트`}</span>
              <span className="hidden sm:inline">· {ROUTINE_PATTERN_LABELS[curBarSpec.pattern]} · {FORMATION_LABELS[curBarSpec.formation]}</span>
            </div>
            <div className="flex items-end gap-3">
              <div
                key={current.k}
                data-testid="count-digit"
                data-k={current.k}
                className="min-w-[28px] text-center font-[family-name:var(--font-num)] text-[48px] font-bold leading-[0.88] text-fg shadow-[inset_0_-5px_0_var(--color-tape)] sm:text-[56px]"
              >
                {current.k < 0 ? '–' : current.count}
              </div>
              <div className="mb-1 flex gap-1">
                {Array.from({ length: BAR_COUNTS }, (_, i) => {
                  const isNow = current.k >= 0 && i + 1 === current.count;
                  const passed = current.k >= 0 && i + 1 < current.count;
                  return (
                    <span
                      key={i}
                      className="h-[4px] w-4 rounded-[1px]"
                      style={{ background: isNow ? 'var(--color-tape)' : passed ? 'var(--color-fg)' : 'var(--color-line2)' }}
                    />
                  );
                })}
              </div>
              {moving.k >= 0 && poseBar && (
                <span className="mb-0.5 hidden text-[13px] font-semibold text-fg sm:inline" title="춤추는 사람들이 지금 만들고 있는 동작이에요. 박 직전 0.17초부터 다음 동작으로 넘어가요.">
                  {ROUTINE_POSE_LABELS[poseBar.upper[moving.count - 1]]}
                </span>
              )}
            </div>
          </div>
        )}
        {toast && <div className="animate-pop absolute bottom-16 left-1/2 -translate-x-1/2 rounded-[4px] border border-line2 bg-surface px-4 py-2 text-[13px] text-fg shadow-[var(--shadow-pop)]">{toast}</div>}
      </div>

      {/* transport */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line2 bg-surface px-3 py-2 sm:px-4">
        <button type="button" onClick={onTogglePlay} disabled={!audioGrid} aria-label={playing ? '일시정지' : '재생'} title="재생 / 일시정지 (Space)" className="grid size-8 shrink-0 place-items-center rounded-full bg-fg text-surface transition-opacity hover:opacity-90 disabled:opacity-40" data-testid="create-play">
          {playing ? (
            <svg viewBox="0 0 20 20" className="size-4" fill="currentColor"><rect x="4.5" y="3.5" width="4" height="13" rx="1.2" /><rect x="11.5" y="3.5" width="4" height="13" rx="1.2" /></svg>
          ) : (
            <svg viewBox="0 0 20 20" className="size-4" fill="currentColor"><path d="M6 3.8v12.4a.8.8 0 0 0 1.2.7l10-6.2a.8.8 0 0 0 0-1.4l-10-6.2A.8.8 0 0 0 6 3.8Z" /></svg>
          )}
        </button>
        <div className="whitespace-nowrap text-[13px] tabular-nums">
          <span className="font-[550]">{clock(time)}</span> <span className="text-faint">/ {clock(duration)}</span>
          <span className="ml-3 text-muted">{current.k >= 0 ? `${audioGrid ? barLabel(audioGrid, current.bar) : ''} · ${current.count}카운트` : '카운트 시작 전'}</span>
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(duration, 0.01)}
          step={0.01}
          value={Math.min(time, duration || 0)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="재생 위치"
          className="h-1 min-w-[160px] flex-1 accent-[var(--color-fg)]"
        />
        <div className="flex items-center">
          <div className="flex items-center" role="group" aria-label="재생 속도">
            {PLAYBACK_RATES.map((r) => (
              <button key={r} type="button" className="btn-quiet !px-2 tabular-nums" aria-pressed={rate === r} onClick={() => onSetRate(r)}>
                {r}×
              </button>
            ))}
          </div>
          <button type="button" className="btn-quiet icon" aria-pressed={metronome} onClick={onToggleMetronome} title="박자 소리: 분석된 박자에 맞춰 클릭음을 내요. 1카운트는 높은 소리예요." aria-label="박자 소리">
            <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 2.5h4l2.5 11h-9z" />
              <path d="m8 10 3.5-5.5" />
            </svg>
          </button>
          {lockedCount > 0 && <span className="ml-2 text-[12px] text-warn">잠금 {lockedCount}곳</span>}
        </div>
      </div>
    </>
  );
}
