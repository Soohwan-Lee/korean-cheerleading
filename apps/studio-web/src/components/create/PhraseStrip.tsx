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
  /** waveform peaks per quarter-count (32 per 8-count) */
  peaks?: number[] | null;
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

const CLIP_W = 152;

/** Mini waveform of one 8-count (peaks are per quarter-count, 32 per 8-count). */
function clipWave(peaks: number[] | null | undefined, bar: number): string | null {
  if (!peaks || peaks.length === 0) return null;
  const n = BAR_COUNTS * 4;
  const w = CLIP_W / n;
  let d = '';
  for (let k = 0; k < n; k++) {
    const v = peaks[Math.min(peaks.length - 1, bar * n + k)] ?? 0;
    const h = Math.max(1, v * 14);
    d += `M${(k * w + 0.5).toFixed(1)},${(16 - h).toFixed(1)}h${(w - 1).toFixed(1)}v${h.toFixed(1)}h${(-(w - 1)).toFixed(1)}z`;
  }
  return d;
}

/**
 * The sequencer: the song as one row of 8-count clips (section colour, the poses in words, the song's waveform),
 * with the selected clip's source and actions on one line under it.
 */
export function PhraseStrip(p: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  // keep the clip that is playing in view
  useEffect(() => {
    const box = scroller.current;
    const el = cardRefs.current[p.currentBar];
    if (!box || !el) return;
    const left = el.offsetLeft;
    if (left < box.scrollLeft + 8 || left + el.offsetWidth > box.scrollLeft + box.clientWidth - 8) {
      box.scrollTo({ left: Math.max(0, left - 48), behavior: 'smooth' });
    }
  }, [p.currentBar]);

  const realBars = p.plan ? p.plan.stats.phrase8Bars + p.plan.stats.phrase4Bars : 0;
  const total = p.routine.bars.length;
  const cur = Math.min(Math.max(0, p.currentBar), total - 1);
  const bp = p.plan?.bars[cur] ?? null;
  const fixed = p.overrides[cur]?.locked === true;
  const curKind = kindText(p.plan, cur, p.blocked.has(cur));

  return (
    <section className="flex flex-col" aria-label="8카운트별 실제 동작">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2 pt-3">
        <h2 className="rail-label">8카운트</h2>
        <span className="text-[12px] tabular-nums text-faint" data-testid="phrase-summary">
          실제 사람 동작 {realBars}/{total}
          {p.plan && p.plan.stats.distinctMoves > 0 ? ` · 서로 다른 구절 ${p.plan.stats.distinctMoves}개` : ''}
        </span>
        <div className="ml-auto flex items-center">
          <button type="button" className="btn-quiet" aria-pressed={p.compare} onClick={p.onToggleCompare} title="지금 8카운트의 원본(영상 속 사람)과 만들어진 동작을 박마다 나란히 봐요">
            원본과 나란히
          </button>
          {p.onToggleLanes && (
            <button type="button" className="btn-quiet" aria-pressed={p.lanes} onClick={p.onToggleLanes} title="음원·구간·대형·패턴·상체·하체를 줄마다 나눠 보는 자세한 타임라인" data-testid="lanes-toggle">
              자세한 타임라인
            </button>
          )}
        </div>
      </div>

      <div ref={scroller} className="relative flex overflow-x-auto px-4 pb-3" data-testid="phrase-strip">
        {p.routine.bars.map((bar, i) => {
          const bpi = p.plan?.bars[i] ?? null;
          const kind = kindText(p.plan, i, p.blocked.has(i));
          const labels: RoutinePose[] = bpi ? bpi.slots.flatMap((sl) => sl.labels) : bar.upper;
          const isFixed = p.overrides[i]?.locked === true;
          const active = cur === i;
          const color = SECTION_COLORS[bar.section];
          const wave = clipWave(p.peaks, i);
          const sectionStart = i === 0 || p.routine.bars[i - 1].section !== bar.section;
          return (
            <div
              key={i}
              ref={(el) => {
                cardRefs.current[i] = el;
              }}
              data-testid="phrase-card"
              data-bar={i}
              data-real={kind.real}
              onClick={() => p.onSeekBar(i)}
              className={`group relative flex shrink-0 cursor-pointer flex-col border-y border-r border-line2 pt-2.5 transition-colors duration-100 first:rounded-l-[4px] first:border-l last:rounded-r-[4px] ${active ? 'bg-tape-soft' : 'bg-surface hover:bg-subtle'}`}
              style={{ width: CLIP_W }}
            >
              <span className="absolute inset-x-0 top-0" style={{ height: active ? 4 : 3, background: active ? 'var(--color-tape)' : color }} />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  p.onSeekBar(i);
                }}
                className="flex items-baseline gap-1.5 px-2.5 text-left"
                title="이 8카운트로 이동"
                data-testid="phrase-seek"
              >
                <span className={`font-[family-name:var(--font-num)] text-[18px] font-bold leading-none ${active ? 'text-fg' : 'text-muted'}`}>{i + 1}</span>
                {sectionStart && <span className="truncate text-[11px] text-faint">{SECTION_LABELS[bar.section].replace(/\(.*\)/, '')}</span>}
                <span className="ml-auto text-[10.5px] tabular-nums text-faint">{clock(p.countTimes[i * BAR_COUNTS] ?? 0)}</span>
              </button>
              <div className={`mt-1 line-clamp-2 min-h-[32px] px-2.5 text-[12px] leading-[16px] ${active ? 'text-fg' : 'text-muted'}`} title={labels.join(' → ')}>
                {runLengthLabel(labels)}
              </div>
              <div className="relative mt-1">
                {wave ? (
                  <svg width={CLIP_W} height={18} className="block" aria-hidden>
                    <path d={wave} style={{ fill: active ? 'var(--color-fg)' : 'var(--color-line2)' }} />
                  </svg>
                ) : (
                  <div style={{ height: 18 }} />
                )}
                <span className="absolute bottom-1 right-2 flex items-center gap-1 text-[10px] text-faint">
                  {isFixed && <span className="size-1.5 rounded-full bg-warn" title="고정됨" />}
                  {kind.real ? (bpi?.pick.span === 8 ? '' : '4+4') : p.blocked.has(i) ? '직접' : '조합'}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* the selected 8-count: where its motion comes from and what you can do with it */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line2 bg-surface px-4 py-2" data-testid="phrase-detail">
        <span className="text-[13px] font-[600] tabular-nums">{cur + 1}번째</span>
        <span className="flex items-center gap-1.5 text-[12px] text-muted">
          <span className="size-1.5 rounded-full" style={{ background: curKind.real ? 'var(--color-perfect)' : 'var(--color-faint)' }} />
          {curKind.text}
          {bp && ORIGIN_TEXT[bp.origin] ? ` · ${ORIGIN_TEXT[bp.origin]}` : ''}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-faint">
          {bp
            ? bp.slots
                .map((sl: PhraseSlot) => `${bp.pick.span === 4 ? `${sl.offset + 1}~${sl.offset + sl.beats} · ` : ''}${sourceText(sl)}${sl.pick.flipped ? ' · 반전' : ''}${sl.level ? ' · 레벨' : ''}`)
                .join('   ')
            : p.blocked.has(cur)
              ? '직접 고른 자세를 써요'
              : '쓸 실제 구절이 없어 자세별 동작을 이어 붙였어요'}
        </span>
        {!p.readOnly && (
          <div className="flex items-center">
            {!bp && p.blocked.has(cur) ? (
              <button type="button" className="btn-quiet" onClick={() => p.onRevert(cur)} title="직접 고친 칸을 지우고 실제 구절로 되돌려요" data-testid="revert-direct">
                실제 구절로
              </button>
            ) : (
              <button type="button" className="btn-quiet" onClick={() => p.onNext(cur)} title="다음으로 어울리는 실제 동작으로 바꿔요">
                다른 후보
              </button>
            )}
            <button type="button" className="btn-quiet" aria-pressed={fixed} disabled={!bp} onClick={() => p.onToggleFix(cur)} title="고정하면 ‘다른 안무 만들기’ 후에도 이 동작이 그대로 남아요">
              {fixed ? '고정됨' : '고정'}
            </button>
            <button type="button" className="btn-quiet" disabled={!bp} onClick={() => p.onFlip(cur)} title="좌우를 뒤집어요 (영상 속 사람과 반대 방향)">
              좌우 반전
            </button>
          </div>
        )}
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
    return <div className="border-t border-line px-4 py-4 text-[12.5px] text-muted">{bar + 1}번째 8카운트는 실제 구절이 아니라 비교할 원본이 없어요.</div>;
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
    <div className="border-t border-line2 bg-surface px-4 py-3" data-testid="phrase-compare">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 text-[12px] font-medium text-muted">
        <span>{bar + 1}번째 8카운트 · 위는 영상 속 실제 사람, 아래는 만들어진 동작</span>
        {bp.slots.some((s) => s.pick.flipped) && <span className="text-faint">좌우 반전된 구절이라 아래가 위의 거울상이에요</span>}
      </div>
      <div className="grid grid-cols-8 gap-px overflow-hidden rounded-[4px] border border-line2 bg-line2">
        {cells.map((cell) => (
          <div key={cell.c} className="flex flex-col items-center bg-surface py-1">
            <span className="font-[family-name:var(--font-num)] text-[14px] font-bold text-faint">{cell.c + 1}</span>
            {cell.source ? <FrameFigure frame={cell.source} size={92} /> : <div style={{ height: 92 }} />}
            {cell.generated ? <FrameFigure frame={cell.generated} size={92} /> : <div style={{ height: 92 }} />}
          </div>
        ))}
      </div>
    </div>
  );
}
