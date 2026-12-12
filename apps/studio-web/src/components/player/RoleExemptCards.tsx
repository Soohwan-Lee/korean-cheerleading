'use client';

import { useEffect, useMemo, useState } from 'react';
import type { IdsV1 } from '@kc/shared-domain';
import { memberName } from '@/lib/analysis/ids';
import { withJosa } from '@/lib/analysis/josa';
import type { AnalysisModel } from '@/lib/analysis/model';
import { evidenceText, exampleWindows, roleCards, type RoleCard, type RoleDecision } from '@/lib/analysis/role-exempt';
import type { ReapplyState } from './useReapply';

interface Props {
  model: AnalysisModel;
  ids: IdsV1;
  reapply: ReapplyState;
  focusId: string | null;
  onFocus: (id: string | null) => void;
  onSeek: (t: number) => void;
  onDecide: (member: string, decision: RoleDecision) => void;
  onRetry: () => void;
  onDismissError: () => void;
}

function Shell({ tone, children, testId, member }: { tone: 'ask' | 'info' | 'muted'; children: React.ReactNode; testId: string; member: string }) {
  const edge = tone === 'ask' ? 'border-l-[#F5C84B]' : tone === 'info' ? 'border-l-accent' : 'border-l-line2';
  return (
    <section className={`panel border-l-2 p-3.5 ${edge}`} data-testid={testId} data-member={member}>
      {children}
    </section>
  );
}

/** Calm cards for members the analyzer suggests leaving out of the grading, plus the state of decisions already made (with undo). */
export function RoleExemptCards({ model, ids, reapply, focusId, onFocus, onSeek, onDecide, onRetry, onDismissError }: Props) {
  const order = useMemo(() => model.members.map((m) => m.id), [model]);
  const cards = useMemo(() => roleCards(model.analysis.events.roleExempt, ids, order), [model, ids, order]);
  const [previewOf, setPreviewOf] = useState<string | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!reapply.running) return;
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [reapply.running]);

  if (cards.length === 0 && !reapply.error) return null;

  const nameOf = (id: string) => {
    const m = model.memberById.get(id);
    return m ? memberName(m, ids) : id;
  };
  const secs = reapply.startedAt ? Math.max(0, Math.round((Date.now() - reapply.startedAt) / 1000)) : 0;

  const preview = (card: RoleCard) => {
    const open = previewOf === card.member;
    if (open) {
      setPreviewOf(null);
      if (focusId === card.member) onFocus(null);
      return;
    }
    setPreviewOf(card.member);
    onFocus(card.member);
    const first = exampleWindows(model, card.member)[0];
    if (first) onSeek(Math.max(0, first.t - 0.5));
  };

  return (
    <div className="flex flex-col gap-2.5" data-testid="role-exempt">
      {cards.map((card) => {
        const name = nameOf(card.member);
        const evidence = evidenceText(card.entry);
        if (card.state === 'suggested' && card.applied) {
          const examples = previewOf === card.member ? exampleWindows(model, card.member) : [];
          return (
            <Shell key={card.member} tone="ask" testId="role-card-suggested" member={card.member}>
              <div className="text-[13px] font-bold">{withJosa(name, '은/는')} 다른 단원과 동작이 자주 달라요</div>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                {evidence ? `(${evidence}) ` : ''}솔로이거나 다른 역할이면 평가에서 뺄까요? 아직 점수에는 그대로 들어가 있어요.
              </p>
              {examples.length > 0 && (
                <div className="mt-2.5 space-y-1.5" data-testid="role-examples">
                  <div className="text-[11.5px] text-faint">영상에서 {withJosa(name, '이/가')} 강조돼요 · 눌러서 이 순간으로 이동</div>
                  {examples.map((e) => (
                    <button key={e.t} type="button" onClick={() => onSeek(Math.max(0, e.t - 0.5))} className="panel-raised flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[12.5px] transition-colors hover:border-line2 hover:bg-hover">
                      <span className="font-semibold">{e.where}</span>
                      <span className="truncate text-muted">{e.detail}</span>
                    </button>
                  ))}
                </div>
              )}
              {previewOf === card.member && examples.length === 0 && <div className="mt-2 text-[12px] text-faint">보여줄 만한 어긋난 구간을 찾지 못했어요.</div>}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="btn !h-8 !px-3 !text-[12.5px]" onClick={() => preview(card)} aria-pressed={previewOf === card.member} data-testid="role-preview">
                  {previewOf === card.member ? '미리보기 닫기' : '미리보기'}
                </button>
                <button type="button" className="btn btn-primary !h-8 !px-3 !text-[12.5px] disabled:opacity-50" disabled={reapply.running} onClick={() => onDecide(card.member, 'exempt')} data-testid="role-exempt-btn">
                  평가에서 빼기
                </button>
                <button type="button" className="btn !h-8 !px-3 !text-[12.5px] disabled:opacity-50" disabled={reapply.running} onClick={() => onDecide(card.member, 'include')} data-testid="role-include-btn">
                  계속 평가
                </button>
              </div>
            </Shell>
          );
        }
        const pending = !card.applied;
        if (card.state === 'confirmed') {
          return (
            <Shell key={card.member} tone="info" testId="role-card-confirmed" member={card.member}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold">{withJosa(name, '은/는')} 평가에서 뺐어요</div>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                    {pending ? (reapply.running ? `점수를 다시 계산하는 중이에요… ${secs}초` : '선택은 저장됐지만 점수에는 아직 반영되지 않았어요.') : '역할이 달라서 판정과 팀 점수에 넣지 않아요. 멤버 목록에는 그대로 있어요.'}
                  </p>
                  {pending && !reapply.running && (
                    <button type="button" className="mt-2 text-[12px] font-semibold text-accent hover:underline" onClick={onRetry} data-testid="role-apply">
                      지금 반영하기
                    </button>
                  )}
                </div>
                <button type="button" className="btn !h-8 shrink-0 !px-3 !text-[12.5px] disabled:opacity-50" disabled={reapply.running} onClick={() => onDecide(card.member, 'reset')} data-testid="role-undo">
                  되돌리기
                </button>
              </div>
            </Shell>
          );
        }
        if (card.state === 'dismissed') {
          return (
            <Shell key={card.member} tone="muted" testId="role-card-dismissed" member={card.member}>
              <div className="flex items-center justify-between gap-3">
                <div className="text-[12.5px] text-muted">
                  {withJosa(name, '은/는')} 계속 평가해요 {pending ? (reapply.running ? `· 다시 계산하는 중… ${secs}초` : '· 아직 반영 전이에요') : '· 더는 묻지 않아요'}
                  {pending && !reapply.running && (
                    <button type="button" className="ml-2 font-semibold text-accent hover:underline" onClick={onRetry}>
                      지금 반영하기
                    </button>
                  )}
                </div>
                <button type="button" className="btn !h-8 shrink-0 !px-3 !text-[12.5px] disabled:opacity-50" disabled={reapply.running} onClick={() => onDecide(card.member, 'reset')} data-testid="role-undo">
                  되돌리기
                </button>
              </div>
            </Shell>
          );
        }
        // suggested again, waiting for the reapply that follows an undo
        return (
          <Shell key={card.member} tone="muted" testId="role-card-pending" member={card.member}>
            <div className="text-[12.5px] text-muted">
              {reapply.running ? `${withJosa(name, '은/는')} 이전 상태로 되돌리는 중이에요… ${secs}초` : `${withJosa(name, '은/는')} 이전 상태로 되돌렸지만 점수에는 아직 반영되지 않았어요.`}
              {!reapply.running && (
                <button type="button" className="ml-2 font-semibold text-accent hover:underline" onClick={onRetry}>
                  지금 반영하기
                </button>
              )}
            </div>
          </Shell>
        );
      })}
      {reapply.error && (
        <section className="panel border-l-2 border-l-miss p-3.5" role="alert" data-testid="role-error">
          <div className="text-[13px] font-bold text-miss">점수를 다시 계산하지 못했어요</div>
          <p className="mt-1 break-words text-[12.5px] leading-relaxed text-muted">{reapply.error}</p>
          <p className="mt-1 text-[12px] text-faint">선택은 저장돼 있어요. 다시 시도하거나 터미널에서 직접 실행할 수 있어요.</p>
          {reapply.command && <code className="mt-2 block whitespace-pre-wrap break-all rounded-lg border border-line2 bg-black/40 p-2.5 font-mono text-[11.5px] text-[#cfd3ff]">{reapply.command}</code>}
          <div className="mt-2.5 flex gap-2">
            <button type="button" className="btn !h-8 !px-3 !text-[12.5px]" onClick={onRetry}>다시 시도</button>
            <button type="button" className="btn !h-8 !px-3 !text-[12.5px]" onClick={onDismissError}>닫기</button>
          </div>
        </section>
      )}
      {reapply.running && cards.every((c) => c.applied) && (
        <div className="px-1 text-[12px] text-faint" data-testid="role-busy">점수를 다시 계산하는 중이에요… {secs}초</div>
      )}
    </div>
  );
}
