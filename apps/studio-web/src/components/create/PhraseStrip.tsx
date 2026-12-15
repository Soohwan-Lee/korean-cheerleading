'use client';

import { useEffect, useMemo, useRef } from 'react';
import { BAR_COUNTS, type MotionFrame, type MotionLibrary, type Routine, type RoutinePose } from '@kc/shared-domain';
import { SECTION_LABELS, phraseLibOf, sampleMember, snippetFrameAt, type PhrasePlan, type PhraseSlot, type Realization } from '@kc/gen';
import { runLengthLabel, sourceText, type PhraseOverrides } from '@/lib/create/phrases';
import { SECTION_COLORS, clock } from './labels';
import { FrameFigure } from './SnippetFigure';

interface Props {
  plan: PhrasePlan | null;
  /** the routine as danced (phrase poses written in) */
  routine: Routine;
  library: MotionLibrary | null;
  real: Realization | null;
  overrides: PhraseOverrides;
  /** 8-counts whose poses were edited by hand: they are not replaced by a real phrase */
  blocked: ReadonlySet<number>;
  countTimes: number[];
  currentBar: number;
  compare: boolean;
  onToggleCompare: () => void;
  onSeekBar: (bar: number) => void;
  onNext: (bar: number) => void;
  onFlip: (bar: number) => void;
  onToggleFix: (bar: number) => void;
  /** drop a bar's hand edits and use the real phrase again */
  onRevert: (bar: number) => void;
  /** view-only (phone): the 8-count cards without the edit buttons */
  readOnly?: boolean;
  /** whether the detailed multi-lane timeline is shown under the cards */
  lanes?: boolean;
  onToggleLanes?: () => void;
}

const ORIGIN_TEXT = { auto: '', pinned: '직접 고름', motif: '앞 후렴 반복' } as const;

function kindText(plan: PhrasePlan | null, bar: number, blocked: boolean): { text: string; real: boolean } {
  const bp = plan?.bars[bar];
  if (bp) return { text: bp.pick.span === 8 ? '실제 8카운트' : '실제 4+4카운트', real: true };
  return { text: blocked ? '직접 고른 자세' : '자세별 조합', real: false };
}

function generatedFrame(real: Realization, member: number, t: number): MotionFrame {
  const f = sampleMember(real, member, t);
  const s = real.scales[member];
  const hx = (f.joints[11][0] + f.joints[12][0]) / 2;
  const hy = (f.joints[11][1] + f.joints[12][1]) / 2;
  return f.joints.map(([x, y], i) => [(x - hx) / s, (y - hy) / s, f.conf[i] ?? 1]) as MotionFrame;
}

export function PhraseStrip(p: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  // keep the card of the 8-count that is playing in view
  useEffect(() => {
    const box = scroller.current;
    const el = cardRefs.current[p.currentBar];
    if (!box || !el) return;
    const left = el.offsetLeft - box.offsetLeft;
    if (left < box.scrollLeft + 8 || left + el.offsetWidth > box.scrollLeft + box.clientWidth - 8) {
      box.scrollTo({ left: Math.max(0, left - 24), behavior: 'smooth' });
    }
  }, [p.currentBar]);

  const realBars = p.plan ? p.plan.stats.phrase8Bars + p.plan.stats.phrase4Bars : 0;
  const total = p.routine.bars.length;

  return (
    <section className="panel flex flex-col gap-3 px-4 py-3.5" aria-label="8카운트별 실제 동작">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="side-title">8카운트별 동작</h2>
        <span className="text-[12.5px] text-faint" data-testid="phrase-summary">
          카드를 누르면 그 8카운트로 가요 · 실제 사람 동작 {realBars}/{total}개
          {p.plan && p.plan.stats.distinctMoves > 0 ? ` · 서로 다른 구절 ${p.plan.stats.distinctMoves}개` : ''}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" className="chip" data-on={p.compare} aria-pressed={p.compare} onClick={p.onToggleCompare} title="지금 8카운트의 원본(영상 속 사람)과 만들어진 실루엣을 박마다 나란히 봐요">
            원본과 나란히
          </button>
          {p.onToggleLanes && (
            <button type="button" className="chip" data-on={p.lanes} aria-pressed={p.lanes} onClick={p.onToggleLanes} title="음원·구간·대형·패턴·상체·하체를 줄마다 나눠 보는 자세한 타임라인" data-testid="lanes-toggle">
              자세한 타임라인
            </button>
          )}
        </div>
      </div>

      <div ref={scroller} className="flex gap-2 overflow-x-auto pb-1.5" data-testid="phrase-strip">
        {p.routine.bars.map((bar, i) => {
          const bp = p.plan?.bars[i] ?? null;
          const kind = kindText(p.plan, i, p.blocked.has(i));
          const labels: RoutinePose[] = bp ? bp.slots.flatMap((s) => s.labels) : bar.upper;
          const override = p.overrides[i];
          const fixed = override?.locked === true;
          const active = p.currentBar === i;
          const color = SECTION_COLORS[bar.section];
          return (
            <div
              key={i}
              ref={(el) => {
                cardRefs.current[i] = el;
              }}
              data-testid="phrase-card"
              data-bar={i}
              data-real={kind.real}
              className={`flex w-[248px] shrink-0 flex-col gap-1.5 rounded-xl border px-3 py-2.5 transition-colors ${active ? 'border-accent bg-accent-soft/40' : 'border-line bg-surface hover:border-line2'}`}
            >
              <button type="button" onClick={() => p.onSeekBar(i)} className="flex items-center gap-2 text-left" title="이 8카운트로 이동" data-testid="phrase-seek">
                <span className="text-[15px] font-semibold tabular-nums">{i + 1}</span>
                <span className="tag !h-5 !px-1.5 bg-subtle text-muted">
                  <i style={{ background: color }} />
                  {SECTION_LABELS[bar.section].replace(/\(.*\)/, '')}
                </span>
                <span className={`tag !h-5 !px-1.5 ${kind.real ? 'bg-perfect/10 text-perfect' : 'bg-subtle text-muted'}`}>{kind.text}</span>
                {bp && ORIGIN_TEXT[bp.origin] && <span className="text-[11.5px] text-faint">{ORIGIN_TEXT[bp.origin]}</span>}
                <span className="ml-auto text-[11.5px] tabular-nums text-faint">{clock(p.countTimes[i * BAR_COUNTS] ?? 0)}</span>
              </button>
              {/* mouse convenience: the header button above is the keyboard target */}
              <div onClick={() => p.onSeekBar(i)} className="min-h-[34px] cursor-pointer text-[13px] font-medium leading-snug text-fg" title={labels.map((l) => l).join(' → ')}>
                {runLengthLabel(labels)}
              </div>
              {active && (
              <div className="flex min-h-[30px] flex-col gap-0.5 text-[11.5px] leading-tight text-faint">
                {bp ? (
                  bp.slots.map((s: PhraseSlot) => (
                    <span key={s.key} className="flex items-baseline gap-1.5" title={`${s.moveLabel} · 품질 ${s.quality.toFixed(2)}${s.weak.length ? ` · 불확실한 박 ${s.weak.length}개는 이웃 박 동작으로 채움` : ''}`}>
                      <span className="min-w-0 truncate">
                        {bp.pick.span === 4 ? `${s.offset + 1}~${s.offset + s.beats}카운트 · ` : ''}
                        {sourceText(s)}
                      </span>
                      {s.pick.flipped && <span className="shrink-0 rounded bg-subtle px-1 text-[10.5px] font-medium text-muted">반전</span>}
                      {s.level && <span className="shrink-0 rounded bg-warn-soft px-1 text-[10.5px] font-medium text-warn">레벨</span>}
                      {s.weak.length > 0 && <span className="shrink-0 rounded bg-subtle px-1 text-[10.5px] font-medium text-muted">보정 {s.weak.length}</span>}
                    </span>
                  ))
                ) : (
                  <span>{p.blocked.has(i) ? '직접 편집한 8카운트예요 · 실제 구절 대신 고른 자세를 써요' : '이 8카운트에 쓸 실제 구절이 없어 자세별 동작을 이어 붙였어요'}</span>
                )}
              </div>
              )}
              {!p.readOnly && active && (
              <div className="mt-auto flex gap-1.5">
                {!bp && p.blocked.has(i) ? (
                  <button type="button" className="btn !h-8 flex-1 !px-2 !text-[12.5px]" onClick={() => p.onRevert(i)} title="직접 고친 칸을 지우고 실제 구절로 되돌려요" data-testid="revert-direct">
                    실제 구절로
                  </button>
                ) : (
                  <button type="button" className="btn !h-8 flex-1 !px-2 !text-[12.5px]" onClick={() => p.onNext(i)} title="다음으로 어울리는 실제 동작으로 바꿔요">
                    다른 후보
                  </button>
                )}
                <button type="button" aria-pressed={fixed} className={`btn !h-8 !px-2.5 !text-[12.5px] ${fixed ? '!border-warn/40 !bg-warn-soft !text-warn' : ''}`} disabled={!bp} onClick={() => p.onToggleFix(i)} title="고정하면 ‘전체 다시 만들기’ 후에도 이 동작이 그대로 남아요">
                  {fixed ? '고정됨' : '고정'}
                </button>
                <button type="button" className="btn !h-8 !px-2.5 !text-[12.5px]" disabled={!bp} onClick={() => p.onFlip(i)} title="좌우를 뒤집어요 (영상 속 사람과 반대 방향)">
                  좌우 반전
                </button>
              </div>
              )}
            </div>
          );
        })}
      </div>

      {p.compare && <ComparePanel {...p} />}
    </section>
  );
}

function ComparePanel(p: Props) {
  const bar = Math.min(Math.max(0, p.currentBar), p.routine.bars.length - 1);
  const bp = p.plan?.bars[bar] ?? null;
  const lib = useMemo(() => (p.library ? phraseLibOf(p.library) : null), [p.library]);
  const steps = p.library?.stepsPerBeat ?? 12;
  if (!bp || !lib || !p.real) {
    return <div className="rounded-lg bg-subtle px-3 py-4 text-[12.5px] text-muted">{bar + 1}번째 8카운트는 실제 구절이 아니라 비교할 원본이 없어요.</div>;
  }
  const cells = Array.from({ length: BAR_COUNTS }, (_, c) => {
    const slot = bp.slots.find((s) => c >= s.offset && c < s.offset + s.beats)!;
    const beat = c - slot.offset;
    const cand = lib.get(slot.pick.snippetId);
    const source = cand ? snippetFrameAt(cand.source, (beat + (cand.source.snapAt ?? 0.25)) * steps) : null;
    const t = p.countTimes[bar * BAR_COUNTS + c];
    const generated = t === undefined ? null : generatedFrame(p.real!, 0, t);
    return { c, slot, source, generated, label: slot.labels[beat] };
  });
  return (
    <div className="rounded-lg bg-subtle px-3 py-2.5" data-testid="phrase-compare">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 text-[12px] font-medium text-muted">
        <span>{bar + 1}번째 8카운트 · 박마다 위는 영상 속 실제 사람, 아래는 만들어진 실루엣</span>
        {bp.slots.some((s) => s.pick.flipped) && <span className="text-faint">좌우 반전된 구절이라 아래가 위의 거울상이에요</span>}
      </div>
      <div className="grid grid-cols-8 gap-1">
        {cells.map((cell) => (
          <div key={cell.c} className="flex flex-col items-center rounded-lg border border-line bg-surface py-1">
            <span className="text-[11px] font-semibold tabular-nums text-faint">{cell.c + 1}</span>
            {cell.source ? <FrameFigure frame={cell.source} size={92} color="#9a9aa6" /> : <div style={{ height: 92 }} />}
            {cell.generated ? <FrameFigure frame={cell.generated} size={92} /> : <div style={{ height: 92 }} />}
          </div>
        ))}
      </div>
    </div>
  );
}
