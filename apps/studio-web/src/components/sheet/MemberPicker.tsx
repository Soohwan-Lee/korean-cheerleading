'use client';

import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { gradeOf } from '@/lib/sheet/grade';
import { portraitUrl } from './feedback-ui';
import f from './feedback.module.css';

const GRADE_WORD: Record<ReturnType<typeof gradeOf>, string> = {
  good: '잘 맞음',
  fair: '조금 어긋남',
  weak: '자주 어긋남',
  bad: '많이 어긋남',
  none: '판단할 동작이 적음',
};

/**
 * Who is this feedback for? "팀 전체" or one member, picked by their photo (people know their face and costume,
 * not the number the analysis gave them). Members are listed as they stand on stage, left to right.
 */
export function MemberPicker({
  clipId,
  sheet,
  order,
  who,
  onWho,
}: {
  clipId: string;
  sheet: KcSheetV1;
  order: string[];
  who: string | null;
  onWho: (m: string | null) => void;
}) {
  return (
    <section className={f.picker} aria-label="누구의 피드백을 볼까요">
      <p className={f.pickerLabel}>
        누구의 피드백을 볼까요? <span>사진에서 나를 찾아 눌러요.</span>
        <span className={f.pickerLegend}>
          점 색은 팔 동작 일치 정도
          <i className={f.dot} data-grade="good" aria-hidden /> 잘 맞음
          <i className={f.dot} data-grade="fair" aria-hidden /> 조금
          <i className={f.dot} data-grade="weak" aria-hidden /> 자주
          <i className={f.dot} data-grade="bad" aria-hidden /> 많이 어긋남
        </span>
      </p>
      <div className={f.pickerRow} role="radiogroup" aria-label="피드백 볼 사람">
        <button type="button" role="radio" aria-checked={who === null} className={f.chip} data-team onClick={() => onWho(null)}>
          <span className={f.chipTeam} aria-hidden>
            {order.slice(0, 4).map((m) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={m} src={portraitUrl(clipId, m)} alt="" loading="lazy" />
            ))}
          </span>
          <span className={f.chipName}>팀 전체 {sheet.members.length}명</span>
        </button>
        {order.map((m) => {
          const exempt = isRoleExemptMember(sheet, m);
          const sum = sheet.summary[m];
          const score = sum && sum.judged > 0 ? sum.matchOrNear : null;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={who === m}
              className={f.chip}
              data-exempt={exempt || undefined}
              onClick={() => onWho(m)}
              aria-label={exempt ? `${m}번, 역할 예외` : `${m}번, ${GRADE_WORD[gradeOf(score)]}`}
              title={exempt ? '다른 역할이라 채점하지 않아요' : undefined}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={portraitUrl(clipId, m)} alt="" loading="lazy" className={f.chipPhoto} onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
              <span className={f.chipName}>
                {m}번
                {!exempt && <i className={f.dot} data-grade={gradeOf(score)} aria-hidden />}
              </span>
              {exempt && <span className={f.chipNote}>역할 예외</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
