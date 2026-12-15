'use client';

import { useEffect, useRef } from 'react';
import type { Hud } from '@/lib/analysis/hud';
import type { AnalysisModel } from '@/lib/analysis/model';
import type { OverlayPerson } from '@/lib/overlay/draw';
import { GRADE_LABELS_KO, gradeFromScore, scoreColor, withAlpha } from '@/lib/overlay/grades';

function Bar({ value }: { value: number | null }) {
  const c = scoreColor(value);
  return (
    <div className="h-1 overflow-hidden rounded-full bg-hover">
      <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%`, background: c }} />
    </div>
  );
}

/** One metric: title + grade, number, thin bar, an optional figure, and the raw measurement. Flat, no box of its own. */
export function Card({ title, value, badge, raw, sub, children, className = '' }: { title: string; value: number | null; badge?: string | null; raw: string; sub?: string; children?: React.ReactNode; className?: string }) {
  const g = gradeFromScore(value);
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[12.5px] font-medium text-muted">{title}</div>
        {(badge ?? g) && <span className="text-[11px] font-semibold" style={{ color: scoreColor(value) }}>{badge ?? (g ? GRADE_LABELS_KO[g] : '')}</span>}
      </div>
      <div className="flex items-baseline gap-1">
        <span className="text-[26px] font-bold leading-none tracking-[-0.02em] tabular-nums" style={{ color: value === null ? undefined : scoreColor(value) }}>{value === null ? <span className="text-faint">–</span> : value.toFixed(0)}</span>
        <span className="text-[12px] text-faint">점</span>
      </div>
      <Bar value={value} />
      {children}
      <div className="text-[12px] leading-snug text-muted">{raw}</div>
      {sub && <div className="text-[11.5px] leading-snug tabular-nums text-faint">{sub}</div>}
    </div>
  );
}

/** All members' limbs, normalised by their own shoulder/hip width and drawn on top of each other. */
function LimbOverlay({ people, kind, aspect }: { people: OverlayPerson[]; kind: 'arm' | 'leg'; aspect: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const W = 150;
    const H = 96;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(17,17,19,0.12)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(W / 2, 4);
    ctx.lineTo(W / 2, H - 4);
    ctx.stroke();
    ctx.setLineDash([]);
    const [a, b, chains] = kind === 'arm' ? [5, 6, [[5, 7, 9], [6, 8, 10]]] as const : [11, 12, [[11, 13, 15], [12, 14, 16]]] as const;
    const ox = W / 2;
    const oy = kind === 'arm' ? 50 : 14;
    const unitPx = kind === 'arm' ? 30 : 17;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const p of people) {
      if (!p.isMember || p.excluded || p.judgement?.abstain) continue;
      const A = p.kp[a];
      const B = p.kp[b];
      if (A[2] < 0.3 || B[2] < 0.3) continue;
      const width = Math.hypot((A[0] - B[0]) * aspect, A[1] - B[1]);
      if (width < 1e-4) continue;
      const cx = (A[0] + B[0]) / 2;
      const cy = (A[1] + B[1]) / 2;
      const color = p.color ?? '#8B8B96';
      ctx.strokeStyle = withAlpha(color, 0.85);
      ctx.lineWidth = 2;
      for (const chain of chains) {
        ctx.beginPath();
        let started = false;
        for (const idx of chain) {
          const k = p.kp[idx];
          if (k[2] < 0.25) continue;
          const x = ox + (((k[0] - cx) * aspect) / width) * unitPx;
          const y = oy + ((k[1] - cy) / width) * unitPx;
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }
  }, [people, kind, aspect]);
  return <canvas ref={ref} style={{ width: 150, height: 96 }} className="mx-auto w-full max-w-[150px] rounded-lg bg-subtle" />;
}

function TimingBar({ dots, band, meanErr }: { dots: { color: string; err: number; name: string }[]; band: number; meanErr: number | null }) {
  const R = 0.3;
  const x = (e: number) => ((Math.max(-R, Math.min(R, e)) + R) / (2 * R)) * 100;
  return (
    <div>
      <div className="relative h-8 rounded-lg bg-subtle">
        <div className="absolute inset-y-1.5 rounded-md bg-perfect/12" style={{ left: `${x(-band)}%`, width: `${x(band) - x(-band)}%` }} />
        <div className="absolute inset-y-1 left-1/2 w-px bg-line2" />
        {dots.map((d, i) => (
          <span key={i} title={`${d.name} ${d.err >= 0 ? '+' : ''}${d.err.toFixed(2)}초`} className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface" style={{ left: `${x(d.err)}%`, background: d.color }} />
        ))}
        {meanErr !== null && <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded bg-fg" style={{ left: `${x(meanErr)}%` }} />}
      </div>
      <div className="mt-1 flex justify-between text-[10.5px] font-medium text-faint">
        <span>← 빠름</span>
        <span>±{band.toFixed(2)}초 이내 PERFECT</span>
        <span>늦음 →</span>
      </div>
    </div>
  );
}

export function MetricCards({ hud, model, people }: { hud: Hud; model: AnalysisModel; people: OverlayPerson[] }) {
  const aspect = model.analysis.source.width / model.analysis.source.height;
  const th = model.analysis.judgements.thresholds;
  const raw = (unit: string, mean: number | null, digits: number) => (mean === null ? '이번 구간 판정 없음' : `평균 ${mean.toFixed(digits)}${unit} 차이`);
  const share = (m: 'arm' | 'leg' | 'timing') => {
    const s = hud.raw[m].share;
    return s ? `누적 PERFECT ${s.perfect.toFixed(0)}% · MISS ${s.miss.toFixed(0)}%` : undefined;
  };
  const dots = people
    .filter((p) => p.isMember && p.judgement && !p.judgement.abstain && p.judgement.timingErrSec !== null)
    .map((p) => ({ color: p.color ?? '#8B8B96', err: p.judgement!.timingErrSec as number, name: p.name }));
  const meanErr = dots.length ? dots.reduce((s, d) => s + d.err, 0) / dots.length : null;
  return (
    <section className="side-section grid grid-cols-2 gap-x-5 gap-y-6">
      <Card title="팔 각도" value={hud.metrics.arm} raw={raw('°', hud.raw.arm.meanAbs, 1)} sub={share('arm')}>
        <LimbOverlay people={people} kind="arm" aspect={aspect} />
      </Card>
      <Card title="다리 각도" value={hud.metrics.leg} raw={raw('°', hud.raw.leg.meanAbs, 1)} sub={share('leg')}>
        <LimbOverlay people={people} kind="leg" aspect={aspect} />
      </Card>
      <div className="col-span-2 border-t border-line pt-5">
        <Card title="박자" value={hud.metrics.timing} raw={meanErr === null ? '이번 구간 판정 없음' : `평균 ${meanErr >= 0 ? '+' : '−'}${Math.abs(meanErr).toFixed(2)}초 ${meanErr >= 0 ? '늦음' : '빠름'} · 개인별 점`} sub={share('timing')}>
          <TimingBar dots={dots} band={th.timing[0]} meanErr={meanErr} />
        </Card>
      </div>
    </section>
  );
}
