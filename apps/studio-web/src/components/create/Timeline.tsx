'use client';

import { memo, useEffect, useMemo, useRef } from 'react';
import { BAR_COUNTS, formationPositions, type Routine, type SectionType } from '@kc/shared-domain';
import {
  FORMATION_LABELS,
  ROUTINE_PATTERN_LABELS,
  ROUTINE_POSE_LABELS,
  SECTION_LABELS,
  countCoord,
  type PlaybackModel,
} from '@kc/gen';
import type { RefObject } from 'react';
import { PoseGlyph } from './PoseGlyph';
import { FrameGlyph } from './FrameGlyph';
import { FORMATION_SHORT, PATTERN_SHORT, SECTION_COLORS, STEP_SHORT, clock } from './labels';
import { locksOf, type LockMap } from '@/lib/create/edit';
import { legsText, type CountView } from '@/lib/create/phrases';

const CELL_W = 27;
const BAR_W = CELL_W * BAR_COUNTS;
const LABEL_W = 74;

interface Selection {
  bar: number;
  count: number;
  track: 'upper' | 'lower';
}

interface Props {
  routine: Routine;
  model: PlaybackModel;
  peaks: number[] | null;
  locks: LockMap;
  selection: Selection | null;
  currentBar: number;
  currentCount: number;
  timeRef: RefObject<number>;
  playing: boolean;
  onSelect: (sel: Selection) => void;
  onSeekBar: (bar: number) => void;
  /** `[bar][count]`: the recorded person's frame for bars cast from real phrases (null entries / rows = pose-table bars) */
  views?: ((CountView | null)[] | null)[] | null;
  /** 8-counts converted to "직접 편집" */
  direct?: ReadonlySet<number>;
}

const LANES: { key: string; label: string; h: number }[] = [
  { key: 'wave', label: '음원', h: 34 },
  { key: 'section', label: '구간', h: 24 },
  { key: 'formation', label: '대형', h: 30 },
  { key: 'pattern', label: '패턴', h: 24 },
  { key: 'upper', label: '상체 동작', h: 44 },
  { key: 'lower', label: '하체 스텝', h: 26 },
];

const FormationDots = memo(function FormationDots({ template, members }: { template: Parameters<typeof formationPositions>[0]; members: number }) {
  const pts = useMemo(() => formationPositions(template, Math.min(members, 12)), [template, members]);
  return (
    <svg width={34} height={20} viewBox="-1.05 -0.05 2.1 1.1" aria-hidden>
      {pts.map((p, i) => (
        <circle key={i} cx={p.x} cy={1 - p.y} r={0.1} style={{ fill: 'var(--color-faint)' }} />
      ))}
    </svg>
  );
});

export function Timeline({ routine, model, peaks, locks, selection, currentBar, currentCount, timeRef, playing, onSelect, onSeekBar, views, direct }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const width = routine.bars.length * BAR_W;

  useEffect(() => {
    let raf = 0;
    let lastX = -1;
    const tick = () => {
      const t = timeRef.current ?? 0;
      const c = countCoord(model, t);
      const k = Math.max(0, c.k) + (c.k < 0 ? 0 : c.frac);
      const x = Math.min(width, k * CELL_W);
      if (head.current) head.current.style.transform = `translateX(${x}px)`;
      const el = scroller.current;
      if (el && Math.abs(x - lastX) > 0.5) {
        // follow the playhead while playing, and after any seek, but never fight a manual scroll
        const view = el.clientWidth - LABEL_W;
        if (x > el.scrollLeft + view * 0.78 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - view * 0.2);
      }
      lastX = x;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [model, timeRef, width]);

  // keep the selected bar visible when picked from elsewhere
  useEffect(() => {
    const el = scroller.current;
    if (!el || !selection || playing) return;
    const x = selection.bar * BAR_W;
    if (x < el.scrollLeft || x + BAR_W > el.scrollLeft + el.clientWidth - LABEL_W) el.scrollLeft = Math.max(0, x - 60);
  }, [selection, playing]);

  const sections = useMemo(() => {
    const runs: { start: number; end: number; section: SectionType }[] = [];
    routine.bars.forEach((bar, i) => {
      const last = runs[runs.length - 1];
      if (last && last.section === bar.section) last.end = i + 1;
      else runs.push({ start: i, end: i + 1, section: bar.section });
    });
    return runs;
  }, [routine.bars]);

  const patterns = useMemo(() => {
    const runs: { start: number; end: number; key: string }[] = [];
    routine.bars.forEach((bar, i) => {
      const key = `${bar.pattern}${bar.waveDirection ?? ''}`;
      const last = runs[runs.length - 1];
      if (last && last.key === key) last.end = i + 1;
      else runs.push({ start: i, end: i + 1, key });
    });
    return runs;
  }, [routine.bars]);

  const waveform = useMemo(() => {
    if (!peaks) return null;
    const bars = routine.bars.length;
    const slices = bars * BAR_COUNTS * 4;
    const w = CELL_W / 4;
    let d = '';
    for (let k = 0; k < slices; k++) {
      const v = peaks[Math.min(peaks.length - 1, k)] ?? 0;
      const h = Math.max(1.5, v * 28);
      d += `M${k * w + 1},${17 - h / 2}h${w - 2}v${h}h${-(w - 2)}z`;
    }
    return d;
  }, [peaks, routine.bars.length]);

  const laneTop = (key: string) => LANES.slice(0, LANES.findIndex((l) => l.key === key)).reduce((a, l) => a + l.h, 22);

  return (
    <div className="overflow-hidden border-t border-line2 bg-surface">
      <div ref={scroller} className="relative overflow-x-auto overflow-y-hidden" style={{ scrollbarGutter: 'stable' }}>
        <div className="relative" style={{ width: width + LABEL_W, height: LANES.reduce((a, l) => a + l.h, 22) + 6 }}>
          {/* lane labels */}
          <div className="sticky left-0 z-30 float-left h-full border-r border-line2 bg-surface" style={{ width: LABEL_W }}>
            <div style={{ height: 22 }} />
            {LANES.map((l) => (
              <div key={l.key} className="flex items-center px-3 text-[11.5px] font-medium text-faint" style={{ height: l.h }}>
                {l.label}
              </div>
            ))}
          </div>

          <div className="absolute top-0" style={{ left: LABEL_W, width, height: '100%' }}>
            {/* ruler */}
            {routine.bars.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onSeekBar(i)}
                className="absolute top-0 flex items-center gap-1 border-l border-line2 px-1.5 text-[11px] font-medium tabular-nums text-faint transition-colors hover:text-fg"
                style={{ left: i * BAR_W, width: BAR_W, height: 22 }}
                title={`${i + 1}번째 8카운트로 이동`}
              >
                <span className={i === currentBar ? 'font-bold text-fg underline decoration-tape decoration-2 underline-offset-2' : 'font-semibold'}>{i + 1}</span>
                <span className="opacity-80">{clock(model.countTimes[i * BAR_COUNTS])}</span>
                {views?.[i] ? (
                  <span className="ml-auto rounded bg-perfect/10 px-1 text-[10px] font-medium text-perfect" title="영상 속 사람의 실제 구절">실제</span>
                ) : direct?.has(i) ? (
                  <span className="ml-auto rounded bg-warn-soft px-1 text-[10px] font-medium text-warn" title="직접 편집한 8카운트">직접 편집</span>
                ) : null}
              </button>
            ))}

            {/* column backdrops */}
            {routine.bars.map((_, i) => {
              const selected = selection?.bar === i;
              return (
                <div
                  key={i}
                  className="pointer-events-none absolute top-[22px] bottom-0 border-l border-line2"
                  style={{
                    left: i * BAR_W,
                    width: BAR_W,
                    background: selected ? 'var(--color-subtle)' : i === currentBar ? 'var(--color-tape-soft)' : undefined,
                    boxShadow: selected ? 'inset 0 0 0 1px var(--color-fg)' : undefined,
                  }}
                />
              );
            })}

            {/* waveform */}
            <svg className="absolute" style={{ left: 0, top: laneTop('wave') }} width={width} height={34}>
              {waveform ? <path d={waveform} style={{ fill: 'var(--color-line2)' }} /> : null}
            </svg>

            {/* sections */}
            {sections.map((run) => (
              <div
                key={`${run.start}-${run.section}`}
                className="absolute flex items-center gap-1.5 overflow-hidden rounded-[4px] bg-subtle px-2 text-[11.5px] font-medium text-fg"
                style={{
                  left: run.start * BAR_W + 2,
                  width: (run.end - run.start) * BAR_W - 4,
                  top: laneTop('section') + 2,
                  height: 20,
                }}
              >
                <span className="size-1.5 shrink-0 rounded-full" style={{ background: SECTION_COLORS[run.section] }} />
                {SECTION_LABELS[run.section].replace(/\(.*\)/, '')}
              </div>
            ))}

            {/* formations */}
            {routine.bars.map((bar, i) => {
              const changed = i === 0 || routine.bars[i - 1].formation !== bar.formation;
              return (
                <div key={i} className="absolute flex items-center gap-1.5 px-1.5" style={{ left: i * BAR_W, top: laneTop('formation'), height: 30, width: BAR_W }} title={FORMATION_LABELS[bar.formation]}>
                  {changed ? <FormationDots template={bar.formation} members={routine.members.length} /> : <span className="text-[10.5px] text-faint/70">유지</span>}
                  {changed && <span className="text-[11px] font-medium text-muted">{FORMATION_SHORT[bar.formation]}</span>}
                  {changed && i > 0 && bar.transitionCounts > 0 && <span className="rounded bg-subtle px-1 text-[10px] font-medium text-faint">{bar.transitionCounts}박 이동</span>}
                </div>
              );
            })}

            {/* patterns */}
            {patterns.map((run) => {
              const bar = routine.bars[run.start];
              return (
                <div
                  key={`${run.start}-${run.key}`}
                  className="absolute flex items-center overflow-hidden rounded-[4px] border border-line2 px-2 text-[11px] font-medium text-muted"
                  style={{ left: run.start * BAR_W + 2, width: (run.end - run.start) * BAR_W - 4, top: laneTop('pattern') + 2, height: 20 }}
                  title={ROUTINE_PATTERN_LABELS[bar.pattern]}
                >
                  {PATTERN_SHORT[bar.pattern]}
                  {bar.pattern === 'canon' && bar.waveDirection && <span className="ml-1 text-faint">{bar.waveDirection === 'left-to-right' ? '→' : bar.waveDirection === 'right-to-left' ? '←' : '↔'}</span>}
                </div>
              );
            })}

            {/* upper body */}
            {routine.bars.map((bar, i) =>
              bar.upper.map((pose, c) => {
                const locked = locksOf(locks, i).upper.includes(c + 1);
                const sel = selection?.bar === i && selection.count === c + 1 && selection.track === 'upper';
                const playingNow = currentBar === i && currentCount === c + 1;
                const view = views?.[i]?.[c] ?? null;
                return (
                  <button
                    key={`${i}-${c}`}
                    type="button"
                    onClick={() => onSelect({ bar: i, count: c + 1, track: 'upper' })}
                    title={`${i + 1}번째 8카운트 ${c + 1}카운트 · ${ROUTINE_POSE_LABELS[pose]}${view ? ` · ${legsText(view.legs)} (실제 구절)` : ''}${locked ? ' (잠김)' : ''}`}
                    className="absolute grid place-items-center rounded-[4px] transition-colors hover:bg-subtle"
                    style={{
                      left: i * BAR_W + c * CELL_W + 1,
                      top: laneTop('upper') + 2,
                      width: CELL_W - 2,
                      height: 40,
                      background: sel ? 'var(--color-hover)' : playingNow ? 'var(--color-tape-soft)' : undefined,
                      boxShadow: sel ? 'inset 0 0 0 1px var(--color-fg)' : playingNow ? 'inset 0 3px 0 var(--color-tape)' : undefined,
                    }}
                  >
                    {view ? (
                      <FrameGlyph frame={view.frame} size={32} color={sel || playingNow ? 'var(--color-fg)' : 'var(--color-muted)'} />
                    ) : (
                      <PoseGlyph pose={pose} size={32} color={sel || playingNow ? 'var(--color-fg)' : 'var(--color-muted)'} />
                    )}
                    {locked && <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-warn" />}
                    <span className="absolute bottom-0 left-1 text-[8.5px] font-medium text-faint">{c + 1}</span>
                  </button>
                );
              }),
            )}

            {/* lower body */}
            {routine.bars.map((bar, i) =>
              bar.lower.map((step, c) => {
                const locked = locksOf(locks, i).lower.includes(c + 1);
                const sel = selection?.bar === i && selection.count === c + 1 && selection.track === 'lower';
                const view = views?.[i]?.[c] ?? null;
                const legStep = view ? (view.legs === 'stand' || view.legs === null ? 'hold' : 'real') : step;
                return (
                  <button
                    key={`${i}-${c}`}
                    type="button"
                    onClick={() => onSelect({ bar: i, count: c + 1, track: 'lower' })}
                    title={`${c + 1}카운트 · ${view ? `${legsText(view.legs)} (실제 구절)` : STEP_SHORT[step]}${locked ? ' (잠김)' : ''}`}
                    className="absolute grid place-items-center rounded text-[9.5px] font-medium transition-colors hover:bg-hover"
                    style={{
                      left: i * BAR_W + c * CELL_W + 1,
                      top: laneTop('lower') + 3,
                      width: CELL_W - 2,
                      height: 20,
                      background: sel ? 'var(--color-hover)' : legStep === 'hold' ? 'transparent' : step === 'jump' && !view ? 'var(--color-warn-soft)' : 'var(--color-subtle)',
                      color: sel ? 'var(--color-fg)' : step === 'jump' ? 'var(--color-warn)' : 'var(--color-muted)',
                      boxShadow: sel ? 'inset 0 0 0 1px var(--color-fg)' : undefined,
                    }}
                  >
                    {view ? legsText(view.legs).slice(0, 2) : STEP_SHORT[step].slice(0, 2)}
                    {locked && <span className="absolute right-0 top-0 size-1.5 rounded-full bg-warn" />}
                  </button>
                );
              }),
            )}

            {/* playhead: floor-tape yellow */}
            <div ref={head} className="pointer-events-none absolute top-0 z-20 will-change-transform" style={{ left: 0, height: '100%' }}>
              <div className="absolute -left-[1.5px] top-0 h-full w-[3px] bg-tape" />
              <div className="absolute -left-[5px] top-0 size-[10px] rotate-45 rounded-[2px] bg-tape" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
