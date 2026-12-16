import type { SheetShape } from '@kc/shared-domain';
import { armPath, FIG, shapeKo } from '@/lib/sheet/shapes';
import s from './sheet.module.css';

export type ArmTone = 'plain' | 'off' | 'near';

const { cx, shoulderX, shoulderY } = FIG;
// sports-pictogram body: separate head, tapered torso, two legs; drawn pale so the arms carry the information
const TORSO = `M${cx - shoulderX - 1} ${shoulderY - 1.5} H${cx + shoulderX + 1} L${cx + 4.5} ${shoulderY + 15} H${cx - 4.5} Z`;
const LEGS = `M${cx - 3} ${shoulderY + 15} L${cx - 4} ${shoulderY + 31} M${cx + 3} ${shoulderY + 15} L${cx + 4} ${shoulderY + 31}`;

/**
 * One count of one dancer, front view. Arms in ink on a pale body; an arm that is off is red (one grid step off:
 * amber) with the arm it should be drawn dashed; `quiet` greys the whole figure (it matches, nothing to see).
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
    <svg viewBox="0 0 60 56" className={`${className} ${quiet ? s.quiet : ''}`} role="img" aria-label={`왼팔 ${shapeKo(L)}, 오른팔 ${shapeKo(R)}`}>
      <g className={s.body}>
        <circle cx={cx} cy={shoulderY - 11} r={5.6} />
        <path d={TORSO} className={s.torso} />
        <path d={LEGS} className={s.legs} />
      </g>
      {sides.map(({ side, ghost }) => ghost && <path key={`g${side}`} d={ghost.d} className={s.ghost} />)}
      {sides.map(({ side, arm }) =>
        arm ? (
          <g key={side} className={tone[side] === 'off' ? s.armOff : tone[side] === 'near' ? s.armNear : s.arm}>
            <path d={arm.d} />
            {arm.dot && <circle cx={arm.dot[0]} cy={arm.dot[1]} r={3.3} />}
          </g>
        ) : null,
      )}
    </svg>
  );
}
