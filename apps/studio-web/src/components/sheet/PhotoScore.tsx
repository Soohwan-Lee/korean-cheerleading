'use client';

import { useState } from 'react';
import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import type { CropsManifest } from '@/lib/sheet/overlay';
import { cellTimingSlip } from '@/lib/sheet/feedback';
import { cellLegNote, cellNote, modelRowOfBar, partitionBarMembers, spriteStyle } from '@/lib/sheet/photos';
import { rowsOfBar, type Bar } from '@/lib/sheet/shapes';
import { waveSummary } from '@/lib/sheet/wave';
import { ClockIcon } from './ClockIcon';
import s from './sheet.module.css';

interface Props {
  clipId: string;
  sheet: KcSheetV1;
  crops: CropsManifest | null;
  bar: Bar;
  ci: number;
  who: string | null;
  onPick: (i: number) => void;
}

/**
 * The count sheet as photos. For each part, the top row is one member who did the part's move, cut out of the video
 * at every count, with the move's name: that row is the choreography. Under it, members' own photos; a photo gets a
 * red or yellow frame and one line of what to change only where the arm differs. Members who matched on every count
 * are folded into one line so the slips stand out.
 */
export function PhotoScore({ clipId, sheet, crops, bar, ci, who, onPick }: Props) {
  const [all, setAll] = useState(false);
  const groups = rowsOfBar(sheet, bar.bar);
  const whoExempt = who ? isRoleExemptMember(sheet, who) : false;
  const exemptMembers = sheet.roleExempt ?? [];
  const wave = waveSummary(sheet, bar.bar, who);
  const shown = who && !all ? (whoExempt ? [] : groups.filter((g) => g.members.includes(who))) : groups;
  const counts = bar.idx.map((i) => sheet.counts[i]);

  return (
    <section className={s.section} aria-labelledby="score-title">
      <div className={s.sectionHead}>
        <h2 className={s.h2} id="score-title">
          <span className={s.num}>{bar.bar}</span>번째 8카운트 악보
        </h2>
        {who ? (
          <button type="button" className={s.textLink} onClick={() => setAll((x) => !x)}>
            {all ? `${who}번만 보기` : '팀 전체 보기'}
          </button>
        ) : (
          <span className={s.aside}>사진을 누르면 그 카운트로 가요.</span>
        )}
      </div>

      {wave && (
        <div className={s.waveBanner} data-tone={wave.tone}>
          <p className={s.waveBannerText}>{wave.barText}</p>
          {wave.timingLine && <p className={s.waveBannerTiming}>{wave.timingLine}</p>}
        </div>
      )}

      {who && whoExempt && !all && (
        <p className={s.scoreClean}>
          {who}번은 역할 예외 · 채점 안 함이라 이 8카운트 악보에서 접어 두었어요.
        </p>
      )}

      {shown.map((g) => {
        const model = modelRowOfBar(sheet, bar, g.members);
        const part = who && !all ? { rows: [who], clean: [], unsure: [], unseen: [], exempt: [] } : partitionBarMembers(sheet, bar, g.members);
        const { rows, clean, unsure, unseen } = part;
        return (
          <div key={g.label ?? 'all'} className={s.score} style={{ '--cols': counts.length } as React.CSSProperties}>
            {g.label && groups.length > 1 && (
              <p className={s.scorePart}>
                {g.label} <span>{g.members.join('·')}번</span>
              </p>
            )}
            <div className={s.scoreRow} data-kind="head">
              <span className={s.scoreWho} />
              {counts.map((c, k) => (
                <button key={k} type="button" className={s.scoreCount} data-now={bar.idx[k] === ci} onClick={() => onPick(bar.idx[k])}>
                  {c.count}
                </button>
              ))}
            </div>

            {(!wave || model.exemplar) && (
              <div className={s.scoreRow} data-kind="model">
                <span className={s.scoreWho}>
                  이렇게
                  {model.label && <small>{model.label}</small>}
                </span>
                {counts.map((c, k) => {
                  const mc = model.cells[k];
                  const i = mc.countIdx;
                  const st = mc.member ? spriteStyle(crops, clipId, bar.bar, mc.member, c.count) : null;
                  return (
                    <button
                      key={k}
                      type="button"
                      className={s.cell}
                      data-now={i === ci}
                      onClick={() => onPick(i)}
                      aria-label={`${c.count}카운트 ${mc.name}${mc.leg ? `, 다리 ${mc.leg}` : ''}${mc.badge && st ? ` (${mc.badge})` : ''}`}
                    >
                      <span className={s.photo} style={st ?? undefined} data-empty={!st}>
                        {mc.badge && st && <span className={s.photoTag}>{mc.badge}</span>}
                      </span>
                      <span className={s.move}>{mc.name || '\u00A0'}</span>
                      {mc.leg && <span className={s.moveLeg}>다리 · {mc.leg}</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {rows.map((m) => (
              <div key={m} className={s.scoreRow} data-kind="member" data-mine={m === who}>
                <span className={s.scoreWho}>
                  <b>{m}</b>번
                </span>
                {counts.map((c, k) => {
                  const i = bar.idx[k];
                  const note = cellNote(c.cells[m]);
                  const legText = wave ? null : cellLegNote(c.cells[m], c.phase);
                  // When a leg error is present in the cell, red error style wins (no orange timing badge or note).
                  const timing = note.mark === 'off' && !legText ? cellTimingSlip(sheet, i, m) : null;
                  const st = note.mark === 'unseen' ? null : spriteStyle(crops, clipId, bar.bar, m, c.count);
                  const timingLabel = timing ? '한 카운트 늦거나 빠른 것 같아요' : null;
                  const aria = [note.text, timingLabel, legText].filter(Boolean).join(', ') || (note.mark === 'unsure' ? '판정 보류' : '맞음');
                  return (
                    <button
                      key={k}
                      type="button"
                      className={s.cell}
                      data-now={i === ci}
                      data-mark={note.mark}
                      data-timing={timing ?? undefined}
                      data-leg={legText ? 'off' : undefined}
                      onClick={() => onPick(i)}
                      aria-label={`${m}번 ${c.count}카운트 ${aria}`}
                      title={timingLabel ?? undefined}
                    >
                      <span className={s.photo} style={st ?? undefined} data-empty={!st}>
                        {timing && (
                          <span className={s.timingBadge} aria-hidden="true">
                            <ClockIcon size={11} />
                          </span>
                        )}
                      </span>
                      {(note.text || !legText) && <span className={s.note}>{note.text || '\u00A0'}</span>}
                      {legText && (
                        <span className={s.legNote}>
                          <b>다리</b>
                          {legText.replace(/^다리:\s*/, '')}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}

            {clean.length > 0 && (
              <p className={s.scoreClean}>
                {clean.join('·')}번은 이 8카운트를 {g.label && groups.length > 1 ? '파트와' : '대표 동작과'} 모두 맞게 했어요.
              </p>
            )}
            {unsure.length > 0 && (
              <p className={s.scoreClean}>
                {wave
                  ? `${unsure.join('·')}번은 파도타기 구간이라 한 번에 맞추는 팔·다리 동작 채점은 건너뛰었어요.`
                  : `${unsure.join('·')}번은 이 8카운트에 어긋난 동작은 없지만 판정 보류·이동 중 카운트가 있어요.`}
              </p>
            )}
            {unseen.length > 0 && (
              <p className={s.scoreClean}>
                {unseen.join('·')}번은 이 8카운트에 영상에서 안 보였어요.
              </p>
            )}
            {rows.length === 0 && clean.length === 0 && unsure.length === 0 && unseen.length === 0 && <p className={s.scoreClean}>이 8카운트는 판정할 수 있는 카운트가 없어요.</p>}
          </div>
        );
      })}

      {(!who || all) && exemptMembers.length > 0 && (
        <p className={s.scoreClean}>
          {exemptMembers.join('·')}번은 역할 예외 · 채점 안 함이라 악보에서 접어 두었어요.
        </p>
      )}

      <p className={s.scoreKey}>
        <span data-mark="off" /> 파트와 다른 팔
        <span data-mark="timing" className={s.scoreKeyClock} aria-hidden="true">
          <ClockIcon size={11} />
        </span>{' '}
        주황 시계: 한 카운트 늦거나 빠른 것 같아요 (틀림으로 셉니다)
        <span data-mark="near" /> 거의 같음
        <span data-mark="unsure" /> 판정 보류
        <span data-mark="unseen" /> 영상에서 안 보임
      </p>
    </section>
  );
}
