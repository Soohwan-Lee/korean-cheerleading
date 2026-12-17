'use client';

import { useMemo } from 'react';
import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { scoreWords, teamHabits, teamMoments, type TeamMoment } from '@/lib/sheet/feedback';
import { shapeKo } from '@/lib/sheet/shapes';
import { clock, countIndex, practiceSpan, stillUrl, timingWords } from './feedback-ui';
import { Still } from './Still';
import f from './feedback.module.css';

const NUM = ['①', '②', '③'];

interface Moment {
  mo: TeamMoment;
  /** the members who made this moment's slip (not everyone who slipped somewhere in the 8-count), at the count they did */
  doers: { member: string; t: number }[];
  /** the counts at which the slip was made */
  whatCounts: number[];
  /** someone doing it right at the main count, never one of the doers */
  ref: string | null;
  /** how many others slipped on something else in this 8-count */
  others: number;
}

function describe(sheet: KcSheetV1, mo: TeamMoment): Moment {
  const { side, from, to } = mo.what;
  const doers: { member: string; t: number }[] = [];
  const whatCounts = new Set<number>();
  for (const m of mo.members) {
    let best: { t: number; main: boolean } | null = null;
    for (const c of sheet.counts) {
      if (c.bar !== mo.bar) continue;
      const cell = c.cells[m];
      if (!cell) continue;
      const hit = (side === 'L' ? cell.L : cell.R) === from && (side === 'L' ? cell.refL : cell.refR) === to && (side === 'L' ? cell.relL : cell.relR) === 'off';
      if (!hit) continue;
      whatCounts.add(c.count);
      if (!best || (!best.main && c.count === mo.mainCount)) best = { t: c.t, main: c.count === mo.mainCount };
    }
    if (best) doers.push({ member: m, t: best.main ? mo.t : best.t });
  }
  const isDoer = (m: string) => doers.some((d) => d.member === m);
  const main = sheet.counts.find((c) => c.bar === mo.bar && c.count === mo.mainCount);
  const other = side === 'L' ? 'relR' : 'relL';
  // 2: both arms match; 1: this arm matches and the other one is at least not wrong; 0: this arm matches
  const right = (m: string, strict: number) => {
    const c = main?.cells[m];
    if (!c?.box || isRoleExemptMember(sheet, m) || isDoer(m) || c[side] !== to || c[side === 'L' ? 'relL' : 'relR'] !== 'match') return false;
    return strict === 2 ? c[other] === 'match' : strict === 1 ? c[other] !== 'off' : true;
  };
  const pick = (strict: number) => (mo.refMember && right(mo.refMember, strict) ? mo.refMember : sheet.members.find((m) => right(m, strict)));
  const ref = pick(2) ?? pick(1) ?? pick(0) ?? null;
  return { mo, doers, whatCounts: [...whatCounts].sort((a, b) => a - b), ref, others: mo.members.length - doers.length };
}

/** "3카운트", "2~4카운트", or "2·6카운트" when the counts are not next to each other. */
function countLabel(c: number[]): string {
  if (!c.length) return '';
  if (c.length === 1) return `${c[0]}카운트`;
  const contiguous = c.every((x, k) => k === 0 || x === c[k - 1] + 1);
  return contiguous ? `${c[0]}~${c[c.length - 1]}카운트` : `${c.join('·')}카운트`;
}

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
  // every 8-count with a clear arm slip; a team item is one many people got wrong, so rank by how many made the
  // same slip (then by the original ranking), keep three, show them in song order
  const all = useMemo(() => teamMoments(sheet, Number.MAX_SAFE_INTEGER).map((mo) => describe(sheet, mo)), [sheet]);
  const moments = useMemo(
    () =>
      all
        .map((m, k) => ({ m, k }))
        .sort((a, b) => b.m.doers.length - a.m.doers.length || a.k - b.k)
        .slice(0, 3)
        .map((x) => x.m)
        .sort((a, b) => a.mo.bar - b.mo.bar),
    [all],
  );
  const habits = useMemo(() => teamHabits(sheet, 2), [sheet]);
  const pct = teamAvg === null ? null : Math.round(teamAvg * 100);

  return (
    <div className={f.panel}>
      <p className={f.kicker}>팀 전체</p>
      <h2 className={f.headline}>
        {scoreWords(teamAvg)}
        {moments.length ? (all.length > moments.length ? ' · 먼저 이 3곳부터 맞춰요' : ` · ${moments.length}곳만 다시 맞춰요`) : ''}
      </h2>
      {pct !== null && <p className={f.sub}>팔 동작 일치율 {pct}% · 애매한 동작은 빼고 셌어요</p>}

      {moments.length === 0 && teamAvg !== null && <p className={f.empty}>다시 맞출 곳이 없어요. 영상으로 마지막 확인만 해 보세요.</p>}

      <ol className={f.cards}>
        {moments.map(({ mo, doers, whatCounts, ref, others }, k) => {
          const i0 = countIndex(sheet, mo.bar, whatCounts[0] ?? mo.mainCount);
          const i1 = countIndex(sheet, mo.bar, whatCounts[whatCounts.length - 1] ?? mo.mainCount);
          const span = i0 >= 0 && i1 >= 0 ? practiceSpan(sheet, i0, i1) : null;
          const shown = doers.slice(0, 2);
          return (
            <li key={mo.bar} className={f.card}>
              <p className={f.where}>
                <span className={f.num}>{NUM[k]}</span> {mo.bar}번째 8카운트 · {countLabel(whatCounts)} · 영상 {clock(mo.t)}
              </p>
              <p className={f.todo}>{mo.instruction}</p>
              <p className={f.why}>
                {doers.length === 1 ? `${doers[0].member}번이` : `${doers.length}명이`} {timingWords(mo.timing, mo.what.from)}
                {others > 0 && <span className={f.whyMore}> · 다른 동작 어긋남 {others}명</span>}
              </p>
              <div className={f.photos}>
                {ref ? (
                  <Still src={stillUrl(clipId, mo.t, ref)} caption={`비교 기준 · ${ref}번`} tone="ref" />
                ) : (
                  <p className={f.noRef}>제대로 한 사람이 화면에 없어요</p>
                )}
                {shown.map(({ member: m, t }) => (
                  <Still key={m} src={stillUrl(clipId, t, m)} caption={`${m}번 ›`} tone="off" onOpen={() => onWho(m)} openLabel={`${m}번 피드백 보기`} />
                ))}
              </div>
              {doers.length > shown.length && (
                <p className={f.more}>
                  외 {doers
                    .slice(shown.length)
                    .map((d) => `${d.member}번`)
                    .join(', ')}
                </p>
              )}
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
