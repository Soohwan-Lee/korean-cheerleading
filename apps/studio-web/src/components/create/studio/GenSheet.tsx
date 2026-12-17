'use client';

import type { GenRoutineV1 } from '@kc/shared-domain';
import { armsKo, flatCounts, formationAt, formationKo, legsKo } from '@/lib/create/routine-view';
import s from './create.module.css';

/**
 * The generated routine as a club count sheet: one row of eight per 8-count. A hit is a solid line over the count,
 * a hold dotted (the arms stay; their name is greyed), a travel step a tape line with where the squad is heading.
 */
export function GenSheet({ routine, now, onPick }: { routine: GenRoutineV1; now: number | null; onPick: (idx: number) => void }) {
  const flat = flatCounts(routine);
  const travelTo = new Map<number, string>();
  for (const e of routine.formation?.events ?? []) for (let i = e.count_start; i < e.count_end; i++) travelTo.set(i, e.to_formation);

  return (
    <section className={s.sheet} aria-labelledby="gen-sheet-title">
      <div className={s.sheetHead}>
        <h2 id="gen-sheet-title" className={s.sheetTitle}>
          8카운트 악보
        </h2>
        <div className={s.sheetKey} aria-hidden="true">
          <span>
            <i className={s.keyHit} />
            동작
          </span>
          <span>
            <i className={s.keyHold} />
            유지
          </span>
          <span>
            <i className={s.keyStep} />
            스텝 이동
          </span>
        </div>
      </div>
      {routine.notation.map((counts, bi) => {
        const base = flat.findIndex((f) => f.bar === routine.bars[bi] && f.count === 1);
        return (
          <div key={routine.bars[bi]} className={s.barBlock}>
            <div className={s.barLabel}>
              <b>{routine.bars[bi]}번째 8카운트</b>
              <span>{formationKo(formationAt(routine, base))}</span>
            </div>
            <div className={s.barGrid}>
              {counts.map((c, ci) => {
                const idx = base + ci;
                const arms = armsKo(c.pair);
                const prev = ci > 0 ? counts[ci - 1] : bi > 0 ? routine.notation[bi - 1].at(-1) : undefined;
                const same = c.move === 'hold' && prev && prev.pair[0] === c.pair[0] && prev.pair[1] === c.pair[1];
                const legs = legsKo(c);
                const to = travelTo.get(idx);
                return (
                  <button
                    key={ci}
                    type="button"
                    className={s.cell}
                    data-move={c.move}
                    data-travel={c.travel ? 'true' : undefined}
                    data-now={now === idx ? 'true' : undefined}
                    aria-current={now === idx ? 'true' : undefined}
                    aria-label={`${routine.bars[bi]}번째 8카운트 ${ci + 1}: ${arms.text}${c.move === 'hold' ? ' 유지' : ''}${legs ? `, ${legs}` : ''}`}
                    onClick={() => onPick(idx)}
                  >
                    <span className={s.cellNo}>{ci + 1}</span>
                    <span className={s.cellArms}>
                      {same ? '그대로' : arms.both ? arms.text : (
                        <>
                          왼 {arms.left}
                          <br />
                          오른 {arms.right}
                        </>
                      )}
                    </span>
                    {to && ci === counts.findIndex((_, k) => travelTo.get(base + k) === to) && (
                      <span className={s.cellForm}>{formationKo(to)}로</span>
                    )}
                    {legs && <span className={s.cellLegs}>{legs}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}
