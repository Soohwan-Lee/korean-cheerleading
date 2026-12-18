'use client';

import { useMemo } from 'react';
import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { scoreWords, teamHabits, teamMoments } from '@/lib/sheet/feedback';
import { shapeKo } from '@/lib/sheet/shapes';
import { clock, countIndex, practiceSpan, stillUrl } from './feedback-ui';
import { countLabel, describeMoment, whyLine } from './team-card';
import { Still } from './Still';
import f from './feedback.module.css';

const NUM = ['①', '②', '③'];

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
  const all = useMemo(() => teamMoments(sheet, Number.MAX_SAFE_INTEGER).map((mo) => describeMoment(sheet, mo)), [sheet]);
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
        {moments.map(({ mo, doers, groups, whatCounts, others }, k) => {
          const i0 = countIndex(sheet, mo.bar, whatCounts[0] ?? mo.mainCount);
          const i1 = countIndex(sheet, mo.bar, whatCounts[whatCounts.length - 1] ?? mo.mainCount);
          const span = i0 >= 0 && i1 >= 0 ? practiceSpan(sheet, i0, i1) : null;
          // the first count gets the reference + two photos; one more count (if any) gets its own reference + one
          const rows = groups.slice(0, 2).map((g, gi) => ({ g, shown: g.doers.slice(0, gi === 0 ? 2 : 1) }));
          const listed = new Set(rows.flatMap((r) => r.shown.map((d) => d.member)));
          const rest = doers.filter((d) => !listed.has(d.member));
          const multi = rows.length > 1;
          // label each photo row with its count whenever the card spans more than one count
          const labelled = multi || whatCounts.length > 1 || rows.some(({ g }) => g.count !== mo.mainCount);
          return (
            <li key={mo.bar} className={f.card}>
              <p className={f.where}>
                <span className={f.num}>{NUM[k]}</span> {mo.bar}번째 8카운트 · {countLabel(whatCounts)}
                {!labelled && ` · 영상 ${clock(mo.t)}`}
              </p>
              <p className={f.todo}>{mo.instruction}</p>
              <p className={f.why}>
                {whyLine(doers, mo.what.from)}
                {others > 0 && <span className={f.whyMore}> · 다른 동작 어긋남 {others}명</span>}
              </p>
              {rows.map(({ g, shown }) => (
                <div key={g.count}>
                  {labelled && (
                    <p className={f.rowLabel}>
                      {g.count}카운트 · 영상 {clock(g.t)}
                    </p>
                  )}
                  <div className={f.photos}>
                    {g.ref ? (
                      <Still src={stillUrl(clipId, g.t, g.ref)} caption={`비교 기준 · ${g.ref}번`} tone="ref" />
                    ) : (
                      <p className={f.noRef}>이 장면에서는 비교하기 좋은 사진을 찾지 못했어요</p>
                    )}
                    {shown.map(({ member: m }) => (
                      <Still
                        key={m}
                        src={stillUrl(clipId, g.t, m)}
                        caption={`${m}번 ›`}
                        tone="off"
                        onOpen={() => onWho(m)}
                        openLabel={labelled ? `${m}번 피드백 보기 (${g.count}카운트)` : `${m}번 피드백 보기`}
                      />
                    ))}
                  </div>
                </div>
              ))}
              {rest.length > 0 && (
                <p className={f.more}>
                  외 {rest.map((d) => (labelled ? `${d.member}번(${d.count}카운트)` : `${d.member}번`)).join(', ')}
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
