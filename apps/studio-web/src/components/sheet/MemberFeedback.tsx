'use client';

import { useMemo, useState } from 'react';
import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { armSlipTiming, memberDoneWell, memberHabits, scoreWords, type MemberArmHabit } from '@/lib/sheet/feedback';
import { shapeKo } from '@/lib/sheet/shapes';
import { clock, countIndex, practiceSpan, stillUrl, timingWords } from './feedback-ui';
import { Still } from './Still';
import f from './feedback.module.css';

const NUM = ['①', '②', '③'];

/**
 * Feedback for one member: one thing done well, then at most three habits to fix. Each habit is an instruction,
 * the member next to a teammate doing it right at the same moment (same size photos), and a slowed loop of that
 * moment; when the habit happened in several places, "다음 곳" walks through them.
 */
export function MemberFeedback({
  clipId,
  sheet,
  member,
  onPractise,
}: {
  clipId: string;
  sheet: KcSheetV1;
  member: string;
  onPractise: (span: [number, number]) => void;
}) {
  const habits = useMemo(() => memberHabits(sheet, member, 3), [sheet, member]);
  const good = useMemo(() => memberDoneWell(sheet, member), [sheet, member]);
  const sum = sheet.summary[member];
  const score = sum && sum.judged > 0 ? sum.matchOrNear : null;
  const otherNotes = Boolean(habits.legs?.length || habits.formation);

  if (isRoleExemptMember(sheet, member)) {
    return (
      <div className={f.panel}>
        <p className={f.kicker}>{member}번</p>
        <h2 className={f.headline}>다른 역할이라 채점하지 않아요</h2>
        <p className={f.sub}>단장처럼 다른 동작을 하는 사람은 팀 동작과 비교하지 않아요.</p>
      </div>
    );
  }

  return (
    <div className={f.panel}>
      <p className={f.kicker}>{member}번</p>
      <h2 className={f.headline}>{scoreWords(score)}</h2>
      {score !== null && (
        <p className={f.sub}>
          팔 동작 일치·근접 {Math.round(score * 100)}%{sum?.unsure ? ` · 확인이 어려운 팔 동작 ${sum.unsure}번은 빼고 셌어요` : ''}
        </p>
      )}

      {good && (
        <p className={f.good}>
          <b>잘한 점</b> {good.text}
        </p>
      )}

      {habits.arms.length === 0 ? (
        score !== null && (
          <p className={f.empty}>{otherNotes ? '반복해서 틀린 팔 동작은 없어요.' : '반복해서 틀린 동작이 없어요. 이대로 유지해요.'}</p>
        )
      ) : (
        <>
          <p className={f.listTitle}>고칠 점 {habits.arms.length}가지</p>
          <ol className={f.cards}>
            {habits.arms.map((h, k) => (
              <HabitCard key={`${h.side}|${h.from}|${h.to}`} k={k} h={h} clipId={clipId} sheet={sheet} member={member} onPractise={onPractise} />
            ))}
          </ol>
        </>
      )}

      {otherNotes && (
        <div className={f.notes}>
          <p className={f.notesTitle}>그 밖에</p>
          <ul>
            {habits.legs?.map((l) => <li key={`${l.from}|${l.to}`}>{l.text}</li>)}
            {habits.formation && <li>{habits.formation.text}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function HabitCard({
  k,
  h,
  clipId,
  sheet,
  member,
  onPractise,
}: {
  k: number;
  h: MemberArmHabit;
  clipId: string;
  sheet: KcSheetV1;
  member: string;
  onPractise: (span: [number, number]) => void;
}) {
  // the example is the best-photographed spot: make sure it is one of the spots and start there
  const spots = useMemo(() => {
    const ex = { t: h.example.t, bar: h.example.bar, count: h.example.count };
    const rest = h.spots.filter((s) => !(s.bar === ex.bar && Math.abs(s.count - ex.count) <= 1));
    return [ex, ...rest];
  }, [h]);
  const [at, setAt] = useState(0);
  const spot = spots[at] ?? spots[0];
  const i = countIndex(sheet, spot.bar, spot.count);
  const span = i >= 0 ? practiceSpan(sheet, i, i) : null;
  // timing is told for this spot only: another spot of the same habit may be a plain wrong shape
  const spotTiming = i >= 0 ? armSlipTiming(sheet, i, member, h.side) : null;
  // the comparison person must hold the right shape at this very count: keep the suggested one if they do,
  // otherwise the first graded teammate who does
  const ref = useMemo(() => {
    const cells = i >= 0 ? sheet.counts[i].cells : {};
    // same part as me (when the squad splits), the right shape on this arm, both arms matching, visible
    const part = i >= 0 ? sheet.parts?.[String(sheet.counts[i].bar)]?.parts.find((p) => p.includes(member)) : undefined;
    // 2: both arms match; 1: this arm matches and the other one is at least not wrong; 0: this arm matches
    const other = h.side === 'L' ? 'relR' : 'relL';
    const holds = (m: string, strict: number) => {
      const c = cells[m];
      if (m === member || isRoleExemptMember(sheet, m) || (part && !part.includes(m)) || !c?.box) return false;
      if (c[h.side] !== h.to || c[h.side === 'L' ? 'relL' : 'relR'] !== 'match') return false;
      return strict === 2 ? c[other] === 'match' : strict === 1 ? c[other] !== 'off' : true;
    };
    const pick = (strict: number) => (h.refMember && holds(h.refMember, strict) ? h.refMember : sheet.members.find((m) => holds(m, strict)));
    return pick(2) ?? pick(1) ?? pick(0) ?? null;
  }, [i, sheet, member, h]);

  return (
    <li className={f.card}>
      <p className={f.where}>
        <span className={f.num}>{NUM[k]}</span> {h.recurring
          ? `${h.bars.length}개 8카운트에서 ${h.times}번`
          : h.times > 1
            ? `한 8카운트에서 ${h.times}번 보였어요 · 영상으로 확인해 보세요`
            : '한 번 보였어요 · 영상으로 확인해 보세요'}
      </p>
      <p className={f.todo}>{h.instruction}</p>
      <p className={f.why}>
        {spotTiming ? timingWords(spotTiming, h.from) : <>지금은 &lsquo;{shapeKo(h.from)}&rsquo;(으)로 보여요</>} · {spot.bar}번째 8카운트 {spot.count}카운트 · 영상 {clock(spot.t)}
      </p>
      <div className={f.pair}>
        {ref ? (
          <Still src={stillUrl(clipId, spot.t, ref)} caption={`비교 기준 · ${ref}번`} tone="ref" />
        ) : (
          <p className={f.noRef}>이 장면에서는 비교하기 좋은 사진을 찾지 못했어요. 영상으로 확인해 보세요.</p>
        )}
        <Still src={stillUrl(clipId, spot.t, member)} caption={`나 · ${member}번`} tone="me" />
      </div>
      <div className={f.actions}>
        {span && (
          <button type="button" className={f.practise} onClick={() => onPractise(span)}>
            ▶ 이 장면 천천히 반복
          </button>
        )}
        {spots.length > 1 && (
          <button type="button" className={f.next} onClick={() => setAt((x) => (x + 1) % spots.length)}>
            다음 곳 ({at + 1}/{spots.length})
          </button>
        )}
      </div>
    </li>
  );
}
