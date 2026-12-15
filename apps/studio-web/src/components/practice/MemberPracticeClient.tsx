'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { alignByCounts, compareToReference, withManual, type ReferenceComparison } from '@kc/eval/reference';
import type { AnalysisV3, IdsV1, LimbKey } from '@kc/shared-domain';
import { figureAt, groupTarget, referenceTarget, type FigureSource } from '@/lib/analysis/figure';
import { memberName } from '@/lib/analysis/ids';
import { fetchBundle, type AnalysisBundle } from '@/lib/analysis/load-client';
import { buildModel, type AnalysisModel } from '@/lib/analysis/model';
import { buildPracticeCard, practiceText, type PracticeBasis, type PracticeCard, type PracticeIssue } from '@/lib/analysis/practice';
import { roleExemptMembers } from '@/lib/analysis/role-exempt';
import { scoreColor } from '@/lib/overlay/grades';
import { FIGURE_ASPECT, PracticeFigure } from './PracticeFigure';
import { SegmentLoop } from './SegmentLoop';

interface RefState {
  id: string;
  analysis: AnalysisV3;
  shift: number;
  mirror: boolean;
}

function readQuery(): { ref: string | null; shift: number; mirror: boolean; basis: PracticeBasis | null } {
  const q = new URLSearchParams(window.location.search);
  const shift = Number(q.get('refShift'));
  const basis = q.get('basis');
  return {
    ref: q.get('ref'),
    shift: q.get('refShift') !== null && Number.isFinite(shift) ? Math.round(shift) : 0,
    mirror: q.get('refMirror') === '1',
    basis: basis === 'group' ? 'group' : basis === 'reference' ? 'reference' : null,
  };
}

export function MemberPracticeClient({ clipId, memberId }: { clipId: string; memberId: string }) {
  const [bundle, setBundle] = useState<AnalysisBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ref, setRef] = useState<RefState | null>(null);
  const [refError, setRefError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<ReferenceComparison | null>(null);
  const [basis, setBasis] = useState<PracticeBasis>('group');

  useEffect(() => {
    let cancelled = false;
    const q = readQuery();
    fetchBundle(clipId).then(
      (b) => {
        if (!cancelled) setBundle(b);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      },
    );
    if (q.ref && q.ref !== clipId) {
      fetchBundle(q.ref).then(
        (r) => {
          if (cancelled) return;
          setRef({ id: q.ref as string, analysis: r.analysis, shift: q.shift, mirror: q.mirror });
          setBasis(q.basis ?? 'reference');
        },
        (e: unknown) => {
          if (!cancelled) setRefError(`기준 영상을 불러오지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
        },
      );
    }
    return () => {
      cancelled = true;
    };
  }, [clipId]);

  // the reference comparison (kc-eval) for this clip: automatic count alignment + the manual shift of the player
  useEffect(() => {
    if (!bundle || !ref) return;
    const id = window.setTimeout(() => {
      try {
        const auto = alignByCounts(bundle.analysis, ref.analysis, 0);
        setComparison(compareToReference(bundle.analysis, ref.analysis, { alignment: withManual(auto, ref.shift), mirror: ref.mirror }));
      } catch (e) {
        setRefError(e instanceof Error ? e.message : String(e));
      }
    }, 20);
    return () => window.clearTimeout(id);
  }, [bundle, ref]);

  const baseModel = useMemo(() => (bundle ? buildModel(bundle.analysis) : null), [bundle]);
  const refModel = useMemo(() => (comparison ? buildModel(comparison.analysis) : null), [comparison]);

  if (error) {
    return (
      <div className="mx-auto grid max-w-md place-items-center gap-4 px-6 py-32 text-center">
        <div className="text-[18px] font-semibold">연습 카드를 열 수 없습니다</div>
        <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-muted">{error}</p>
        <Link href={`/analyze/${encodeURIComponent(clipId)}`} className="btn">분석 화면으로 돌아가기</Link>
      </div>
    );
  }
  if (!bundle || !baseModel) {
    return (
      <div className="grid h-[calc(100dvh-48px)] place-items-center">
        <div className="flex items-center gap-3 text-[13px] text-muted">
          <span className="size-4 animate-spin rounded-full border-2 border-line2 border-t-accent" />
          분석 결과를 불러오는 중…
        </div>
      </div>
    );
  }
  if (!baseModel.memberById.has(memberId)) {
    return (
      <div className="mx-auto grid max-w-md place-items-center gap-4 px-6 py-32 text-center">
        <div className="text-[18px] font-semibold">이 영상에서 그 멤버를 찾을 수 없어요</div>
        <Link href={`/analyze/${encodeURIComponent(clipId)}`} className="btn">분석 화면으로 돌아가기</Link>
      </div>
    );
  }
  const refReady = !!(ref && comparison && refModel);
  return (
    <Card
      clipId={clipId}
      memberId={memberId}
      bundle={bundle}
      baseModel={baseModel}
      ref_={refReady ? ref : null}
      comparison={refReady ? comparison : null}
      refModel={refReady ? refModel : null}
      refPending={!!ref && !refReady && !refError}
      refError={refError}
      basis={refReady ? basis : 'group'}
      onBasis={setBasis}
    />
  );
}

interface CardProps {
  clipId: string;
  memberId: string;
  bundle: AnalysisBundle;
  baseModel: AnalysisModel;
  ref_: RefState | null;
  comparison: ReferenceComparison | null;
  refModel: AnalysisModel | null;
  refPending: boolean;
  refError: string | null;
  basis: PracticeBasis;
  onBasis: (b: PracticeBasis) => void;
}

function Card({ clipId, memberId, bundle, baseModel, ref_, comparison, refModel, refPending, refError, basis, onBasis }: CardProps) {
  const { analysis, ids, hasVideo } = bundle;
  const member = baseModel.memberById.get(memberId)!;
  const name = memberName(member, ids);
  const model = basis === 'reference' && refModel ? refModel : baseModel;
  const exempt = useMemo(() => roleExemptMembers(analysis.events.roleExempt, ids), [analysis, ids]);
  const refTitle = ref_?.analysis.source.title ?? ref_?.id ?? null;
  // back to the player with the same reference still on (otherwise the comparison would be lost on the way back)
  const backQuery = new URLSearchParams({ open: memberId });
  if (ref_) {
    backQuery.set('ref', ref_.id);
    backQuery.set('refShift', String(ref_.shift));
    if (ref_.mirror) backQuery.set('refMirror', '1');
  }
  const backHref = `/analyze/${encodeURIComponent(clipId)}?${backQuery.toString()}`;
  const card = useMemo(
    () =>
      buildPracticeCard(model, memberId, name, {
        basis,
        refTitle,
        exempt: exempt.has(memberId),
        limbDetail:
          basis === 'reference' && comparison
            ? (wi, limb) => {
                const l = comparison.windows[wi]?.limbs[memberId]?.[limb];
                return l ? { err: l.err, signed: l.signed } : null;
              }
            : undefined,
      }),
    [model, memberId, name, basis, refTitle, exempt, comparison],
  );
  const text = useMemo(() => practiceText(card, { title: analysis.source.title ?? null }), [card, analysis]);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  const total = card.scores.total;
  return (
    <div className="mx-auto max-w-[1080px] px-4 py-5 sm:px-6 sm:py-8 print:max-w-none print:px-0 print:py-0" data-testid="practice-card" data-member={memberId} data-basis={basis}>
      <div className="mb-5 flex flex-wrap items-center gap-2 print:hidden">
        <Link href={backHref} className="btn btn-ghost !h-11 !px-2.5 sm:!h-9">
          <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M10 3.5 5.5 8l4.5 4.5" />
          </svg>
          분석 화면
        </Link>
        {ref_ && (
          <div className="seg" role="group" aria-label="비교 기준">
            <button type="button" aria-pressed={basis === 'group'} onClick={() => onBasis('group')}>다른 멤버들과 비교</button>
            <button type="button" aria-pressed={basis === 'reference'} onClick={() => onBasis('reference')} disabled={!comparison}>기준 안무와 비교</button>
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn !h-11 sm:!h-9" onClick={copy} data-testid="copy-text">{copied ? '복사했어요' : '카톡용 글 복사'}</button>
          <button type="button" className="btn btn-primary !h-11 sm:!h-9" onClick={() => window.print()} data-testid="print">인쇄 / PDF로 저장</button>
        </div>
      </div>
      {refPending && <div className="mb-3 text-[12.5px] text-muted print:hidden">기준 안무와 비교하는 중이에요…</div>}
      {refError && <div className="mb-3 rounded-lg border border-miss/30 bg-miss/5 px-3 py-2 text-[12.5px] text-miss print:hidden">{refError}</div>}

      <header className="mb-6 border-b border-line pb-6 print:mb-4 print:pb-4">
        <div className="flex flex-wrap items-center gap-4">
          <span className="grid size-12 place-items-center rounded-full text-[17px] font-semibold text-white" style={{ background: member.color }}>{member.label}</span>
          <div className="min-w-[8.5rem] flex-1">
            <div className="label">연습 카드</div>
            <h1 className="truncate text-[26px] font-bold tracking-[-0.02em]">{name}</h1>
            <div className="line-clamp-2 text-[13px] text-muted sm:truncate">
              {analysis.source.title ?? clipId} · 비교 기준: {basis === 'reference' ? `기준 안무${refTitle ? ` (${refTitle})` : ''}` : '같은 영상의 다른 멤버들'}
            </div>
          </div>
          {total !== null && (
            <div className="flex w-full items-center justify-between gap-6 sm:w-auto sm:justify-start">
              <div>
                <div className="text-[12px] text-faint">종합</div>
                <div className="text-[40px] font-bold leading-none tracking-[-0.03em] tabular-nums" style={{ color: scoreColor(total) }}>{total.toFixed(0)}<span className="ml-0.5 text-[15px] font-semibold">점</span></div>
              </div>
              <div className="flex divide-x divide-line rounded-lg border border-line text-center">
                {([['팔', card.scores.arm], ['다리', card.scores.leg], ['박자', card.scores.timing]] as const).map(([label, v]) => (
                  <div key={label} className="px-3.5 py-1.5">
                    <div className="text-[11.5px] text-faint">{label}</div>
                    <div className="text-[17px] font-semibold tabular-nums" style={{ color: v === null ? undefined : scoreColor(v) }}>{v === null ? '–' : v.toFixed(0)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        {card.strength && (
          <p className="mt-5 rounded-lg bg-perfect/[0.07] px-3.5 py-2.5 text-[13.5px] leading-relaxed" data-testid="strength">
            <span className="mr-2 font-semibold text-perfect">잘한 점</span>
            {card.strength}
          </p>
        )}
        {card.trends.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-muted" data-testid="trends">
            {card.trends.map((t) => (
              <li key={t.part} className="flex items-center gap-1.5">
                <span aria-hidden className={t.trend === 'up' ? 'text-perfect' : t.trend === 'down' ? 'text-miss' : 'text-faint'}>{t.trend === 'up' ? '↗' : t.trend === 'down' ? '↘' : '→'}</span>
                {t.text}
              </li>
            ))}
          </ul>
        )}
      </header>

      {card.message && <div className="panel p-5 text-[14px] leading-relaxed" data-testid="card-message">{card.message}</div>}

      <div className="space-y-4">
        {card.issues.map((issue) => (
          <IssueBlock key={`${issue.kind}-${issue.limbs.join('')}-${issue.bar}`} issue={issue} card={card} model={model} baseModel={baseModel} bundle={bundle} comparison={basis === 'reference' ? comparison : null} ref_={basis === 'reference' ? ref_ : null} clipId={clipId} hasVideo={hasVideo} color={member.color} memberId={memberId} exempt={exempt} />
        ))}
      </div>

      <ul className="mt-6 space-y-1 text-[12.5px] leading-relaxed text-faint">
        {card.notes.map((n) => (
          <li key={n}>· {n}</li>
        ))}
        <li>· 이 카드의 실루엣은 분석된 관절 위치로 그린 그림이에요. 영상 화면은 인쇄·내보내기에 들어가지 않아요.</li>
      </ul>

      <details className="panel mt-6 px-4 py-3 print:hidden">
        <summary className="cursor-pointer text-[13.5px] font-medium">카톡에 붙여넣을 글 미리보기</summary>
        <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-subtle p-3 font-sans text-[13px] leading-relaxed text-muted" data-testid="chat-text">{text}</pre>
      </details>
    </div>
  );
}

// limb marks on the light figure panel: problem = MISS paint, target = PERFECT paint
const MARK_OWN = '#E04F4F';
const MARK_TARGET = '#2E9E78';

interface Step {
  dt: number;
  own: FigureSource | null;
  target: FigureSource | null;
}

function IssueBlock({
  issue,
  card,
  model,
  baseModel,
  bundle,
  comparison,
  ref_,
  clipId,
  hasVideo,
  color,
  memberId,
  exempt,
}: {
  issue: PracticeIssue;
  card: PracticeCard;
  model: AnalysisModel;
  baseModel: AnalysisModel;
  bundle: AnalysisBundle;
  comparison: ReferenceComparison | null;
  ref_: RefState | null;
  clipId: string;
  hasVideo: boolean;
  color: string;
  memberId: string;
  exempt: Map<string, boolean>;
}) {
  const { analysis, ids } = bundle;
  const isTiming = issue.kind === 'timing';
  const compareLimbs: LimbKey[] = isTiming ? ['lArm', 'rArm'] : issue.limbs;
  const highlight: LimbKey[] = isTiming ? [] : issue.limbs;
  const refTimes = useMemo(() => (ref_ ? Float64Array.from(ref_.analysis.frames, (f) => f.t) : null), [ref_]);
  const steps: Step[] = useMemo(() => {
    const w = baseModel.windows[issue.figure.windowIndex];
    const dts = isTiming ? [-0.13, 0, 0.13] : [0];
    const exclude = new Set([memberId, ...exempt.keys()]);
    return dts.map((dt) => {
      const t = issue.figure.t + dt;
      const own = figureAt(analysis, baseModel.frameTimes, ids, memberId, t, highlight);
      const ownSource: FigureSource | null = own ? { id: memberId, frame: own.frame, flipped: false, t: own.t } : null;
      let target: FigureSource | null = null;
      if (comparison && ref_ && refTimes) {
        const rw = comparison.windows[issue.figure.windowIndex];
        if (rw && rw.refT !== null && w) {
          target = referenceTarget(ref_.analysis, refTimes, rw.refT + (t - w.t0), compareLimbs, { refMembers: rw.refMembers, partner: rw.partners[memberId] ?? null }, ref_.mirror);
        }
      } else {
        target = groupTarget(analysis, baseModel.frameTimes, ids, t, compareLimbs, own ? own.frame : null, { exclude, mirror: w?.pattern === 'mirror' });
      }
      return { dt, own: ownSource, target };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issue, baseModel, analysis, ids, memberId, comparison, ref_, refTimes]);
  const name = card.name;
  const targetLabel = card.basis === 'reference' ? '기준 안무' : '다른 멤버들의 대표 동작';
  const kindLabel = issue.kind === 'arm' ? '팔' : issue.kind === 'leg' ? '다리' : '박자';
  return (
    <section className="panel overflow-hidden p-4 sm:p-6 print:break-inside-avoid print:border-line2" data-testid="issue" data-rank={issue.rank} data-kind={issue.kind} data-where={issue.where}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div>
          <div className="flex items-center gap-2">
            <span className="grid size-6 place-items-center rounded-full bg-fg text-[12px] font-semibold text-white print:bg-black">{issue.rank}</span>
            <span className="rounded bg-subtle px-1.5 py-0.5 text-[12px] font-medium text-muted">{kindLabel}</span>
            <span className="text-[12.5px] text-muted">{issue.where}</span>
          </div>
          <h2 className="mt-3 text-[19px] font-semibold leading-snug tracking-[-0.015em]">{issue.title}</h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{issue.detail}</p>
          <p className="mt-4 rounded-lg bg-accent-soft px-3.5 py-2.5 text-[13.5px] leading-relaxed print:bg-black/5">
            <span className="mr-1.5 font-semibold text-accent-ink">연습 팁</span>
            {issue.tip}
          </p>
          {issue.note && <p className="mt-2.5 text-[12.5px] leading-relaxed text-faint">※ {issue.note}</p>}
        </div>
        <div className="min-w-0 space-y-3">
          {hasVideo && <SegmentLoop src={`/api/library/${encodeURIComponent(clipId)}/video`} analysis={analysis} frameTimes={baseModel.frameTimes} ids={ids} memberId={memberId} name={name} color={color} t0={Math.max(0, issue.loop.t0 - 0.15)} t1={issue.loop.t1} />}
          <div className="rounded-xl border border-line bg-bg p-3 sm:p-4 print:bg-white" data-testid="figures">
            <div className="mb-1 flex items-center justify-between text-[12px] font-medium text-muted">
              <span>{isTiming ? '멈추는 순간 앞뒤로 보기' : '문제가 가장 컸던 순간'}</span>
              <span className="font-normal text-faint">{issue.figure.t.toFixed(1)}초 근처</span>
            </div>
            <div className={`grid gap-2 ${steps.length > 1 ? 'grid-cols-3' : 'grid-cols-1'}`}>
              {steps.map((s) => (
                <div key={s.dt} className="space-y-1">
                  {steps.length > 1 && <div className="text-center text-[11px] text-faint">{s.dt === 0 ? '이 순간' : `${s.dt > 0 ? '+' : ''}${s.dt.toFixed(2)}초`}</div>}
                  <div className={`grid ${steps.length > 1 ? 'grid-cols-1' : 'grid-cols-2'} justify-items-center gap-1`}>
                    <Fig source={s.own} color={color} highlight={highlight} mark={MARK_OWN} caption={name} size={steps.length > 1 ? 150 : 200} />
                    <Fig source={s.target} color="#9a9aa6" highlight={highlight} mark={MARK_TARGET} caption={steps.length > 1 ? (card.basis === 'reference' ? '기준 안무' : '다른 멤버') : targetLabel} size={steps.length > 1 ? 150 : 200} />
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[12px] text-muted">
              {highlight.length > 0 && (
                <>
                  <span><span className="mr-1.5 inline-block h-[3px] w-4 rounded align-middle" style={{ background: MARK_OWN }} />{name}의 {issue.limbs.length === 2 ? '문제 부위' : '문제 부위'}</span>
                  <span><span className="mr-1.5 inline-block h-[3px] w-4 rounded align-middle" style={{ background: MARK_TARGET }} />같은 부위의 {targetLabel}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Fig({ source, color, highlight, mark, caption, size }: { source: FigureSource | null; color: string; highlight: readonly LimbKey[]; mark: string; caption: string; size: number }) {
  return (
    <figure className="w-full text-center">
      {source ? (
        <PracticeFigure frame={source.frame} color={color} highlight={highlight} mark={mark} size={size} label={caption} />
      ) : (
        <div className="grid place-items-center rounded-lg border border-dashed border-line2 px-2 text-center text-[12px] leading-snug text-faint" style={{ width: '100%', maxWidth: size * FIGURE_ASPECT, aspectRatio: `${FIGURE_ASPECT}` }}>
          이 순간은 몸이 가려져서<br />그릴 수 없어요
        </div>
      )}
      <figcaption className="mt-1 text-[12px] font-medium text-muted">{caption}</figcaption>
    </figure>
  );
}
