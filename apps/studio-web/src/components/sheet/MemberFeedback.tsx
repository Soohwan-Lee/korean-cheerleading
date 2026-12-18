'use client';

import { useCallback, useMemo, useState } from 'react';
import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { singleCountArmTiming, memberDoneWell, memberHabits, scoreWords, type MemberArmHabit } from '@/lib/sheet/feedback';
import { isJudgeableShape } from '@/lib/sheet/ghost-arm';
import { shapeKo } from '@/lib/sheet/shapes';
import { memberWaveBars } from '@/lib/sheet/wave';
import {
  GREEN_LEGEND_TEXT,
  UNSURE_LEGEND_TEXT,
  WHITE_ARROW_LEGEND_TEXT,
  clock,
  countIndex,
  overlayLegendFlags,
  overlayLook,
  practiceSpan,
  stillUrl,
  timingWords,
} from './feedback-ui';
import { ClockIcon } from './ClockIcon';
import { OverlayStill, type OverlayStatus } from './OverlayStill';
import { Still, StillPlaceholder } from './Still';
import { memberRefCandidates } from './team-card';
import f from './feedback.module.css';

const NUM = ['①', '②', '③'];
const EMPTY_STATUS: OverlayStatus = { kind: 'none', arrow: false, reason: 'no-ref', refMember: null, refRejected: false };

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
  const waveNotes = useMemo(() => memberWaveBars(sheet, member), [sheet, member]);
  const sum = sheet.summary[member];
  const score = sum && sum.judged > 0 ? sum.matchOrNear : null;
  const otherNotes = Boolean(habits.legs?.length || habits.formation || waveNotes.length);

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
              <HabitCard key={`${member}|${h.side}|${h.from}|${h.to}`} k={k} h={h} clipId={clipId} sheet={sheet} member={member} onPractise={onPractise} />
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
            {waveNotes.map((w) => (
              <li key={w.bar} className={f.waveMemberItem}>
                {w.bar}번째 8카운트: {w.text}
              </li>
            ))}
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
  const [statusBySpot, setStatusBySpot] = useState<Record<string, OverlayStatus>>({});
  const spot = spots[at] ?? spots[0];
  const spotKey = `${clipId}|${member}|${spot.bar}|${spot.count}|${h.side}`;
  const settledStatus = statusBySpot[spotKey];
  const overlayStatus = settledStatus ?? EMPTY_STATUS;
  const handleStatus = useCallback((key: string, next: OverlayStatus) => {
    setStatusBySpot((prev) => {
      const cur = prev[key];
      // Do not overwrite a previously known spot status with an empty status while revisiting/loading.
      const curKnown = Boolean(cur && (cur.kind !== 'none' || cur.refMember !== null || cur.refRejected));
      const nextEmpty = next.kind === 'none' && next.refMember === null && !next.refRejected;
      if (curKnown && nextEmpty) {
        return prev;
      }
      if (
        cur &&
        cur.kind === next.kind &&
        cur.arrow === next.arrow &&
        cur.reason === next.reason &&
        cur.refMember === next.refMember &&
        cur.refRejected === next.refRejected
      ) {
        return prev;
      }
      return { ...prev, [key]: next };
    });
  }, []);
  const i = countIndex(sheet, spot.bar, spot.count);
  const span = i >= 0 ? practiceSpan(sheet, i, i) : null;
  // timing is told for this spot only (single-count runs only): another spot of the same habit may be a plain wrong shape
  const spotTiming = i >= 0 ? singleCountArmTiming(sheet, i, member, h.side) : null;
  const cell = i >= 0 ? sheet.counts[i].cells[member] : undefined;
  const target = (h.side === 'L' ? cell?.refL : cell?.refR) ?? h.to;
  const ownShape = (h.side === 'L' ? cell?.L : cell?.R) ?? h.from;
  // ordered comparison teammates (same part, holding the target shape at this count, max 4)
  const refCandidates = useMemo(
    () => memberRefCandidates(sheet, i, member, h.side, target, h.refMember, 4),
    [i, sheet, member, h.side, h.refMember, target],
  );
  const judgeable = isJudgeableShape(target);
  const awaitingVerdict = spotTiming === null && refCandidates.length > 0 && judgeable && !settledStatus;
  const shownRef =
    spotTiming !== null
      ? (refCandidates[0] ?? null)
      : awaitingVerdict
        ? null
        : (settledStatus?.refMember ?? (settledStatus?.refRejected ? null : (refCandidates[0] ?? null)));
  const isTiming = spotTiming !== null;
  const unsure = Boolean(settledStatus) && overlayLook(settledStatus.reason, isTiming).tone === 'unsure';
  const legend = overlayLegendFlags([
    { timing: isTiming, kind: overlayStatus.kind, arrow: overlayStatus.arrow, unsure },
  ]);
  const expectsOverlayFooter = true;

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
        <OverlayStill
          clipId={clipId}
          t={spot.t}
          member={member}
          refCandidates={refCandidates}
          target={target}
          ownShape={ownShape}
          side={h.side}
          crop="upper"
          timing={isTiming}
          size="lg"
          caption={`나 · ${member}번`}
          onStatus={(st) => handleStatus(spotKey, st)}
        />
        <div className={f.pairRef}>
          {awaitingVerdict ? (
            <StillPlaceholder tone="ref" size="sm" />
          ) : shownRef ? (
            <Still src={stillUrl(clipId, spot.t, shownRef, 480, 'upper', h.side)} caption={`비교 기준 · ${shownRef}번`} tone="ref" size="sm" />
          ) : (
            <p className={f.noRef}>이 장면에서는 비교하기 좋은 사진을 찾지 못했어요. 영상으로 확인해 보세요.</p>
          )}
        </div>
      </div>
      {expectsOverlayFooter && (
        <div className={f.overlayFooter}>
          {spotTiming !== null ? (
            <p className={f.overlayLegend}>
              <span className={f.legendItem}>
                <ClockIcon size={12} className={f.legendClock} />
                주황: 한 카운트 늦거나 빠른 것 같아요 (틀림으로 셉니다). 앞뒤 카운트를 영상으로 확인해 보세요
              </span>
            </p>
          ) : (
            <>
              {overlayStatus.refRejected && !legend.showGreen && (
                <p className={f.overlayNote}>기준 사진의 팔 모양이 확실하지 않아 초록 선을 그리지 않았어요.</p>
              )}
              {(legend.showGreen || legend.showRed || legend.showUnsure) && (
                <p className={f.overlayLegend}>
                  {legend.showGreen && (
                    <span className={f.legendItem}>
                      <i className={f.swatch} data-kind="right" aria-hidden="true" />
                      {GREEN_LEGEND_TEXT}
                    </span>
                  )}
                  {legend.showGreen && legend.showRed && <span className={f.legendSep} aria-hidden="true">·</span>}
                  {legend.showRed && (
                    <span className={f.legendItem}>
                      <i className={f.swatch} data-kind="me" aria-hidden="true" />
                      빨간 선: 지금 내 팔
                    </span>
                  )}
                  {legend.showArrow && (
                    <>
                      <span className={f.legendSep} aria-hidden="true">·</span>
                      <span className={f.legendItem}>{WHITE_ARROW_LEGEND_TEXT}</span>
                    </>
                  )}
                  {legend.showUnsure && (
                    <>
                      {(legend.showGreen || legend.showRed) && <span className={f.legendSep} aria-hidden="true">·</span>}
                      <span className={f.legendItem}>
                        <i className={f.swatch} data-kind="unsure" aria-hidden="true" />
                        {UNSURE_LEGEND_TEXT}
                      </span>
                    </>
                  )}
                </p>
              )}
            </>
          )}
        </div>
      )}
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
