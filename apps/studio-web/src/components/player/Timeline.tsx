'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { AnalysisModel } from '@/lib/analysis/model';
import { PATTERN_LABELS_KO, formatTime } from '@/lib/analysis/format';
import { SECTION_LABELS_KO } from '@/lib/analysis/hud';
import { GRADE_COLORS, GRADE_LABELS_KO, withAlpha } from '@/lib/overlay/grades';

const FONT = "'Pretendard Variable', Pretendard, sans-serif";
const H_MARKS = 18;
const H_SECTION = 20;
const H_BARS = 64;
const H_LANE = 16;
const H_TICKS = 18;
const GAP = 4;

/** Vertical layout of the lanes; the simple view keeps only the practice marks, the score bars and the 8-count ticks. */
function lanes(simple: boolean, withRef: boolean) {
  let y = 0;
  const marksTop = y;
  y += H_MARKS + GAP;
  const sectionTop = simple ? -1 : y;
  if (!simple) y += H_SECTION + GAP;
  const barsTop = y;
  y += H_BARS + GAP;
  const laneTop = simple ? -1 : y;
  if (!simple) y += H_LANE + GAP;
  const diffTop = withRef ? y : -1;
  if (withRef) y += H_LANE + GAP;
  const ticksTop = y;
  return { marksTop, sectionTop, barsTop, laneTop, diffTop, ticksTop, height: y + H_TICKS };
}

const PATTERN_FILL: Record<string, string> = {
  mirror: '#3F6CC9',
  wave: '#7A57C6',
  canon: '#A8693A',
  level: '#1F8FA3',
  transition: '#C2558B',
};

// light-surface canvas colours (see DESIGN.md tokens)
const C = {
  fg: '#17171a',
  muted: '#5b5b66',
  faint: '#8b8b96',
  wash: 'rgba(17,17,19,0.045)',
  wash2: 'rgba(17,17,19,0.075)',
  rule: 'rgba(17,17,19,0.12)',
  hatch: 'rgba(17,17,19,0.16)',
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
  /** simple view: no section / pattern lanes and no guide numbers */
  simple?: boolean;
  /** numbered markers (1, 2, 3 …) above the bars, matching the "연습할 곳" list */
  marks?: { t: number; n: number }[];
}

function scoreHeight(v: number, floor: number): number {
  return Math.max(3, Math.min(1, Math.max(0, (v - floor) / (100 - floor))) * H_BARS);
}

export function Timeline({ model, timeRef, duration, onSeek, refDiff = null, simple = false, marks = [] }: Props) {
  const L = useMemo(() => lanes(simple, !!refDiff), [simple, refDiff]);
  const height = L.height;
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
    const { marksTop, sectionTop, barsTop, laneTop, diffTop, ticksTop } = L;

    // Sections (detail view)
    const secs = sectionTop < 0 ? [] : model.analysis.audio.sections ?? [];
    secs.forEach((s, i) => {
      const x0 = X(s.start);
      const x1 = X(Math.min(s.end, duration));
      ctx.fillStyle = i % 2 ? C.wash : C.wash2;
      ctx.beginPath();
      ctx.roundRect(x0 + 0.5, sectionTop, Math.max(2, x1 - x0 - 1), H_SECTION, 5);
      ctx.fill();
      ctx.font = `600 11px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = C.muted;
      const avg = sectionAvg[i];
      const label = `${SECTION_LABELS_KO[s.label] ?? s.label}${avg !== null && x1 - x0 > 90 ? `  ${avg.toFixed(1)}%` : ''}`;
      if (x1 - x0 > 34) ctx.fillText(label, x0 + 9, sectionTop + H_SECTION / 2 + 0.5);
    });

    // Practice marks: numbered dots above the bars
    for (const m of marks) {
      const cx = Math.min(width - 9, Math.max(9, X(m.t)));
      const cy = marksTop + H_MARKS / 2;
      ctx.strokeStyle = C.rule;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + 0.5, cy + 8);
      ctx.lineTo(cx + 0.5, barsTop + H_BARS);
      ctx.stroke();
      ctx.fillStyle = C.fg;
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `700 10.5px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(m.n), cx, cy + 0.5);
      ctx.textAlign = 'left';
    }

    // Guide lines
    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    ctx.font = `500 10px ${FONT}`;
    ctx.textBaseline = 'bottom';
    for (const v of [90, 75].filter((x) => x > model.scoreFloor + 4)) {
      const y = barsTop + H_BARS - scoreHeight(v, model.scoreFloor);
      ctx.strokeStyle = C.rule;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
      ctx.fillStyle = C.faint;
      if (!simple) ctx.fillText(String(v), 3, y - 1);
    }
    ctx.restore();

    if (model.scoreFloor > 0 && !simple) {
      ctx.font = `500 10px ${FONT}`;
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = C.faint;
      ctx.fillText(String(model.scoreFloor), 3, barsTop + H_BARS);
    }

    // Half-beat bars: height = score, colour = grade
    const gap = pps * 0.19 > 3 ? 1 : 0;
    model.windows.forEach((w, i) => {
      const x = X(w.t0);
      const bw = Math.max(1, X(w.t1) - X(w.t0) - gap);
      if (w.team.total === null || !w.team.grade) {
        ctx.fillStyle = C.wash2;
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
        ctx.fillStyle = C.fg;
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

    // Pattern lane (hatched where nothing was judged), detail view only
    let i = laneTop < 0 ? model.windows.length : 0;
    while (i < model.windows.length) {
      const w = model.windows[i];
      const excluded = w.team.total === null;
      const key = excluded ? 'x' : w.pattern ?? 'unison';
      let j = i;
      while (j + 1 < model.windows.length && (model.windows[j + 1].team.total === null ? 'x' : model.windows[j + 1].pattern ?? 'unison') === key) j++;
      const x0 = X(w.t0);
      const x1 = X(model.windows[j].t1);
      if (key === 'x') {
        ctx.fillStyle = C.wash;
        ctx.fillRect(x0, laneTop, x1 - x0, H_LANE);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, laneTop, x1 - x0, H_LANE);
        ctx.clip();
        ctx.strokeStyle = C.hatch;
        ctx.lineWidth = 1;
        for (let hx = x0 - H_LANE; hx < x1; hx += 5) {
          ctx.beginPath();
          ctx.moveTo(hx, laneTop + H_LANE);
          ctx.lineTo(hx + H_LANE, laneTop);
          ctx.stroke();
        }
        ctx.restore();
      } else if (key === 'unison') {
        ctx.fillStyle = C.wash;
        ctx.beginPath();
        ctx.roundRect(x0, laneTop, x1 - x0, H_LANE, 4);
        ctx.fill();
      } else {
        const c = PATTERN_FILL[key] ?? C.faint;
        ctx.fillStyle = withAlpha(c, 0.12);
        ctx.strokeStyle = withAlpha(c, 0.5);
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
      ctx.fillStyle = C.wash;
      ctx.beginPath();
      ctx.roundRect(0, diffTop, width, H_LANE, 4);
      ctx.fill();
      model.windows.forEach((w, k) => {
        const v = refDiff[k];
        const x = X(w.t0);
        const bw = Math.max(1, X(w.t1) - x - gap);
        if (v === 1) {
          ctx.fillStyle = withAlpha(GRADE_COLORS.MISS, 0.8);
          ctx.fillRect(x, diffTop + 1, bw, H_LANE - 2);
        } else if (v === 2) {
          ctx.fillStyle = C.wash2;
          ctx.fillRect(x, diffTop + 5, bw, H_LANE - 10);
        } else if (v === 0) {
          ctx.fillStyle = withAlpha(GRADE_COLORS.PERFECT, 0.25);
          ctx.fillRect(x, diffTop + 6, bw, H_LANE - 12);
        }
      });
      ctx.font = `700 10px ${FONT}`;
      ctx.textBaseline = 'middle';
      const label = '기준과 다름';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.roundRect(3, diffTop + 1.5, tw + 10, H_LANE - 3, 4);
      ctx.fill();
      ctx.fillStyle = GRADE_COLORS.MISS;
      ctx.fillText(label, 8, diffTop + H_LANE / 2 + 0.5);
    }

    // Bar ticks + labels
    const barPx = model.bars.length > 1 ? X(model.bars[1].t0) - X(model.bars[0].t0) : 100;
    const every = barPx >= 26 ? 1 : barPx >= 13 ? 2 : barPx >= 7 ? 4 : 8;
    ctx.font = `500 10.5px ${FONT}`;
    ctx.textBaseline = 'middle';
    for (const b of model.bars) {
      const x = X(b.t0);
      ctx.strokeStyle = C.rule;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, ticksTop);
      ctx.lineTo(x + 0.5, ticksTop + 6);
      ctx.stroke();
      if (b.bar % every === 0 && barPx * every > 14) {
        ctx.fillStyle = C.faint;
        ctx.fillText(String(b.bar + 1), x + 4, ticksTop + 11);
      }
    }

    // Best 8-count
    const best = model.bestBar === null ? null : model.bars.find((b) => b.bar === model.bestBar);
    if (best) {
      const x0 = X(best.t0);
      const x1 = X(best.t1);
      ctx.strokeStyle = C.faint;
      ctx.fillStyle = 'rgba(17,17,19,0.03)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x0 + 0.5, barsTop - 2, x1 - x0 - 1, H_BARS + 4 + (laneTop < 0 ? 0 : GAP + H_LANE), 5);
      ctx.fill();
      ctx.stroke();
      ctx.font = `600 11px ${FONT}`;
      ctx.fillStyle = C.fg;
      ctx.textBaseline = 'middle';
      const label = x1 - x0 > 110 ? '★ 가장 잘 맞은 8카운트' : '★';
      ctx.fillText(label, x0 + 22, ticksTop + 11);
    }
  }, [model, width, duration, sectionAvg, refDiff, height, L, simple, marks]);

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
      line: w ? `${w.bar + 1}마디 ${w.count}카운트 · ${w.team.total !== null ? `${w.team.total.toFixed(1)}%` : '판정 제외'}${w.team.grade ? ` · ${GRADE_LABELS_KO[w.team.grade]}` : ''}` : null,
      color: w?.team.grade ? GRADE_COLORS[w.team.grade] : C.faint,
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
      <div ref={futureRef} className="pointer-events-none absolute top-0 bg-surface/40" style={{ height: height - H_TICKS }} />
      <div ref={headRef} className="pointer-events-none absolute left-0 top-0" style={{ height }}>
        <div className="absolute -left-px h-full w-[2px] rounded-full bg-fg" />
        <div className="absolute -left-[5px] -top-1 size-[10px] rotate-45 rounded-[2px] bg-fg" />
      </div>
      {hover && tooltip && (
        <div
          className="pointer-events-none absolute bottom-full z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-2.5 py-1.5 text-[11.5px] shadow-[var(--shadow-pop)]"
          style={{ left: Math.min(Math.max(hover.x, 70), Math.max(70, width - 70)) }}
        >
          <span className="font-semibold tabular-nums text-fg">{tooltip.time}</span>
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
