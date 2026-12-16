import type { SheetShape } from '@kc/shared-domain';
import { armPath, shapeKo } from '@/lib/sheet/shapes';
import s from './sheet.module.css';

export type ArmTone = 'plain' | 'off' | 'near';

/**
 * A small front-view pictogram of both arms, drawn like a coach's sketch on a count sheet. An arm that is off is
 * drawn in red (one grid step off: amber) with the arm it should be shown dashed; `quiet` greys the figure out.
 */
export function ArmFigure({
  L,
  R,
  tone = { L: 'plain', R: 'plain' },
  should,
  quiet = false,
  className = s.fig,
}: {
  L: SheetShape | null;
  R: SheetShape | null;
  tone?: { L: ArmTone; R: ArmTone };
  should?: { L?: SheetShape | null; R?: SheetShape | null };
  quiet?: boolean;
  className?: string;
}) {
  const sides = (['L', 'R'] as const).map((side) => ({
    side,
    arm: armPath(side === 'L' ? L : R, side),
    ghost: tone[side] !== 'plain' && should?.[side] ? armPath(should[side] ?? null, side) : null,
  }));
  return (
    <svg viewBox="0 0 46 52" className={`${className} ${quiet ? s.quiet : ''}`} role="img" aria-label={`왼팔 ${shapeKo(L)}, 오른팔 ${shapeKo(R)}`}>
      <g className={s.body}>
        <path d="M17 19h12M23 19v16M23 35l-5 13M23 35l5 13" />
      </g>
      <circle cx={23} cy={9} r={5} className={s.head} />
      {sides.map(({ side, ghost }) => ghost && <path key={`g${side}`} d={ghost.d} className={s.ghost} />)}
      {sides.map(({ side, arm }) =>
        arm ? (
          <g key={side} className={tone[side] === 'off' ? s.armOff : tone[side] === 'near' ? s.armNear : s.arm}>
            <path d={arm.d} />
            {arm.dot && <circle cx={arm.dot[0]} cy={arm.dot[1]} r={2.6} className={s.dot} />}
          </g>
        ) : null,
      )}
    </svg>
  );
}
