'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { IdsV1 } from '@kc/shared-domain';
import type { AnalysisModel } from '@/lib/analysis/model';
import { PATTERN_LABELS_KO, formatBarCount, formatTime } from '@/lib/analysis/format';
import { SECTION_LABELS_KO } from '@/lib/analysis/hud';
import { memberName } from '@/lib/analysis/ids';
import { GRADE_LABELS_KO, GRADE_PAINT, gradeInk, scoreInk, withAlpha } from '@/lib/overlay/grades';

const FONT = "'Pretendard Variable', Pretendard, sans-serif";
const H_RULER = 22;
const H_SECTION = 18;
const H_PATTERN = 14;
const H_TEAM = 40;
const H_DIFF = 12;
const ROW_GAP = 4;

/** Canvas colours of the dark review room (DESIGN.md, round 3); grades use the canvas paint set. */
const D = {
  fg: '#ededf0',
  bg: '#0c0c0e',
  muted: '#a0a0aa',
  faint: '#686872',
  rule: 'rgba(255,255,255,0.09)',
  wash: 'rgba(255,255,255,0.035)',
  wash2: 'rgba(255,255,255,0.065)',
  hatch: 'rgba(255,255,255,0.12)',
  guide: 'rgba(255,255,255,0.22)',
};

const PATTERN_FILL: Record<string, string> = {
  mirror: '#7d9cf0',
  wave: '#a98bea',
  canon: '#d39a6a',
  level: '#5cc3d4',
  transition: '#e08ab5',
};

/** Lane height per member: 14 px for a small team, down to 7 px for 20+ so the timeline never outgrows the video. */
function laneHeight(n: number): number {
  if (n <= 8) return 14;
  if (n <= 12) return 12;
  if (n <= 16) return 9;
  return 7;
}

interface Row {
  key: string;
  top: number;
  h: number;
}

function layout(detail: boolean, withRef: boolean, memberCount: number) {
  const rows: Row[] = [];
  let y = H_RULER + 6;
  const push = (key: string, h: number, gap = ROW_GAP) => {
    rows.push({ key, top: y, h });
    y += h + gap;
  };
  if (detail) {
    push('section', H_SECTION);
    push('pattern', H_PATTERN);
  }
  push('team', H_TEAM, 10);
  if (withRef) push('diff', H_DIFF, 10);
  const lane = laneHeight(memberCount);
  const laneGap = lane >= 12 ? 4 : 3;
  const lanesTop = y;
  for (let i = 0; i < memberCount; i++) push(`m${i}`, lane, laneGap);
  return { rows, lanesTop, lane, laneGap, height: y + 2 };
}

interface Props {
  model: AnalysisModel;
  ids: IdsV1;
  timeRef: RefObject<number>;
  duration: number;
  onSeek: (t: number) => void;
  /** reference mode: per half-beat window 1 = differs, 0 = matches, 2 = not compared */
  refDiff?: Uint8Array | null;
  /** detail view: adds the section and pattern rows */
  detail?: boolean;
  /** numbered markers matching the "연습할 곳" list */
  marks?: { t: number; n: number }[];
  focusId: string | null;
  /** members left out of the grading -> whether analysis.json already reflects it */
  exempt: Map<string, boolean>;
  onOpenMember: (id: string) => void;
}

function scoreHeight(v: number, floor: number): number {
  return Math.max(3, Math.min(1, Math.max(0, (v - floor) / (100 - floor))) * H_TEAM);
}

/**
 * The analysis timeline (Hudl/NLE style): an 8-count ruler, the team score per half-beat, and one lane per member
 * with that member's judgement in every half-beat, so "who was off, and when" reads at a glance. The lane labels
 * on the left open the member drawer. Click or drag anywhere on the track to seek.
 */
export function Timeline({ model, ids, timeRef, duration, onSeek, refDiff = null, detail = false, marks = [], focusId, exempt, onOpenMember }: Props) {
  const members = useMemo(() => [...model.members].sort((a, b) => a.slotOrder - b.slotOrder), [model.members]);
  const L = useMemo(() => layout(detail, !!refDiff, members.length), [detail, refDiff, members.length]);
  const outerRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const [outer, setOuter] = useState(0);
  const [hover, setHover] = useState<{ x: number; y: number; t: number } | null>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setOuter(el.getBoundingClientRect().width));
    ro.observe(el);
    setOuter(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);
  const narrow = outer > 0 && outer < 640;
  const gutter = narrow ? 64 : 120;
  const width = Math.max(0, outer - gutter);
  const height = L.height;
  const rowOf = useCallback((key: string) => L.rows.find((r) => r.key === key) ?? null, [L]);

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

  // Static layer: redraws only when the data, the focus or the size changes.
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
    const gap = pps * 0.19 > 3 ? 1 : 0;
    const team = rowOf('team');
    const lanesBottom = L.rows[L.rows.length - 1].top + L.rows[L.rows.length - 1].h;

    // Ruler: a tick per 8-count, a number every few (Ableton-style sparse labels)
    const barPx = model.bars.length > 1 ? X(model.bars[1].t0) - X(model.bars[0].t0) : 100;
    const every = [1, 2, 4, 8, 16].find((k) => barPx * k >= 30) ?? 16;
    // keep numbers clear of the practice tabs and the best-8-count star
    const bestX = model.bestBar === null ? null : model.bars.find((b) => b.bar === model.bestBar)?.t0;
    const busy = [...marks.map((m) => X(m.t)), ...(bestX === undefined || bestX === null ? [] : [X(bestX)])];
    ctx.font = `500 10.5px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    for (const b of model.bars) {
      const x = Math.round(X(b.t0)) + 0.5;
      const major = b.bar % every === 0;
      ctx.strokeStyle = major ? D.guide : D.rule;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, major ? H_RULER - 8 : H_RULER - 4);
      ctx.lineTo(x, H_RULER);
      ctx.stroke();
      if (major && !busy.some((bx) => bx > x - 12 && bx < x + 24)) {
        ctx.fillStyle = D.faint;
        ctx.fillText(String(b.bar + 1), x + 3, H_RULER - 9);
      }
    }
    ctx.fillStyle = D.rule;
    ctx.fillRect(0, H_RULER, width, 1);

    // Best 8-count: a faint band through every row, ★ on the ruler
    const best = model.bestBar === null ? null : model.bars.find((b) => b.bar === model.bestBar);
    if (best) {
      const x0 = X(best.t0);
      const x1 = X(best.t1);
      ctx.fillStyle = 'rgba(255,255,255,0.045)';
      ctx.fillRect(x0, H_RULER + 1, x1 - x0, lanesBottom - H_RULER);
      ctx.fillStyle = D.fg;
      ctx.font = `600 11px ${FONT}`;
      ctx.fillText('★', x0 + 2, H_RULER - 9);
    }

    // Detail rows: sections (A/B/C) and the movement pattern
    const sec = rowOf('section');
    if (sec) {
      (model.analysis.audio.sections ?? []).forEach((s, i) => {
        const x0 = X(s.start);
        const x1 = X(Math.min(s.end, duration));
        ctx.fillStyle = i % 2 ? D.wash : D.wash2;
        ctx.fillRect(x0 + 0.5, sec.top, Math.max(1, x1 - x0 - 1), sec.h);
        ctx.font = `550 10.5px ${FONT}`;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = D.muted;
        const avg = sectionAvg[i];
        const label = `${SECTION_LABELS_KO[s.label] ?? s.label}${avg !== null && x1 - x0 > 90 ? `  ${avg.toFixed(1)}` : ''}`;
        if (x1 - x0 > 34) ctx.fillText(label, x0 + 7, sec.top + sec.h / 2 + 0.5);
      });
    }
    const pat = rowOf('pattern');
    if (pat) {
      let i = 0;
      while (i < model.windows.length) {
        const w = model.windows[i];
        const key = w.team.total === null ? 'x' : (w.pattern ?? 'unison');
        let j = i;
        while (j + 1 < model.windows.length && (model.windows[j + 1].team.total === null ? 'x' : (model.windows[j + 1].pattern ?? 'unison')) === key) j++;
        const x0 = X(w.t0);
        const x1 = X(model.windows[j].t1);
        if (key === 'x') {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x0, pat.top, x1 - x0, pat.h);
          ctx.clip();
          ctx.strokeStyle = D.hatch;
          for (let hx = x0 - pat.h; hx < x1; hx += 5) {
            ctx.beginPath();
            ctx.moveTo(hx, pat.top + pat.h);
            ctx.lineTo(hx + pat.h, pat.top);
            ctx.stroke();
          }
          ctx.restore();
        } else if (key !== 'unison') {
          const c = PATTERN_FILL[key] ?? D.faint;
          ctx.fillStyle = withAlpha(c, 0.22);
          ctx.fillRect(x0, pat.top, x1 - x0, pat.h);
          if (x1 - x0 > 44) {
            ctx.font = `550 10px ${FONT}`;
            ctx.fillStyle = c;
            ctx.textBaseline = 'middle';
            ctx.fillText(PATTERN_LABELS_KO[key] ?? key, x0 + 5, pat.top + pat.h / 2 + 0.5);
          }
        } else {
          ctx.fillStyle = D.wash;
          ctx.fillRect(x0, pat.top, x1 - x0, pat.h);
        }
        i = j + 1;
      }
    }

    // Team score per half-beat: height = score, colour = grade
    if (team) {
      const base = team.top + team.h;
      ctx.fillStyle = D.rule;
      ctx.fillRect(0, base, width, 1);
      model.windows.forEach((w) => {
        const x = X(w.t0);
        const bw = Math.max(1, X(w.t1) - x - gap);
        if (w.team.total === null || !w.team.grade) {
          ctx.fillStyle = D.wash2;
          ctx.fillRect(x, base - 2, bw, 2);
          return;
        }
        const h = scoreHeight(w.team.total, model.scoreFloor);
        ctx.fillStyle = withAlpha(GRADE_PAINT[w.team.grade], 0.92);
        ctx.fillRect(x, base - h, bw, h);
      });
    }

    // Reference mode: where the members differ from the chosen reference
    const diff = rowOf('diff');
    if (diff && refDiff) {
      ctx.fillStyle = D.wash;
      ctx.fillRect(0, diff.top, width, diff.h);
      model.windows.forEach((w, k) => {
        const v = refDiff[k];
        const x = X(w.t0);
        const bw = Math.max(1, X(w.t1) - x - gap);
        if (v === 1) {
          ctx.fillStyle = withAlpha(GRADE_PAINT.MISS, 0.85);
          ctx.fillRect(x, diff.top, bw, diff.h);
        } else if (v === 0) {
          ctx.fillStyle = withAlpha(GRADE_PAINT.PERFECT, 0.3);
          ctx.fillRect(x, diff.top + 4, bw, diff.h - 8);
        }
      });
    }

    // One lane per member: that member's grade in every half-beat
    members.forEach((m, mi) => {
      const row = rowOf(`m${mi}`);
      if (!row) return;
      const out = exempt.get(m.id) === true;
      const dim = (focusId && focusId !== m.id) || out;
      ctx.fillStyle = focusId === m.id ? 'rgba(255,255,255,0.09)' : D.wash;
      ctx.fillRect(0, row.top, width, row.h);
      if (out) return;
      for (const w of model.windows) {
        const g = w.members[m.id]?.grade;
        if (!g) continue;
        const x = X(w.t0);
        const bw = Math.max(1, X(w.t1) - x - gap);
        ctx.fillStyle = withAlpha(GRADE_PAINT[g], dim ? 0.28 : g === 'PERFECT' ? 0.62 : 0.9);
        ctx.fillRect(x, row.top, bw, row.h);
      }
    });

    // Practice marks last, so they sit on top: numbered tabs on the ruler and a hairline down to the lanes
    for (const mk of marks) {
      const x = Math.round(X(mk.t)) + 0.5;
      ctx.strokeStyle = D.guide;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(x, H_RULER);
      ctx.lineTo(x, lanesBottom);
      ctx.stroke();
      ctx.setLineDash([]);
      const cx = Math.min(width - 8, Math.max(8, x));
      ctx.fillStyle = D.fg;
      ctx.beginPath();
      ctx.roundRect(cx - 7.5, 2, 15, 15, 3);
      ctx.fill();
      ctx.font = `650 10.5px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = D.bg;
      ctx.fillText(String(mk.n), cx, 10);
      ctx.textAlign = 'left';
    }
  }, [model, members, width, height, duration, sectionAvg, refDiff, marks, focusId, exempt, L, rowOf]);

  // Playhead follows the clock without re-rendering React.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const x = Math.min(width, Math.max(0, (timeRef.current / duration) * width));
      if (headRef.current) headRef.current.style.transform = `translateX(${x}px)`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [timeRef, duration, width]);

  const timeAt = useCallback(
    (clientX: number) => {
      const r = wrapRef.current?.getBoundingClientRect();
      if (!r || r.width === 0) return 0;
      return Math.min(duration, Math.max(0, ((clientX - r.left) / r.width) * duration));
    },
    [duration],
  );

  const tooltip = useMemo(() => {
    if (!hover) return null;
    const w = model.windows.find((x) => hover.t >= x.t0 && hover.t < x.t1) ?? null;
    const laneIndex = members.findIndex((_, i) => {
      const r = rowOf(`m${i}`);
      return r && hover.y >= r.top - 2 && hover.y <= r.top + r.h + 2;
    });
    const m = laneIndex >= 0 ? members[laneIndex] : null;
    const where = w ? formatBarCount(w.bar, w.count) : formatTime(hover.t);
    if (m) {
      const mj = w?.members[m.id];
      return { where, who: memberName(m, ids), dot: m.color, value: mj?.total ?? null, grade: mj?.grade ?? null };
    }
    return { where, who: '팀', dot: null, value: w?.team.total ?? null, grade: w?.team.grade ?? null };
  }, [hover, model, members, rowOf, ids]);

  const summary = model.analysis.summary;
  const teamRow = rowOf('team');
  const labelSize = L.lane + L.laneGap >= 15 ? 12 : L.lane + L.laneGap >= 12 ? 11 : 10;
  return (
    <div ref={outerRef} className="relative flex select-none" data-testid="timeline">
      {/* Lane labels */}
      <div className="relative shrink-0" style={{ width: gutter, height }}>
        <div className="absolute left-0 text-[10.5px] text-faint" style={{ top: 4 }}>
          8카운트
        </div>
        {rowOf('section') && (
          <div className="absolute left-0 text-[11px] text-faint" style={{ top: rowOf('section')!.top + 2 }} title="소리 크기가 비슷한 8카운트끼리 묶은 이름이에요 (A, B, C…). ★는 팀이 가장 잘 맞은 8카운트예요.">
            구간
          </div>
        )}
        {rowOf('pattern') && (
          <div className="absolute left-0 text-[11px] leading-none text-faint" style={{ top: rowOf('pattern')!.top + 2 }}>
            동작 패턴
          </div>
        )}
        {teamRow && (
          <div className="absolute inset-x-0 flex items-end justify-between pr-3" style={{ top: teamRow.top, height: teamRow.h }}>
            <span className="text-[12px] font-[550] text-fg">팀</span>
            {!narrow && <span className="text-[12px] tabular-nums text-muted">{summary.total === null ? '–' : summary.total.toFixed(1)}</span>}
          </div>
        )}
        {rowOf('diff') && (
          <div className="absolute left-0 text-[11px] leading-none" style={{ top: rowOf('diff')!.top + 1, color: gradeInk('MISS') }}>
            기준과 다름
          </div>
        )}
        {members.map((m, i) => {
          const r = rowOf(`m${i}`);
          if (!r) return null;
          const total = summary.members[m.id]?.total ?? null;
          const out = exempt.get(m.id) === true;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onOpenMember(m.id)}
              className={`absolute inset-x-0 -ml-1.5 flex items-center gap-1.5 rounded-[4px] pl-1.5 pr-3 text-left transition-colors duration-100 hover:bg-subtle ${focusId && focusId !== m.id ? 'opacity-50' : ''}`}
              style={{ top: r.top - L.laneGap / 2, height: r.h + L.laneGap, fontSize: labelSize }}
              title={`${memberName(m, ids)} · 누르면 점수와 연습 카드`}
              data-member={m.id}
            >
              <span className="size-1.5 shrink-0 rounded-full" style={{ background: m.color }} />
              <span className={`min-w-0 flex-1 truncate leading-none ${focusId === m.id ? 'font-[550] text-fg' : 'text-muted'}`}>{memberName(m, ids)}</span>
              {!narrow && (
                <span className="shrink-0 leading-none tabular-nums" style={{ color: out || total === null ? 'var(--color-faint)' : 'var(--color-muted)' }}>
                  {out ? '제외' : total === null ? '–' : total.toFixed(0)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Track */}
      <div
        ref={wrapRef}
        className="relative min-w-0 flex-1 cursor-pointer touch-none"
        style={{ height }}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          onSeek(timeAt(e.clientX));
        }}
        onPointerMove={(e) => {
          const r = wrapRef.current?.getBoundingClientRect();
          const t = timeAt(e.clientX);
          setHover({ x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0), t });
          if (dragging.current) onSeek(t);
        }}
        onPointerUp={() => (dragging.current = false)}
        onPointerLeave={() => setHover(null)}
      >
        <canvas ref={canvasRef} className="absolute inset-0" style={{ width, height }} />
        {hover && <div className="pointer-events-none absolute top-0 w-px bg-white/25" style={{ left: hover.x, height }} />}
        <div ref={headRef} className="pointer-events-none absolute left-0 top-0" style={{ height }}>
          <div className="absolute -left-px top-0 h-full w-[2px] bg-fg" />
          <div className="absolute -left-[5px] top-0 h-[7px] w-[10px] bg-fg [clip-path:polygon(0_0,100%_0,50%_100%)]" />
        </div>
        {hover && tooltip && (
          <div
            className="pointer-events-none absolute z-10 flex items-center gap-2 whitespace-nowrap rounded-md bg-raised px-2.5 py-1.5 text-[12px] shadow-[var(--shadow-pop)]"
            style={{ left: Math.min(Math.max(hover.x + 12, 0), Math.max(0, width - 200)), top: Math.max(0, hover.y - 36) }}
          >
            <span className="tabular-nums text-muted">{tooltip.where}</span>
            <span className="flex items-center gap-1.5 text-fg">
              {tooltip.dot && <span className="size-1.5 rounded-full" style={{ background: tooltip.dot }} />}
              {tooltip.who}
            </span>
            {tooltip.value !== null ? (
              <span className="font-[550] tabular-nums" style={{ color: scoreInk(tooltip.value) }}>
                {tooltip.value.toFixed(0)}
                {tooltip.grade && <span className="ml-1 font-normal">{GRADE_LABELS_KO[tooltip.grade]}</span>}
              </span>
            ) : (
              <span className="text-faint">판정 없음</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
