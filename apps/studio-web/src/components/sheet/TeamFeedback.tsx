'use client';

import { useMemo } from 'react';
import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { armSlipTiming, scoreWords, teamHabits, teamMoments, type SlipTiming, type TeamMoment } from '@/lib/sheet/feedback';
import { shapeKo } from '@/lib/sheet/shapes';
import { clock, countIndex, practiceSpan, stillUrl, timingWords } from './feedback-ui';
import { Still } from './Still';
import f from './feedback.module.css';

const NUM = ['①', '②', '③'];

interface Moment {
  mo: TeamMoment;
  /** the members who made this moment's slip (not everyone who slipped somewhere in the 8-count), at the count they
   * did it (the main count first, so the photos show the same moment as the reference), each with its own timing */
  doers: { member: string; t: number; count: number; timing: SlipTiming | null }[];
  /** the counts at which the slip was made */
  whatCounts: number[];
  /** someone doing it right at the main count, never one of the doers */
  ref: string | null;
  /** how many others slipped on something else in this 8-count */
  others: number;
}

function describe(sheet: KcSheetV1, mo: TeamMoment): Moment {
  const { side, from, to } = mo.what;
  const doers: Moment['doers'] = [];
  const whatCounts = new Set<number>();
  for (const m of mo.members) {
    let best: { t: number; main: boolean; count: number; idx: number } | null = null;
    for (let idx = 0; idx < sheet.counts.length; idx++) {
      const c = sheet.counts[idx];
      if (c.bar !== mo.bar) continue;
      const cell = c.cells[m];
      if (!cell) continue;
      const hit = (side === 'L' ? cell.L : cell.R) === from && (side === 'L' ? cell.refL : cell.refR) === to && (side === 'L' ? cell.relL : cell.relR) === 'off';
      if (!hit) continue;
      whatCounts.add(c.count);
      if (!best || (!best.main && c.count === mo.mainCount)) best = { t: c.t, main: c.count === mo.mainCount, count: c.count, idx };
    }
    if (best) doers.push({ member: m, t: best.main ? mo.t : best.t, count: best.count, timing: armSlipTiming(sheet, best.idx, m, side) });
  }
  doers.sort((a, b) => Number(b.count === mo.mainCount) - Number(a.count === mo.mainCount));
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

/**
 * Who did what, timing per person: "2명은 앞 카운트 동작(‘X’)이 남아 있는 것 같아요" when all of them look late
 * (or early), else "3명이 ‘X’(으)로 보여요 · 그중 2명은 앞 카운트 동작이 남은 것 같아요".
 */
function whyLine(doers: Moment['doers'], from: string): string {
  const n = doers.length;
  const who = (topic: boolean) => (n === 1 ? `${doers[0].member}번${topic ? '은' : '이'}` : `${n}명${topic ? '은' : '이'}`);
  const late = doers.filter((d) => d.timing === 'late').length;
  const early = doers.filter((d) => d.timing === 'early').length;
  if (n && late === n) return `${who(true)} ${timingWords('late', from)}`;
  if (n && early === n) return `${who(true)} ${timingWords('early', from)}`;
  const base = `${who(false)} ${timingWords(null, from)}`;
  if (late) return `${base} · 그중 ${late}명은 앞 카운트 동작이 남은 것 같아요`;
  if (early) return `${base} · 그중 ${early}명은 다음 동작을 미리 한 것 같아요`;
  return base;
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
  const unsure = useMemo(
    () => Object.entries(sheet.summary).reduce((a, [m, x]) => a + (isRoleExemptMember(sheet, m) ? 0 : (x.unsure ?? 0)), 0),
    [sheet],
  );

  return (
    <div className={f.panel}>
      <p className={f.kicker}>팀 전체</p>
      <h2 className={f.headline}>
        {scoreWords(teamAvg)}
        {moments.length ? (all.length > moments.length ? ' · 먼저 이 3곳부터 맞춰요' : ` · ${moments.length}곳만 다시 맞춰요`) : ''}
      </h2>
      {pct !== null && (
        <p className={f.sub}>
          팔 동작 일치·근접 {pct}%{unsure > 0 ? ` · 확인이 어려운 팔 동작 ${unsure}번은 빼고 셌어요` : ''}
        </p>
      )}

      {moments.length === 0 && teamAvg !== null && <p className={f.empty}>뚜렷하게 다른 팔 동작은 발견되지 않았어요. 영상으로 마지막 확인만 해 보세요.</p>}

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
                {whyLine(doers, mo.what.from)}
                {others > 0 && <span className={f.whyMore}> · 다른 동작 어긋남 {others}명</span>}
              </p>
              <div className={f.photos}>
                {ref ? (
                  <Still src={stillUrl(clipId, mo.t, ref)} caption={`비교 기준 · ${ref}번`} tone="ref" />
                ) : (
                  <p className={f.noRef}>이 장면에서는 비교하기 좋은 사진을 찾지 못했어요</p>
                )}
                {shown.map(({ member: m, t, count }) => (
                  <Still
                    key={m}
                    src={stillUrl(clipId, t, m)}
                    caption={count === mo.mainCount ? `${m}번 ›` : `${m}번 · ${count}카운트 ›`}
                    tone="off"
                    onOpen={() => onWho(m)}
                    openLabel={`${m}번 피드백 보기`}
                  />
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
