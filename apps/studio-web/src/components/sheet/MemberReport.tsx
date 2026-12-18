'use client';

import type { KcSheetV1 } from '@kc/shared-domain';
import { habitMajorityTiming, singleCountArmTiming, type SlipTiming } from '@/lib/sheet/feedback';
import { GRADE_STEPS, instruction, memberReport } from '@/lib/sheet/grade';
import { memberSlips, type FloorView } from '@/lib/sheet/formation';
import type { CropsManifest } from '@/lib/sheet/overlay';
import { exemplarAt, spriteStyle } from '@/lib/sheet/photos';
import { legSlipText, rowsOfBar, shapeKo, type Bar } from '@/lib/sheet/shapes';
import { memberWaveBars } from '@/lib/sheet/wave';
import { ClockIcon } from './ClockIcon';
import s from './sheet.module.css';

const sideKo = (x: 'L' | 'R') => (x === 'L' ? '왼팔' : '오른팔');

/**
 * "N번 리포트": shown when a member is picked. The member's overall match, the slips they keep repeating (with the
 * 8-counts where each happened) and the three 8-counts to practise first, each one press away from a looped replay.
 */
export function MemberReport({
  clipId,
  crops,
  sheet,
  member,
  onSeek,
  onPractise,
  view,
}: {
  clipId: string;
  crops: CropsManifest | null;
  sheet: KcSheetV1;
  member: string;
  onSeek: (countIndex: number) => void;
  onPractise: (b: Bar) => void;
  view: FloorView;
}) {
  const r = memberReport(sheet, member);
  if (r.roleExempt) {
    return (
      <section className={s.report} aria-label={`${member}번 리포트`}>
        <div className={s.reportHead}>
          <h2 className={s.h2}>
            <span className={s.num}>{member}</span>번 리포트
          </h2>
          <p className={s.reportScore}>
            <span className={s.reportPct} data-grade="none">
              채점 안 함
            </span>
            역할 예외 · 채점 안 함
          </p>
        </div>
        <p className={s.allClear}>
          {member}번은 역할 예외 멤버로 팔·다리·대형 채점과 팀 평균에서 제외했어요.
        </p>
      </section>
    );
  }
  const label = GRADE_STEPS.find((g) => g.grade === r.grade)?.label ?? '';
  const habits = r.habits.filter((h) => h.times >= 2).slice(0, 3);
  const legHabits = r.legHabits.filter((h) => h.times >= 2).slice(0, 3);
  const slips = memberSlips(sheet, member, view);
  const waveBars = memberWaveBars(sheet, member);
  const firstCount = (bar: number) => Math.max(0, sheet.counts.findIndex((c) => c.bar === bar));
  return (
    <section className={s.report} aria-label={`${member}번 리포트`}>
      <div className={s.reportHead}>
        <h2 className={s.h2}>
          <span className={s.num}>{member}</span>번 리포트
        </h2>
        <p className={s.reportScore}>
          <span className={s.reportPct} data-grade={r.grade}>
            {r.scoreLabel}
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
              {habits.map((h) => {
                const singleFirst = h.to ? h.to[0] === h.at[0] : true;
                const photoTiming = singleFirst ? singleCountArmTiming(sheet, h.at[0], member, h.side) : null;
                const summaryTiming = habitMajorityTiming(sheet, member, h.side, h.at, h.to);
                return (
                  <li key={`${h.side}${h.ref}${h.mine}`} className={s.habit}>
                    <HabitPhotos clipId={clipId} crops={crops} sheet={sheet} member={member} at={h.at[0]} timing={photoTiming} />
                    <div>
                      <p className={s.fixDo}>
                        {sideKo(h.side)}을 <b>{instruction(h.ref)}</b>
                      </p>
                      <p className={s.fixNow}>
                        {shapeKo(h.mine)} 동작으로 {h.times}회 했어요
                        {summaryTiming ? ' · 한 카운트 늦거나 빠른 것 같아요' : ''}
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
                );
              })}
            </ol>
          )}
          {legHabits.length > 0 && (
            <div className={s.reportForm}>
              <p className={s.label}>다리</p>
              <ol className={s.habits}>
                {legHabits.map((h) => (
                  <li key={`${h.ref}|${h.mine}`} className={s.habit}>
                    <HabitPhotos clipId={clipId} crops={crops} sheet={sheet} member={member} at={h.at[0]} />
                    <div>
                      <p className={s.fixDo}>{legSlipText(h.ref, h.mine)}</p>
                      <p className={s.more}>
                        {h.times}회 반복 ({h.counts}카운트)
                      </p>
                      <p className={s.habitBars}>
                        {h.bars.map((b) => {
                          const target = h.at.find((idx) => sheet.counts[idx]?.bar === b) ?? h.at[0];
                          return (
                            <button key={b} type="button" className={s.chip} onClick={() => onSeek(target)}>
                              {b}번째
                            </button>
                          );
                        })}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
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
          {waveBars.length > 0 && (
            <div className={s.reportForm}>
              <p className={s.label}>파도타기</p>
              <p className={s.waveFix} data-tone="orange">
                {waveBars.length === 1 ? `${waveBars[0].bar}번째 8카운트: ${waveBars[0].text}` : `파도타기 박자가 어긋난 8카운트가 ${waveBars.length}개 있어요.`}
              </p>
              <p className={s.habitBars}>
                {waveBars.map((w) => (
                  <button key={w.bar} type="button" className={s.chip} title={w.barText} onClick={() => onSeek(firstCount(w.bar))}>
                    {w.bar}번째 · {w.short}
                  </button>
                ))}
              </p>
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

/** The first time a habit happened: someone in the part doing it right, and the member, at that count. */
function HabitPhotos({
  clipId,
  crops,
  sheet,
  member,
  at,
  timing = null,
}: {
  clipId: string;
  crops: CropsManifest | null;
  sheet: KcSheetV1;
  member: string;
  at: number;
  timing?: SlipTiming | null;
}) {
  const c = sheet.counts[at];
  if (!c) return null;
  const part = rowsOfBar(sheet, c.bar).find((g) => g.members.includes(member))?.members ?? sheet.members;
  const model = exemplarAt(sheet, at, part.filter((m) => m !== member), null);
  const modelPhoto = model ? spriteStyle(crops, clipId, c.bar, model, c.count) : null;
  const minePhoto = spriteStyle(crops, clipId, c.bar, member, c.count);
  return (
    <div className={s.pair} aria-hidden>
      <figure>
        <span className={s.photo} style={modelPhoto ?? undefined} data-empty={!modelPhoto} />
        <figcaption>{model ? `${model}번` : '대표 동작'}</figcaption>
      </figure>
      <figure data-mark="off" data-timing={timing ?? undefined}>
        <span className={s.photo} style={minePhoto ?? undefined} data-empty={!minePhoto}>
          {timing && (
            <span className={s.timingBadge} aria-hidden="true">
              <ClockIcon size={10} />
            </span>
          )}
        </span>
        <figcaption>{member}번</figcaption>
      </figure>
    </div>
  );
}
