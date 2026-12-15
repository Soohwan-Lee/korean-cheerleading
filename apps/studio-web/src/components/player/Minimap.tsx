'use client';

import type { FloorCalibration } from '@kc/shared-domain';
import { floorSize, floorState } from '@/lib/analysis/floor-calib';
import type { Hud } from '@/lib/analysis/hud';
import type { OverlayPerson, TargetOverlay } from '@/lib/overlay/draw';
import { Card } from './MetricCards';

interface Props {
  floor: FloorCalibration | null;
  people: OverlayPerson[];
  targets: TargetOverlay[];
  hud: Hud;
  focusId: string | null;
  /** opens the "무대 바닥 맞추기" mode (absent when there is no video to click on) */
  onCalibrate?: () => void;
}

/** Top-down stage view: members as dots with names, centre axis, audience at the bottom. */
export function Minimap({ floor, people, targets, hud, focusId, onCalibrate }: Props) {
  const state = floorState(floor);
  const size = floor && state === 'calibrated' ? floorSize(floor) : null;
  const stage = floor?.stagePoints ?? [[-4, 0], [4, 0], [4, 5], [-4, 5]];
  const xs = stage.map((p) => p[0]);
  const ys = stage.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const pad = 0.5;
  const vx = x0 - pad;
  const vw = x1 - x0 + pad * 2;
  const vh = y1 - y0 + pad + 0.75;
  const sx = (x: number) => x;
  const sy = (y: number) => y1 - y;
  const placed = people.filter((p) => p.floor && !p.excluded);
  const pat = hud.patternLabel;
  return (
    <div className="relative overflow-hidden rounded-lg border border-line bg-surface">
      {!floor && placed.length === 0 ? (
        <div className="grid h-32 place-items-center px-4 text-center text-[12px] text-faint">바닥 보정 정보가 없어 대형 지도를 그릴 수 없습니다</div>
      ) : (
        <svg viewBox={`${vx} ${-pad} ${vw} ${vh}`} className="block w-full" style={{ aspectRatio: `${vw} / ${vh}` }} preserveAspectRatio="xMidYMid meet">
          <defs>
            <pattern id="mm-grid" width="1" height="1" patternUnits="userSpaceOnUse" x={x0} y={y0}>
              <path d="M 1 0 L 0 0 0 1" fill="none" style={{ stroke: "var(--color-line)" }} strokeWidth="0.02" />
            </pattern>
          </defs>
          <rect x={x0} y={sy(y1)} width={x1 - x0} height={y1 - y0} rx={0.12} fill="url(#mm-grid)" style={{ stroke: "var(--color-line2)" }} strokeWidth={0.03} />
          <line x1={sx(0)} y1={sy(y1)} x2={sx(0)} y2={sy(y0)} style={{ stroke: "var(--color-faint)" }} strokeWidth={0.03} strokeDasharray="0.14 0.12" />
          <text x={sx(0)} y={sy(y0) + 0.42} textAnchor="middle" fontSize={0.28} style={{ fill: "var(--color-faint)" }} fontWeight={500}>▼ 관객석</text>
          {targets.map((t, i) => (
            <circle key={i} cx={sx(t.floor[0])} cy={sy(t.floor[1])} r={0.34} fill="none" stroke={t.color} strokeWidth={0.04} strokeDasharray="0.12 0.1" opacity={0.9} />
          ))}
          {placed.map((p) => {
            const dim = focusId && p.id !== focusId ? 0.25 : 1;
            const [fx, fy] = p.floor as [number, number];
            const color = p.color ?? '#8b8b96';
            return (
              <g key={p.rawId} opacity={dim}>
                <circle cx={sx(fx)} cy={sy(fy)} r={0.19} fill={color} style={{ stroke: "var(--color-surface)" }} strokeWidth={0.05} />
                <text x={sx(fx)} y={sy(fy) + 0.56} textAnchor="middle" fontSize={0.28} style={{ fill: p.isMember ? 'var(--color-fg)' : 'var(--color-faint)' }} fontWeight={500}>{p.isMember ? p.name : p.id}</text>
              </g>
            );
          })}
        </svg>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-line px-2.5 py-1.5 text-[11.5px]" data-testid="floor-badge" data-state={state}>
        <span className={`flex min-w-0 items-center gap-1.5 font-medium ${state === 'calibrated' ? 'text-perfect' : 'text-warn'}`}>
          <span className="size-1.5 shrink-0 rounded-full" style={{ background: 'currentColor' }} />
          <span className="truncate">
            {size ? `보정됨 · 가로 ${size.w.toFixed(1)}m × 세로 ${size.d.toFixed(1)}m` : state === 'approximate' ? '대략 추정 · 거리는 정확하지 않아요' : '바닥 보정 없음'}
          </span>
        </span>
        {onCalibrate && (
          <button type="button" className="shrink-0 rounded-md px-1.5 py-1 text-[12px] font-medium text-accent hover:bg-accent-soft" onClick={onCalibrate} data-testid="floor-open" title="영상 속 무대 바닥 네 모서리를 눌러 대형·이동 거리를 맞춰요">
            {state === 'calibrated' ? '바닥 다시 맞추기' : '바닥 맞추기 (대형 점수용)'}
          </button>
        )}
      </div>
      {pat && <span className="absolute left-2 top-2 rounded-md bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-muted">{pat}</span>}
    </div>
  );
}

export function FormationCard({ hud, ...rest }: Props) {
  const f = hud.metrics.formation;
  return (
    <section className="side-section">
    <Card title="대형 · 동선" value={f} raw={hud.window?.team.formation == null ? (floorState(rest.floor) === 'calibrated' ? '이번 구간 판정 없음' : '바닥을 맞추면 대형 점수도 매겨요') : `이번 구간 ${hud.window.team.formation.toFixed(0)}점${hud.window.pattern === 'transition' ? ' · 이동 중' : ''}`}>
      <Minimap hud={hud} {...rest} />
    </Card>
    </section>
  );
}
