'use client';

import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { gradeOf } from '@/lib/sheet/grade';
import s from './sheet.module.css';

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * The squad on the floor as they stood in the video (snapped to the symmetric formation they are close to).
 * Each disc is a member: pressing it follows that member everywhere on the page. The chip under the disc is the
 * member's overall match with their part, coloured on the four-step grade scale.
 */
export function StageMap({
  sheet,
  order,
  spots,
  who,
  onWho,
  teamAvg,
}: {
  sheet: KcSheetV1;
  order: string[];
  spots: Record<string, [number, number]>;
  who: string | null;
  onWho: (m: string | null) => void;
  teamAvg: number | null;
}) {
  const whoExempt = who ? isRoleExemptMember(sheet, who) : false;
  return (
    <section className={s.stageWrap} aria-label="멤버 고르기">
      <div className={s.stageBar}>
        <span className={s.stageAsk}>
          {who
            ? whoExempt
              ? `${who}번 · 역할 예외 · 채점 안 함`
              : `${who}번 기준으로 보고 있어요`
            : '내 번호를 눌러 보세요. 그 사람 기준으로 화면이 바뀌어요.'}
        </span>
        {who ? (
          <button type="button" className={s.textLink} onClick={() => onWho(null)}>
            팀 전체로 돌아가기
          </button>
        ) : (
          <span>
            팀 평균 <b>{teamAvg === null ? '—' : pct(teamAvg)}</b>
          </span>
        )}
      </div>
      <div className={s.stage}>
        {order.map((m) => {
          const [x, y] = spots[m] ?? [0.5, 0.5];
          const exempt = isRoleExemptMember(sheet, m);
          const sm = exempt ? undefined : sheet.summary[m];
          return (
            <button
              key={m}
              type="button"
              className={s.spot}
              data-exempt={exempt || undefined}
              style={{ left: `${6 + x * 88}%`, top: `${26 + y * 40}%` }}
              aria-pressed={who === m}
              onClick={() => onWho(who === m ? null : m)}
              aria-label={
                exempt
                  ? `${m}번, 역할 예외 · 채점 안 함`
                  : `${m}번${sm ? `, 자기 파트와 ${pct(sm.matchOrNear)} 맞음` : ''}${m === sheet.refMember ? ', 대표 동작 기준' : ''}`
              }
            >
              <span className={s.disc}>{m}</span>
              <span className={s.spotPct} data-grade={exempt ? 'none' : gradeOf(sm ? sm.matchOrNear : null)}>
                {exempt ? '역할 예외 · 채점 안 함' : sm ? pct(sm.matchOrNear) : '-'}
              </span>
              {!exempt && m === sheet.refMember && <span className={s.spotRef}>기준</span>}
            </button>
          );
        })}
        <span className={s.stageFront}>무대 앞 (관객 쪽)</span>
      </div>
    </section>
  );
}
