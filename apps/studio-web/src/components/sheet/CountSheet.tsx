'use client';

import { useState } from 'react';
import type { KcSheetV1, SheetCell } from '@kc/shared-domain';
import { cellMark, partGist, rowsOfBar, shapeKo, type Bar } from '@/lib/sheet/shapes';
import { ArmFigure, type ArmTone } from './ArmFigure';
import s from './sheet.module.css';

const toneOf = (c: SheetCell | undefined, side: 'L' | 'R'): ArmTone => {
  const r = side === 'L' ? c?.relL : c?.relR;
  return r === 'off' ? 'off' : r === 'near' ? 'near' : 'plain';
};

/**
 * The count sheet of one 8-count: a column per count, per part a row with the part's representative move, then
 * one row per member. Matching arms are drawn faint so only differences stand out. With a member picked, only
 * their part is shown unless the user opens the whole squad.
 */
export function CountSheet({ sheet, bar, ci, who, onPick }: { sheet: KcSheetV1; bar: Bar; ci: number; who: string | null; onPick: (i: number) => void }) {
  const [all, setAll] = useState(false);
  const groups = rowsOfBar(sheet, bar.bar);
  const shown = who && !all ? groups.filter((g) => g.members.includes(who)).map((g) => ({ ...g, members: [who] })) : groups;
  return (
    <section className={s.section}>
      <div className={s.sectionHead}>
        <h2 className={s.h2}>
          <span className={s.num}>{bar.bar}</span>번째 8카운트 악보
        </h2>
        {who ? (
          <button type="button" className={s.textLink} onClick={() => setAll((x) => !x)}>
            {all ? `${who}번만 보기` : '팀 전체 보기'}
          </button>
        ) : (
          <span className={s.aside}>칸을 누르면 그 카운트로 가요.</span>
        )}
      </div>
      <div className={s.paper}>
        <table className={s.table}>
          <thead>
            <tr>
              <th className={s.corner} />
              {bar.idx.map((i) => (
                <th key={i} className={s.cHead} data-now={i === ci} scope="col">
                  {sheet.counts[i].count}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => (
              <PartRows
                key={g.label ?? 'all'}
                label={g.label}
                gist={g.label === '파트 밖' ? '어느 파트와도 잘 맞지 않아 가장 비슷한 파트와 비교했어요' : partGist(sheet, bar, groups.find((x) => x.label === g.label)?.members ?? g.members)}
                members={g.members}
                partMembers={groups.find((x) => x.label === g.label)?.members ?? g.members}
                sheet={sheet}
                idx={bar.idx}
                ci={ci}
                who={who}
                onPick={onPick}
              />
            ))}
          </tbody>
        </table>
      </div>
      <p className={s.swipe}>표를 옆으로 밀면 나머지 카운트가 보여요.</p>
      <div className={s.legend}>
        <span>
          <ArmFigure L="T side" R="T side" className={s.legendFig} />
          파트 대표 동작
        </span>
        <span>
          <ArmFigure L="T side" R="T side" quiet className={s.legendFig} />
          대표와 같음
        </span>
        <span>
          <ArmFigure L="T side" R="up" tone={{ L: 'plain', R: 'off' }} should={{ R: 'T side' }} className={s.legendFig} />
          다른 팔 (점선이 해야 할 위치)
        </span>
        <span>
          <ArmFigure L="T side" R="high diagonal out" tone={{ L: 'plain', R: 'near' }} should={{ R: 'T side' }} className={s.legendFig} />
          한 칸 차이
        </span>
        <span>
          <i className={s.legendHatch} />
          움직이는 중이라 판단 안 함
        </span>
        <span>
          <span className={s.legendUnseen}>안 보임</span>
          영상에서 안 잡힘
        </span>
        <span>
          <span className={s.inferTag} data-static>
            추정
          </span>
          3D가 안 잡혀 실루엣(2D)으로 읽은 팔
        </span>
      </div>
    </section>
  );
}

function PartRows({
  label,
  gist,
  members,
  partMembers,
  sheet,
  idx,
  ci,
  who,
  onPick,
}: {
  label: string | null;
  gist: string;
  members: string[];
  /** everyone in the part (members may be just the picked member) */
  partMembers: string[];
  sheet: KcSheetV1;
  idx: number[];
  ci: number;
  who: string | null;
  onPick: (i: number) => void;
}) {
  return (
    <>
      <tr className={s.groupRow}>
        <td colSpan={idx.length + 1}>
          <b>{label ?? '모두'}</b>
          {label ? `${partMembers.join('·')}번, ` : ''}
          {gist}
        </td>
      </tr>
      {label !== '파트 밖' && (
        <tr className={s.refRow}>
          <th scope="row" className={s.rowHead}>
            <span className={s.rowRef}>대표</span>
          </th>
          {idx.map((i) => {
            const c = partMembers.map((m) => sheet.counts[i].cells[m]).find((x) => x?.refL || x?.refR);
            return (
              <td key={i} className={s.cell} data-now={i === ci}>
                <button type="button" className={s.cellBtn} onClick={() => onPick(i)} aria-label={`대표 동작 ${sheet.counts[i].count}카운트`}>
                  <ArmFigure L={c?.refL ?? null} R={c?.refR ?? null} />
                </button>
              </td>
            );
          })}
        </tr>
      )}
      {members.map((m) => (
        <tr key={m} className={m === who ? s.mine : undefined}>
          <th scope="row" className={s.rowHead}>
            <span className={s.rowNum}>{m}</span>
          </th>
          {idx.map((i) => {
            const c = sheet.counts[i].cells[m];
            const mark = cellMark(c);
            return (
              <td key={i} className={s.cell} data-now={i === ci}>
                <button
                  type="button"
                  onClick={() => onPick(i)}
                  className={`${s.cellBtn} ${mark === 'unsure' ? s.unsure : ''}`}
                  aria-label={mark === 'unseen' ? `${m}번 ${sheet.counts[i].count}카운트: 화면에서 안 보임` : `${m}번 ${sheet.counts[i].count}카운트: 왼팔 ${shapeKo(c?.L)}, 오른팔 ${shapeKo(c?.R)}`}
                >
                  {mark === 'unseen' ? (
                    <span className={s.unseen}>안 보임</span>
                  ) : (
                    <ArmFigure L={c?.L ?? null} R={c?.R ?? null} tone={{ L: toneOf(c, 'L'), R: toneOf(c, 'R') }} should={{ L: c?.refL, R: c?.refR }} quiet={mark === 'ok' || mark === 'unsure'} />
                  )}
                  {(c?.inferL || c?.inferR) && <span className={s.inferTag}>추정</span>}
                </button>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
