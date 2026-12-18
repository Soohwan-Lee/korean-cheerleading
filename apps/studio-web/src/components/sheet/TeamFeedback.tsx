'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { scoreWords, teamHabits, teamMoments } from '@/lib/sheet/feedback';
import { isJudgeableShape } from '@/lib/sheet/ghost-arm';
import { shapeKo } from '@/lib/sheet/shapes';
import { waveSummary } from '@/lib/sheet/wave';
import {
  GREEN_LEGEND_TEXT_TEAM,
  UNSURE_LEGEND_TEXT,
  WHITE_ARROW_LEGEND_TEXT,
  clock,
  countIndex,
  overlayLegendFlags,
  overlayLook,
  practiceSpan,
  stillUrl,
} from './feedback-ui';
import { ClockIcon } from './ClockIcon';
import { OverlayStill, resolveReference, type OverlayStatus, type ResolvedReference } from './OverlayStill';
import { countLabel, describeMoment, whyLine, type Moment } from './team-card';
import { Still, StillPlaceholder } from './Still';
import f from './feedback.module.css';

const NUM = ['①', '②', '③'];
const EMPTY_CANDIDATES: readonly string[] = [];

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
  const waves = sheet.waves ?? [];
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
        {moments.map((moment, k) => (
          <MomentCard
            key={`${clipId}|${moment.mo.bar}`}
            k={k}
            moment={moment}
            clipId={clipId}
            sheet={sheet}
            onPractise={onPractise}
            onWho={onWho}
          />
        ))}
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

      {waves.length > 0 && (
        <div className={f.notes}>
          <p className={f.notesTitle}>파도타기 구간</p>
          <ul>
            {waves.map((w) => {
              const summary = waveSummary(sheet, w.bar, null);
              if (!summary) return null;
              return (
                <li key={w.bar}>
                  <b>{w.bar}번째 8카운트</b> · {summary.barText}
                  {summary.timingLine && <span className={f.waveMemberInline}> ({summary.timingLine})</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function MomentCard({
  k,
  moment,
  clipId,
  sheet,
  onPractise,
  onWho,
}: {
  k: number;
  moment: Moment;
  clipId: string;
  sheet: KcSheetV1;
  onPractise: (span: [number, number]) => void;
  onWho: (m: string) => void;
}) {
  const { mo, doers, groups, whatCounts, others } = moment;
  const i0 = countIndex(sheet, mo.bar, whatCounts[0] ?? mo.mainCount);
  const i1 = countIndex(sheet, mo.bar, whatCounts[whatCounts.length - 1] ?? mo.mainCount);
  const span = i0 >= 0 && i1 >= 0 ? practiceSpan(sheet, i0, i1) : null;
  // the first count gets the reference + two photos; one more count (if any) gets its own reference + one
  const rows = useMemo(
    () => groups.slice(0, 2).map((g, gi) => ({ g, shown: g.doers.slice(0, gi === 0 ? 2 : 1) })),
    [groups],
  );
  const listed = new Set(rows.flatMap((r) => r.shown.map((d) => d.member)));
  const rest = doers.filter((d) => !listed.has(d.member));
  const multi = rows.length > 1;
  // label each photo row with its count whenever the card spans more than one count
  const labelled = multi || whatCounts.length > 1 || rows.some(({ g }) => g.count !== mo.mainCount);
  const judgeable = isJudgeableShape(mo.what.to);

  // Pick ONE reference candidate per row from candidate metas alone (independent of members), so
  // every green arm in a row comes from the exact teammate shown in that row's shared reference photo.
  const rowSpecs = useMemo(
    () =>
      judgeable
        ? rows
            .filter(({ g }) => g.refCandidates.length > 0)
            .map(({ g }) => ({
              key: `${clipId}|${g.count}|${g.t}|${mo.what.side}|${mo.what.to}|${g.refCandidates.join(',')}`,
              t: g.t,
              candidates: g.refCandidates,
            }))
        : [],
    [clipId, judgeable, mo.what.side, mo.what.to, rows],
  );
  const [rowRefs, setRowRefs] = useState<Record<string, ResolvedReference>>({});

  useEffect(() => {
    if (rowSpecs.length === 0) return;
    let cancelled = false;
    for (const spec of rowSpecs) {
      resolveReference({
        clipId,
        t: spec.t,
        candidates: spec.candidates,
        target: mo.what.to,
        side: mo.what.side,
        h: 480,
        crop: 'upper',
      }).then((res) => {
        if (cancelled) return;
        setRowRefs((prev) => {
          const cur = prev[spec.key];
          if (
            cur &&
            cur.member === res.member &&
            cur.verdict === res.verdict &&
            cur.diffDeg === res.diffDeg &&
            cur.rejected === res.rejected
          ) {
            return prev;
          }
          return { ...prev, [spec.key]: res };
        });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [clipId, mo.what.side, mo.what.to, rowSpecs]);

  const [statuses, setStatuses] = useState<Record<string, OverlayStatus>>({});
  const handleStatus = useCallback((photoKey: string, next: OverlayStatus) => {
    setStatuses((prev) => {
      const cur = prev[photoKey];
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
      return { ...prev, [photoKey]: next };
    });
  }, []);

  const legend = overlayLegendFlags(
    rows.flatMap(({ g, shown }) =>
      shown.map((d) => {
        const st = statuses[`${g.count}|${d.member}`];
        const isTiming = d.timing !== null;
        const unsure = Boolean(st) && overlayLook(st.reason, isTiming).tone === 'unsure';
        return { timing: isTiming, kind: st?.kind ?? 'none', arrow: Boolean(st?.arrow), unsure };
      }),
    ),
  );
  const hasTiming = legend.showTiming;
  const hasRejectedRow = rows.some(({ g, shown }) => {
    const hasNonTiming = shown.some((d) => d.timing === null);
    if (!judgeable || !hasNonTiming || g.refCandidates.length === 0) return false;
    const rowKey = `${clipId}|${g.count}|${g.t}|${mo.what.side}|${mo.what.to}|${g.refCandidates.join(',')}`;
    const rowRef = rowRefs[rowKey];
    if (!rowRef?.rejected) return false;
    const rowHasShape = shown.some((d) => statuses[`${g.count}|${d.member}`]?.kind === 'shape');
    return !rowHasShape;
  });
  const hasNonTimingCard = rows.some(({ shown }) => shown.some((d) => d.timing === null));
  const expectsOverlayFooter = hasTiming || hasNonTimingCard;
  const showLegend = legend.showGreen || legend.showRed || legend.showTiming || legend.showUnsure;

  return (
    <li className={f.card}>
      <p className={f.where}>
        <span className={f.num}>{NUM[k]}</span> {mo.bar}번째 8카운트 · {countLabel(whatCounts)}
        {!labelled && ` · 영상 ${clock(mo.t)}`}
      </p>
      <p className={f.todo}>{mo.instruction}</p>
      <p className={f.why}>
        {whyLine(doers, mo.what.from)}
        {others > 0 && <span className={f.whyMore}> · 다른 동작 어긋남 {others}명</span>}
      </p>
      {rows.map(({ g, shown }) => {
        const needsCheck = judgeable && g.refCandidates.length > 0;
        const rowKey = `${clipId}|${g.count}|${g.t}|${mo.what.side}|${mo.what.to}|${g.refCandidates.join(',')}`;
        const rowRef = needsCheck ? (rowRefs[rowKey] ?? null) : null;
        const refPending = needsCheck && rowRef === null;
        const awaitingVerdict = refPending;
        const shownRef = !needsCheck
          ? (g.refCandidates[0] ?? g.ref)
          : rowRef === null
            ? null
            : (rowRef.member ?? (rowRef.rejected ? null : (g.refCandidates[0] ?? null)));
        const rowCandidates = !judgeable
          ? g.refCandidates.slice(0, 1)
          : !refPending && rowRef?.member
            ? [rowRef.member]
            : EMPTY_CANDIDATES;
        const rowRejected = needsCheck && !refPending && Boolean(rowRef?.rejected);

        return (
          <div key={g.count}>
            {labelled && (
              <p className={f.rowLabel}>
                {g.count}카운트 · 영상 {clock(g.t)}
              </p>
            )}
            <div className={f.photos}>
              {awaitingVerdict ? (
                <StillPlaceholder tone="ref" />
              ) : shownRef ? (
                <Still src={stillUrl(clipId, g.t, shownRef, 480, 'upper', mo.what.side)} caption={`비교 기준 · ${shownRef}번`} tone="ref" />
              ) : (
                <p className={f.noRef}>이 장면에서는 비교하기 좋은 사진을 찾지 못했어요</p>
              )}
              {shown.map(({ member: m, timing }) => {
                const photoKey = `${g.count}|${m}`;
                const isTiming = timing !== null;
                const openLabel =
                  `${m}번 피드백 보기` +
                  (labelled ? ` (${g.count}카운트)` : '') +
                  (isTiming ? ' · 한 카운트 늦거나 빠른 것 같아요' : '');
                return (
                  <OverlayStill
                    key={m}
                    clipId={clipId}
                    t={g.t}
                    member={m}
                    refCandidates={isTiming ? EMPTY_CANDIDATES : rowCandidates}
                    refPending={!isTiming && refPending}
                    refRejected={!isTiming && rowRejected}
                    target={mo.what.to}
                    ownShape={mo.what.from}
                    side={mo.what.side}
                    crop="upper"
                    timing={isTiming}
                    caption={`${m}번 ›`}
                    onOpen={() => onWho(m)}
                    openLabel={openLabel}
                    onStatus={(st) => handleStatus(photoKey, st)}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
      {expectsOverlayFooter && (
        <div className={f.overlayFooter} data-multi={hasTiming && hasNonTimingCard ? '' : undefined}>
          {hasRejectedRow && (
            <p className={f.overlayNote}>기준 사진의 팔 모양이 확실하지 않아 초록 선을 그리지 않았어요.</p>
          )}
          {showLegend && (
            <p className={f.overlayLegend}>
              {legend.showGreen && (
                <span className={f.legendItem}>
                  <i className={f.swatch} data-kind="right" aria-hidden="true" />
                  {GREEN_LEGEND_TEXT_TEAM}
                </span>
              )}
              {legend.showGreen && legend.showRed && <span className={f.legendSep} aria-hidden="true">·</span>}
              {legend.showRed && (
                <span className={f.legendItem}>
                  <i className={f.swatch} data-kind="me" aria-hidden="true" />
                  빨간 선: 지금 팔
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
              {legend.showTiming && (
                <>
                  {(legend.showGreen || legend.showRed || legend.showUnsure) && <span className={f.legendSep} aria-hidden="true">·</span>}
                  <span className={f.legendItem}>
                    <ClockIcon size={12} className={f.legendClock} />
                    주황: 한 카운트 늦거나 빠른 것 같아요 (틀림으로 셉니다)
                  </span>
                </>
              )}
            </p>
          )}
        </div>
      )}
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
}
