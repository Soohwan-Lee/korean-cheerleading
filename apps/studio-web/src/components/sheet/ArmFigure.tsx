import type { SheetShape } from '@kc/shared-domain';
import { armPath, shapeKo } from '@/lib/sheet/shapes';

/** A small front-view pictogram of both arms, drawn like a coach's sketch on a count sheet. */
export function ArmFigure({ L, R, className = 'h-[52px] w-[46px]' }: { L: SheetShape | null; R: SheetShape | null; className?: string }) {
  const arms = [armPath(L, 'L'), armPath(R, 'R')];
  return (
    <svg viewBox="0 0 46 52" className={className} role="img" aria-label={`왼팔 ${shapeKo(L)}, 오른팔 ${shapeKo(R)}`}>
      <g fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 19h12M23 19v16M23 35l-5 13M23 35l5 13" />
        {arms.map((a, i) => a && <path key={i} d={a.d} />)}
      </g>
      <circle cx={23} cy={9} r={5} fill="currentColor" />
      {arms.map((a, i) => a?.dot && <circle key={i} cx={a.dot[0]} cy={a.dot[1]} r={2.6} fill="currentColor" />)}
    </svg>
  );
}
