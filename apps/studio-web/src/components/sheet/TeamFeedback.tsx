'use client';

import { useMemo } from 'react';
import type { KcSheetV1 } from '@kc/shared-domain';
import { scoreWords, teamHabits, teamMoments, type TeamMoment } from '@/lib/sheet/feedback';
import { shapeKo } from '@/lib/sheet/shapes';
import { countIndex, practiceSpan, stillUrl } from './feedback-ui';
import { Still } from './Still';
import f from './feedback.module.css';

const NUM = ['①', '②', '③'];

/** The members who made this moment's slip (not everyone who slipped somewhere in the 8-count), each at the count they did it. */
function doersOf(sheet: KcSheetV1, mo: TeamMoment): { member: string; t: number }[] {
  const { side, from, to } = mo.what;
  const out: { member: string; t: number }[] = [];
  for (const m of mo.members) {
    let best: { member: string; t: number; main: boolean } | null = null;
    for (const c of sheet.counts) {
      if (c.bar !== mo.bar || !mo.counts.includes(c.count)) continue;
      const cell = c.cells[m];
      if (!cell) continue;
      const hit = (side === 'L' ? cell.L : cell.R) === from && (side === 'L' ? cell.refL : cell.refR) === to && (side === 'L' ? cell.relL : cell.relR) === 'off';
      if (hit && (!best || (!best.main && c.count === mo.mainCount))) best = { member: m, t: c.t, main: c.count === mo.mainCount };
    }
    if (best) out.push({ member: best.member, t: best.main ? mo.t : best.t });
  }
  return out;
}

const countRange = (c: number[]) => (c.length > 1 && c[c.length - 1] !== c[0] ? `${c[0]}~${c[c.length - 1]}카운트` : `${c[0]}카운트`);

/**
 * Feedback for the practice lead: one line on how the team did, then at most three moments to re-drill, in song
 * order. Each moment says what to do, shows a member who did it as the example next to the members who did not,
 * and plays the moment from two counts before, slowed down, on repeat.
 */
export function TeamFeedback({
  clipId,
  sheet,
  teamAvg,
  onPractise,
  onWho,
}: {
  clipId: string;
  sheet: KcSheetV1;
  teamAvg: number | null;
  onPractise: (span: [number, number]) => void;
  onWho: (m: string) => void;
}) {
  const moments = useMemo(() => teamMoments(sheet, 3).sort((a, b) => a.bar - b.bar), [sheet]);
  const habits = useMemo(() => teamHabits(sheet, 2), [sheet]);
  const pct = teamAvg === null ? null : Math.round(teamAvg * 100);

  return (
    <div className={f.panel}>
      <p className={f.kicker}>팀 전체</p>
      <h2 className={f.headline}>
        {scoreWords(teamAvg)}
        {moments.length ? ` · ${moments.length}곳만 다시 맞춰요` : ''}
      </h2>
      {pct !== null && <p className={f.sub}>팔 동작 일치율 {pct}% · 애매한 동작은 빼고 셌어요</p>}

      {moments.length === 0 && <p className={f.empty}>다시 맞출 곳이 없어요. 영상으로 마지막 확인만 해 보세요.</p>}

      <ol className={f.cards}>
        {moments.map((mo, k) => {
          const i0 = countIndex(sheet, mo.bar, mo.counts[0]);
          const i1 = countIndex(sheet, mo.bar, mo.counts[mo.counts.length - 1]);
          const span = i0 >= 0 && i1 >= 0 ? practiceSpan(sheet, i0, i1) : null;
          const doers = doersOf(sheet, mo);
          const shown = doers.slice(0, 3);
          const others = mo.members.length - doers.length;
          return (
            <li key={mo.bar} className={f.card}>
              <p className={f.where}>
                <span className={f.num}>{NUM[k]}</span> {mo.bar}번째 8카운트 · {countRange(mo.counts)}
              </p>
              <p className={f.todo}>{mo.instruction}</p>
              <p className={f.why}>
                {doers.length === 1 ? `${doers[0].member}번이` : `${doers.length}명이`} &lsquo;{shapeKo(mo.what.from)}&rsquo;(으)로 했어요
                {others > 0 && <span className={f.whyMore}> · 다른 동작 어긋남 {others}명</span>}
              </p>
              <div className={f.photos}>
                {mo.refMember && <Still src={stillUrl(clipId, mo.t, mo.refMember)} caption={`비교 기준 · ${mo.refMember}번`} tone="ref" />}
                <div className={f.photoStack}>
                  {shown.map(({ member: m, t }) => (
                    <button key={m} type="button" className={f.photoBtn} onClick={() => onWho(m)} title={`${m}번 피드백 보기`}>
                      <Still src={stillUrl(clipId, t, m, 320)} caption={`${m}번`} tone="off" size="sm" />
                    </button>
                  ))}
                  {doers.length > shown.length && <p className={f.more}>외 {doers.length - shown.length}명</p>}
                </div>
              </div>
              {span && (
                <button type="button" className={f.practise} onClick={() => onPractise(span)}>
                  ▶ 2카운트 전부터 천천히 반복
                </button>
              )}
            </li>
          );
        })}
      </ol>

      {habits.length > 0 && (
        <div className={f.notes}>
          <p className={f.notesTitle}>팀 전체에서 자주 보인 것</p>
          <ul>
            {habits.map((h) => (
              <li key={`${h.intended}|${h.instead}`}>
                &lsquo;{shapeKo(h.intended)}&rsquo; 자리에서 &lsquo;{shapeKo(h.instead)}&rsquo;(으)로 — {h.members.length}명, {h.bars.length}개 8카운트
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
