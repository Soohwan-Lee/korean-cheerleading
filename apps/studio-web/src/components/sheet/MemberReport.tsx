'use client';

import type { KcSheetV1 } from '@kc/shared-domain';
import { GRADE_STEPS, instruction, memberReport } from '@/lib/sheet/grade';
import { memberSlips, type FloorView } from '@/lib/sheet/formation';
import { shapeKo, type Bar } from '@/lib/sheet/shapes';
import { ArmFigure } from './ArmFigure';
import s from './sheet.module.css';

const sideKo = (x: 'L' | 'R') => (x === 'L' ? '왼팔' : '오른팔');

/**
 * "N번 리포트": shown when a member is picked. The member's overall match, the slips they keep repeating (with the
 * 8-counts where each happened) and the three 8-counts to practise first, each one press away from a looped replay.
 */
export function MemberReport({
  sheet,
  member,
  onSeek,
  onPractise,
  view,
}: {
  sheet: KcSheetV1;
  member: string;
  onSeek: (countIndex: number) => void;
  onPractise: (b: Bar) => void;
  view: FloorView;
}) {
  const r = memberReport(sheet, member);
  const label = GRADE_STEPS.find((g) => g.grade === r.grade)?.label ?? '';
  const habits = r.habits.filter((h) => h.times >= 2).slice(0, 3);
  const slips = memberSlips(sheet, member, view);
  const firstCount = (bar: number) => Math.max(0, sheet.counts.findIndex((c) => c.bar === bar));
  return (
    <section className={s.report} aria-label={`${member}번 리포트`}>
      <div className={s.reportHead}>
        <h2 className={s.h2}>
          <span className={s.num}>{member}</span>번 리포트
        </h2>
        <p className={s.reportScore}>
          <span className={s.reportPct} data-grade={r.grade}>
            {Math.round(r.score * 100)}%
          </span>
          자기 파트 대표 동작과 맞음 · {label}
        </p>
      </div>

      <div className={s.reportCols}>
        <div>
          <p className={s.label}>자꾸 반복되는 것</p>
          {habits.length === 0 ? (
            <p className={s.allClear}>두 번 넘게 반복된 실수는 없어요.</p>
          ) : (
            <ol className={s.habits}>
              {habits.map((h) => (
                <li key={`${h.side}${h.ref}${h.mine}`} className={s.habit}>
                  <div className={s.pair} aria-hidden>
                    <figure>
                      <ArmFigure L={h.side === 'L' ? h.ref : null} R={h.side === 'R' ? h.ref : null} className={s.figMd} />
                      <figcaption>대표 동작</figcaption>
                    </figure>
                    <figure>
                      <ArmFigure
                        L={h.side === 'L' ? h.mine : null}
                        R={h.side === 'R' ? h.mine : null}
                        tone={{ L: h.side === 'L' ? 'off' : 'plain', R: h.side === 'R' ? 'off' : 'plain' }}
                        should={h.side === 'L' ? { L: h.ref } : { R: h.ref }}
                        className={s.figMd}
                      />
                      <figcaption>{member}번</figcaption>
                    </figure>
                  </div>
                  <div>
                    <p className={s.fixDo}>
                      {sideKo(h.side)}을 <b>{instruction(h.ref)}</b>
                    </p>
                    <p className={s.fixNow}>
                      {shapeKo(h.mine)} 동작으로 {h.times}회 했어요
                    </p>
                    <p className={s.habitBars}>
                      {h.bars.map((b, k) => (
                        <button key={b} type="button" className={s.chip} onClick={() => onSeek(h.at[k] ?? h.at[0])}>
                          {b}번째
                        </button>
                      ))}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {slips.length > 0 && (
            <div className={s.reportForm}>
              <p className={s.label}>대형 자리</p>
              <p className={s.fixDo}>
                {slips.length >= 2 ? `짝과 거울이 안 맞는 자리에 선 8카운트가 ${slips.length}개 있어요.` : slips[0].text}
              </p>
              <p className={s.habitBars}>
                {slips.map((x) => (
                  <button key={x.bar} type="button" className={s.chip} title={x.text} onClick={() => onSeek(firstCount(x.bar))}>
                    {x.bar}번째 · {x.short}
                  </button>
                ))}
              </p>
              <p className={s.more}>{view === 'dancer' ? '무대에서 관객석을 바라볼 때' : '관객석에서 볼 때'}의 왼쪽, 오른쪽이에요.</p>
            </div>
          )}
        </div>
        <div>
          <p className={s.label}>먼저 연습할 8카운트</p>
          {r.worst.length === 0 ? (
            <p className={s.allClear}>특별히 약한 8카운트가 없어요.</p>
          ) : (
            <ol className={s.worstList}>
              {r.worst.map((w) => (
                <li key={w.bar.bar}>
                  <span className={s.worstNum}>{w.bar.bar}</span>
                  <span className={s.worstText}>
                    번째 8카운트 · {Math.round(w.score * 100)}% 맞음, 어긋난 팔 {w.off}개
                  </span>
                  <button type="button" className={s.tool} onClick={() => onPractise(w.bar)}>
                    반복 연습
                  </button>
                </li>
              ))}
            </ol>
          )}
          {r.unseenBars > 0 && <p className={s.more}>영상에서 {member}번이 안 보인 8카운트 {r.unseenBars}개는 빼고 셌어요.</p>}
        </div>
      </div>
    </section>
  );
}
