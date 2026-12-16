'use client';

import type { KcSheetV1, SheetCell } from '@kc/shared-domain';
import { instruction } from '@/lib/sheet/grade';
import { shapeKo, type Fix } from '@/lib/sheet/shapes';
import { ArmFigure, type ArmTone } from './ArmFigure';
import s from './sheet.module.css';

const sideKo = (x: 'L' | 'R') => (x === 'L' ? '왼팔' : '오른팔');
const toneOf = (c: SheetCell | undefined, side: 'L' | 'R'): ArmTone => {
  const r = side === 'L' ? c?.relL : c?.relR;
  return r === 'off' ? 'off' : r === 'near' ? 'near' : 'plain';
};

/** Fixes that are the same slip at the same counts, done by several members, become one item ("1·2번"). */
function merge(fixes: Fix[]): (Fix & { members: string[] })[] {
  const out = new Map<string, Fix & { members: string[] }>();
  for (const f of fixes) {
    const key = `${f.from}|${f.to}|${f.side}|${f.ref}|${f.mine}|${f.near}`;
    const hit = out.get(key);
    if (hit) hit.members.push(f.member);
    else out.set(key, { ...f, members: [f.member] });
  }
  return [...out.values()];
}

/**
 * What to check in this 8-count, as instructions a member can follow at once ("오른팔: 손허리로"), each with the
 * part's move and the member's move side by side. Pressing the count jumps the video there.
 */
export function FixList({ sheet, fixes, who, shown, onSeek }: { sheet: KcSheetV1; fixes: Fix[]; who: string | null; shown: number; onSeek: (i: number) => void }) {
  const items = merge(fixes);
  if (!items.length) return <p className={s.allClear}>이 8카운트는 {who ? `${who}번이` : '모두'} 자기 파트 대표 동작과 맞았어요.</p>;
  return (
    <>
      <ol className={s.fixes}>
        {items.slice(0, shown).map((f) => {
          const c = sheet.counts[f.from].cells[f.member];
          const tone = { L: f.side === 'L' ? toneOf(c, 'L') : 'plain', R: f.side === 'R' ? toneOf(c, 'R') : 'plain' } as const;
          const counts = `${sheet.counts[f.from].count}${f.to > f.from ? `–${sheet.counts[f.to].count}` : ''}카운트`;
          return (
            <li key={`${f.members.join()}${f.side}${f.from}`} className={s.fix}>
              <div>
                <button type="button" className={s.fixWhen} onClick={() => onSeek(f.from)}>
                  {counts} · {f.members.join('·')}번
                </button>
                <p className={s.fixDo}>
                  {sideKo(f.side)}을 <b>{instruction(f.ref)}</b>
                </p>
                <p className={s.fixNow}>
                  지금은 {shapeKo(f.mine)}
                  {f.near ? ' (한 칸 차이)' : ''}
                </p>
              </div>
              <div className={s.pair} aria-hidden>
                <figure>
                  <ArmFigure L={c?.refL ?? null} R={c?.refR ?? null} className={s.figMd} />
                  <figcaption>대표 동작</figcaption>
                </figure>
                <figure>
                  <ArmFigure L={c?.L ?? null} R={c?.R ?? null} tone={tone} should={{ L: c?.refL, R: c?.refR }} className={s.figMd} />
                  <figcaption>{f.members.length > 1 ? '지금' : `${f.member}번 지금`}</figcaption>
                </figure>
              </div>
            </li>
          );
        })}
      </ol>
      {items.length > shown && <p className={s.more}>나머지 {items.length - shown}곳은 아래 카운트 악보에 빨갛게 표시했어요.</p>}
    </>
  );
}
