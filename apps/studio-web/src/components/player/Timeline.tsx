'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { AnalysisModel } from '@/lib/analysis/model';
import { PATTERN_LABELS_KO, formatTime } from '@/lib/analysis/format';
import { SECTION_LABELS_KO } from '@/lib/analysis/hud';
import { GRADE_COLORS, withAlpha } from '@/lib/overlay/grades';

const FONT = "'Pretendard Variable', Pretendard, sans-serif";
const H_SECTION = 20;
const H_BARS = 64;
const H_LANE = 16;
const H_TICKS = 18;
const GAP = 4;
export const TIMELINE_HEIGHT = H_SECTION + GAP + H_BARS + GAP + H_LANE + GAP + H_TICKS;
/** with the "기준과 다름" lane (reference mode) */
export const TIMELINE_HEIGHT_REF = TIMELINE_HEIGHT + H_LANE + GAP;

const PATTERN_FILL: Record<string, string> = {
  mirror: '#4F8CFF',
  wave: '#B28CFF',
  canon: '#E2C08D',
  level: '#2DD4D4',
  transition: '#FF7AC6',
};

interface Props {
  model: AnalysisModel;
  timeRef: RefObject<number>;
  duration: number;
  onSeek: (t: number) => void;
  /**
   * Reference mode: one entry per half-beat window, 1 = differs from the reference, 0 = matches, 2 = not compared
   * (no reference there). Adds the "기준과 다름" lane under the pattern lane.
   */
  refDiff?: Uint8Array | null;
}

function scoreHeight(v: number, floor: number): number {
  return Math.max(3, Math.min(1, Math.max(0, (v - floor) / (100 - floor))) * H_BARS);
}

export function Timeline({ model, timeRef, duration, onSeek, refDiff = null }: Props) {
  const height = refDiff ? TIMELINE_HEIGHT_REF : TIMELINE_HEIGHT;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const futureRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.getBoundingClientRect().width));
    ro.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);

  const sectionAvg = useMemo(() => {
    const secs = model.analysis.audio.sections ?? [];
    return secs.map((s) => {
      let sum = 0;
      let n = 0;
      for (const w of model.windows) {
        if (w.t0 >= s.start && w.t0 < s.end && w.team.total !== null) {
          sum += w.team.total;
          n++;
        }
      }
      return n ? sum / n : null;
    });
  }, [model]);

  // Static layer: only redraws when the data or width changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const pps = width / duration;
    const X = (t: number) => t * pps;
    const barsTop = H_SECTION + GAP;
    const laneTop = barsTop + H_BARS + GAP;
    const diffTop = laneTop + H_LANE + GAP;
    const ticksTop = refDiff ? diffTop + H_LANE + GAP : laneTop + H_LANE + GAP;

    // Sections
    const secs = model.analysis.audio.sections ?? [];
    secs.forEach((s, i) => {
      const x0 = X(s.start);
      const x1 = X(Math.min(s.end, duration));
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.045)' : 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.roundRect(x0 + 0.5, 0, Math.max(2, x1 - x0 - 1), H_SECTION, 5);
      ctx.fill();
      ctx.font = `600 11px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#B4BACB';
      const avg = sectionAvg[i];
      const label = `${SECTION_LABELS_KO[s.label] ?? s.label}${avg !== null && x1 - x0 > 90 ? `  ${avg.toFixed(1)}%` : ''}`;
      if (x1 - x0 > 34) ctx.fillText(label, x0 + 9, H_SECTION / 2 + 0.5);
    });

    // Guide lines
    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    ctx.font = `500 10px ${FONT}`;
    ctx.textBaseline = 'bottom';
    for (const v of [90, 75].filter((x) => x > model.scoreFloor + 4)) {
      const y = barsTop + H_BARS - scoreHeight(v, model.scoreFloor);
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.32)';
      ctx.fillText(String(v), 3, y - 1);
    }
    ctx.restore();

    if (model.scoreFloor > 0) {
      ctx.font = `500 10px ${FONT}`;
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fillText(String(model.scoreFloor), 3, barsTop + H_BARS);
    }

    // Half-beat bars: height = score, colour = grade
    const gap = pps * 0.19 > 3 ? 1 : 0;
    model.windows.forEach((w, i) => {
      const x = X(w.t0);
      const bw = Math.max(1, X(w.t1) - X(w.t0) - gap);
      if (w.team.total === null || !w.team.grade) {
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(x, barsTop + H_BARS - 5, bw, 5);
        return;
      }
      const h = scoreHeight(w.team.total, model.scoreFloor);
      ctx.fillStyle = GRADE_COLORS[w.team.grade];
      ctx.beginPath();
      if (bw > 3) ctx.roundRect(x, barsTop + H_BARS - h, bw, h, [1.5, 1.5, 0, 0]);
      else ctx.rect(x, barsTop + H_BARS - h, bw, h);
      ctx.fill();
      if (model.combo[i] > 0 && model.combo[i] % 10 === 0) {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        const cx = x + bw / 2;
        const cy = barsTop + H_BARS - h - 5;
        ctx.moveTo(cx, cy - 3);
        ctx.lineTo(cx + 3, cy);
        ctx.lineTo(cx, cy + 3);
        ctx.lineTo(cx - 3, cy);
        ctx.fill();
      }
    });

    // Pattern lane (hatched where nothing was judged)
    let i = 0;
    while (i < model.windows.length) {
      const w = model.windows[i];
      const excluded = w.team.total === null;
      const key = excluded ? 'x' : w.pattern ?? 'unison';
      let j = i;
      while (j + 1 < model.windows.length && (model.windows[j + 1].team.total === null ? 'x' : model.windows[j + 1].pattern ?? 'unison') === key) j++;
      const x0 = X(w.t0);
      const x1 = X(model.windows[j].t1);
      if (key === 'x') {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x0, laneTop, x1 - x0, H_LANE);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, laneTop, x1 - x0, H_LANE);
        ctx.clip();
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1;
        for (let hx = x0 - H_LANE; hx < x1; hx += 5) {
          ctx.beginPath();
          ctx.moveTo(hx, laneTop + H_LANE);
          ctx.lineTo(hx + H_LANE, laneTop);
          ctx.stroke();
        }
        ctx.restore();
      } else if (key === 'unison') {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.roundRect(x0, laneTop, x1 - x0, H_LANE, 4);
        ctx.fill();
      } else {
        const c = PATTERN_FILL[key] ?? '#9AA1B2';
        ctx.fillStyle = withAlpha(c, 0.28);
        ctx.strokeStyle = withAlpha(c, 0.8);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x0 + 0.5, laneTop + 0.5, x1 - x0 - 1, H_LANE - 1, 4);
        ctx.fill();
        ctx.stroke();
        if (x1 - x0 > 44) {
          ctx.font = `600 10.5px ${FONT}`;
          ctx.fillStyle = withAlpha(c, 1);
          ctx.textBaseline = 'middle';
          ctx.fillText(PATTERN_LABELS_KO[key] ?? key, x0 + 6, laneTop + H_LANE / 2 + 0.5);
        }
      }
      i = j + 1;
    }

    // "기준과 다름" lane (reference mode): red where the members differ from the reference, hatched where it has no beat
    if (refDiff) {
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.beginPath();
      ctx.roundRect(0, diffTop, width, H_LANE, 4);
      ctx.fill();
      model.windows.forEach((w, k) => {
        const v = refDiff[k];
        const x = X(w.t0);
        const bw = Math.max(1, X(w.t1) - x - gap);
        if (v === 1) {
          ctx.fillStyle = 'rgba(255,92,122,0.78)';
          ctx.fillRect(x, diffTop + 1, bw, H_LANE - 2);
        } else if (v === 2) {
          ctx.fillStyle = 'rgba(255,255,255,0.10)';
          ctx.fillRect(x, diffTop + 5, bw, H_LANE - 10);
        } else if (v === 0) {
          ctx.fillStyle = 'rgba(80,220,140,0.28)';
          ctx.fillRect(x, diffTop + 6, bw, H_LANE - 12);
        }
      });
      ctx.font = `700 10px ${FONT}`;
      ctx.textBaseline = 'middle';
      const label = '기준과 다름';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(14,16,22,0.78)';
      ctx.beginPath();
      ctx.roundRect(3, diffTop + 1.5, tw + 10, H_LANE - 3, 4);
      ctx.fill();
      ctx.fillStyle = '#ff9aae';
      ctx.fillText(label, 8, diffTop + H_LANE / 2 + 0.5);
    }

    // Bar ticks + labels
    const barPx = model.bars.length > 1 ? X(model.bars[1].t0) - X(model.bars[0].t0) : 100;
    const every = barPx >= 26 ? 1 : barPx >= 13 ? 2 : barPx >= 7 ? 4 : 8;
    ctx.font = `500 10.5px ${FONT}`;
    ctx.textBaseline = 'middle';
    for (const b of model.bars) {
      const x = X(b.t0);
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, ticksTop);
      ctx.lineTo(x + 0.5, ticksTop + 6);
      ctx.stroke();
      if (b.bar % every === 0 && barPx * every > 14) {
        ctx.fillStyle = '#8B92A5';
        ctx.fillText(String(b.bar + 1), x + 4, ticksTop + 11);
      }
    }

    // Best 8-count
    const best = model.bestBar === null ? null : model.bars.find((b) => b.bar === model.bestBar);
    if (best) {
      const x0 = X(best.t0);
      const x1 = X(best.t1);
      ctx.strokeStyle = '#F5D04A';
      ctx.fillStyle = 'rgba(245,208,74,0.07)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(x0 + 0.5, barsTop - 2, x1 - x0 - 1, H_BARS + GAP + H_LANE + 4, 5);
      ctx.fill();
      ctx.stroke();
      ctx.font = `700 11px ${FONT}`;
      ctx.fillStyle = '#F5D04A';
      ctx.textBaseline = 'middle';
      const label = x1 - x0 > 110 ? '★ 가장 잘 맞은 8카운트' : '★';
      ctx.fillText(label, x0 + 22, ticksTop + 11);
    }
  }, [model, width, duration, sectionAvg, refDiff, height]);

  // Playhead + dimmed future follow the clock without re-rendering React.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const x = Math.min(width, Math.max(0, (timeRef.current / duration) * width));
      if (headRef.current) headRef.current.style.transform = `translateX(${x}px)`;
      if (futureRef.current) {
        futureRef.current.style.left = `${x}px`;
        futureRef.current.style.width = `${Math.max(0, width - x)}px`;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [timeRef, duration, width]);

  const timeAt = useCallback(
    (clientX: number) => {
      const r = wrapRef.current?.getBoundingClientRect();
      if (!r) return 0;
      return Math.min(duration, Math.max(0, ((clientX - r.left) / r.width) * duration));
    },
    [duration],
  );

  const tooltip = useMemo(() => {
    if (!hover) return null;
    const i = model.windows.findIndex((w) => hover.t >= w.t0 && hover.t < w.t1);
    const w = i >= 0 ? model.windows[i] : null;
    return {
      time: formatTime(hover.t),
      line: w ? `${w.bar + 1}마디 ${w.count}카운트 · ${w.team.total !== null ? `${w.team.total.toFixed(1)}%` : '판정 제외'}${w.team.grade ? ` · ${w.team.grade}` : ''}` : null,
      color: w?.team.grade ? GRADE_COLORS[w.team.grade] : '#9AA1B2',
    };
  }, [hover, model]);

  return (
    <div
      ref={wrapRef}
      className="relative cursor-pointer touch-none select-none"
      style={{ height }}
      onPointerDown={(e) => {
        dragging.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        onSeek(timeAt(e.clientX));
      }}
      onPointerMove={(e) => {
        const t = timeAt(e.clientX);
        const r = wrapRef.current?.getBoundingClientRect();
        setHover({ x: e.clientX - (r?.left ?? 0), t });
        if (dragging.current) onSeek(t);
      }}
      onPointerUp={() => (dragging.current = false)}
      onPointerLeave={() => setHover(null)}
    >
      <canvas ref={canvasRef} className="absolute inset-0" style={{ width, height }} />
      <div ref={futureRef} className="pointer-events-none absolute top-0 bg-bg/30" style={{ height: height - H_TICKS }} />
      <div ref={headRef} className="pointer-events-none absolute left-0 top-0" style={{ height }}>
        <div className="absolute -left-px h-full w-[2px] rounded-full bg-white shadow-[0_0_10px_2px_rgba(255,255,255,0.55)]" />
        <div className="absolute -left-[5px] -top-1 size-[10px] rotate-45 rounded-[2px] bg-white" />
      </div>
      {hover && tooltip && (
        <div
          className="pointer-events-none absolute bottom-full z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-line2 bg-raised px-2.5 py-1.5 text-[11.5px] shadow-[var(--shadow-pop)]"
          style={{ left: Math.min(Math.max(hover.x, 70), Math.max(70, width - 70)) }}
        >
          <span className="font-bold text-fg">{tooltip.time}</span>
          {tooltip.line && (
            <span className="ml-2" style={{ color: tooltip.color }}>
              {tooltip.line}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
