'use client';

import type { GenFloorCoord, GenRoutineV1 } from '@kc/shared-domain';
import { formationAt, formationKo, positionsAt } from '@/lib/create/routine-view';
import s from './create.module.css';

/**
 * The floor seen from above, audience at the bottom: members as numbered dots at the current count. While the squad
 * travels, the dots move along their paths and the spots they are heading to are drawn as rings.
 */
export function FloorMap({ routine, at }: { routine: GenRoutineV1; at: number }) {
  const f = routine.formation;
  const pos = positionsAt(routine, at);
  if (!f || !pos) return null;

  const all: GenFloorCoord[] = [...f.start_coords, ...f.events.flatMap((e) => [...e.from_coords, ...e.to_coords])];
  const xs = all.map((c) => c[0]);
  const zs = all.map((c) => c[1]);
  const pad = 0.75;
  const x0 = Math.min(-2, ...xs) - pad;
  const x1 = Math.max(2, ...xs) + pad;
  const z0 = Math.min(-1, ...zs) - pad;
  const z1 = Math.max(1, ...zs) + pad;
  const W = 300;
  const H = Math.round((W * (z1 - z0)) / (x1 - x0)) + 22;
  const sx = (x: number) => ((x - x0) / (x1 - x0)) * W;
  const sz = (z: number) => ((z - z0) / (z1 - z0)) * (H - 22);
  const r = Math.max(9, Math.min(14, (W / (x1 - x0)) * 0.3));

  const ev = f.events.find((e) => at >= e.count_start && at < e.count_end);
  const label = pos.travelling && pos.to ? `${formationKo(pos.to)}로 이동 중` : formationKo(formationAt(routine, at));

  return (
    <figure>
      <svg className={s.floor} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`대형: ${label}`}>
        <line x1={W / 2} x2={W / 2} y1={6} y2={H - 26} stroke="#c9ced8" strokeDasharray="3 4" />
        {ev &&
          ev.to_coords.map(([x, z], m) => (
            <g key={`t${m}`}>
              <line x1={sx(pos.coords[m][0])} y1={sz(pos.coords[m][1])} x2={sx(x)} y2={sz(z)} stroke="#f2c230" strokeWidth={2} />
              <circle cx={sx(x)} cy={sz(z)} r={r} fill="none" stroke="#8a92a3" strokeDasharray="3 3" />
            </g>
          ))}
        {pos.coords.map(([x, z], m) => (
          <g key={m}>
            <circle cx={sx(x)} cy={sz(z)} r={r} fill="#1a2130" stroke={pos.travelling ? '#f2c230' : '#fff'} strokeWidth={2} />
            <text x={sx(x)} y={sz(z) + 4.5} textAnchor="middle" fontSize={13} fontWeight={700} fill="#fff" fontFamily="var(--font-num)">
              {m + 1}
            </text>
          </g>
        ))}
        <text x={W / 2} y={H - 7} textAnchor="middle" fontSize={11} fill="#8a92a3">
          관객 쪽
        </text>
      </svg>
      <figcaption className={s.floorCaption}>{label}</figcaption>
    </figure>
  );
}

