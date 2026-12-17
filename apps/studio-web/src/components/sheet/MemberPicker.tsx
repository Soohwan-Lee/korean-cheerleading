'use client';

import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { gradeOf } from '@/lib/sheet/grade';
import { portraitUrl } from './feedback-ui';
import f from './feedback.module.css';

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
      </p>
      <div className={f.pickerRow} role="radiogroup">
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
              onClick={() => onWho(who === m ? null : m)}
              title={exempt ? '다른 역할이라 채점하지 않아요' : undefined}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={portraitUrl(clipId, m)} alt="" loading="lazy" className={f.chipPhoto} />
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
