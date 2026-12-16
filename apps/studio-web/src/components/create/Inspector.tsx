'use client';

import {
  BAR_COUNTS,
  FORMATION_TEMPLATES,
  ROUTINE_PATTERNS,
  ROUTINE_POSES,
  ROUTINE_STEPS,
  type FormationTemplate,
  type Routine,
  type RoutinePattern,
  type RoutinePose,
  type RoutineStep,
} from '@kc/shared-domain';
import { FORMATION_LABELS, ROUTINE_PATTERN_LABELS, ROUTINE_POSE_LABELS, ROUTINE_STEP_LABELS, SECTION_LABELS, POSE_KINEMATICS_HINT } from './kcgen';
import { PoseGlyph } from './PoseGlyph';
import { FrameGlyph } from './FrameGlyph';
import { PATTERN_SHORT, SECTION_COLORS, STEP_SHORT, clock } from './labels';
import { locksOf, type LockMap } from '@/lib/create/edit';
import { legsText, type CountView } from '@/lib/create/phrases';

interface Selection {
  bar: number;
  count: number;
  track: 'upper' | 'lower';
}

interface Props {
  routine: Routine;
  countTimes: number[];
  locks: LockMap;
  bar: number;
  selection: Selection | null;
  currentCount: number | null;
  warnings: string[];
  onSelect: (sel: Selection | null) => void;
  onPose: (bar: number, count: number, pose: RoutinePose) => void;
  onStep: (bar: number, count: number, step: RoutineStep) => void;
  onPattern: (bar: number, pattern: RoutinePattern) => void;
  onFormation: (bar: number, formation: FormationTemplate) => void;
  onToggleCountLock: (bar: number, track: 'upper' | 'lower', count: number) => void;
  onToggleFlag: (bar: number, flag: 'pattern' | 'formation' | 'bar') => void;
  onRegenerate: (bar: number) => void;
  onSeekCount: (bar: number, count: number) => void;
  following: boolean;
  currentBar: number;
  onFollow: () => void;
  /** per count of this 8-count: the recorded person's frame when the bar is a real phrase, else null */
  views: (CountView | null)[] | null;
  /** real phrase, hand-edited ("직접 편집") or pose-table holds */
  kind: 'real' | 'direct' | 'holds';
  /** "클립 · 멤버 · 초" of the phrase(s) in this 8-count */
  source: string | null;
  onRevert: (bar: number) => void;
}

function Lock({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.2" y="7" width="9.6" height="6.6" rx="1.6" fill={on ? 'currentColor' : 'none'} fillOpacity={on ? 0.25 : 0} />
      {on ? <path d="M5.4 7V5.2a2.6 2.6 0 0 1 5.2 0V7" /> : <path d="M5.4 7V5.2a2.6 2.6 0 0 1 5-1" />}
    </svg>
  );
}

function LockButton({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} title={label} className={`grid size-6 place-items-center rounded-md transition-colors ${on ? 'bg-warn-soft text-warn' : 'text-faint hover:bg-hover hover:text-fg'}`}>
      <Lock on={on} />
    </button>
  );
}

// count cells and pickers: light paper cards, ink border for selection, floor-tape yellow for the live count
const CELL = {
  onLive: { borderColor: 'var(--color-fg)', background: 'var(--color-tape-soft)', boxShadow: 'inset 0 3px 0 var(--color-tape)' },
  on: { borderColor: 'var(--color-fg)', background: 'var(--color-subtle)' },
  live: { borderColor: 'var(--color-tape)', background: 'var(--color-tape-soft)', boxShadow: 'inset 0 3px 0 var(--color-tape)' },
  idle: { borderColor: 'var(--color-line2)', background: 'var(--color-surface)' },
} as const;
const GLYPH = { on: 'var(--color-fg)', live: 'var(--color-fg)', idle: 'var(--color-muted)' } as const;

export function Inspector(p: Props) {
  const spec = p.routine.bars[p.bar];
  const locks = locksOf(p.locks, p.bar);
  const start = p.bar * BAR_COUNTS;
  const sel = p.selection && p.selection.bar === p.bar ? p.selection : null;
  const color = SECTION_COLORS[spec.section];

  return (
    <aside className="flex min-h-0 flex-col overflow-hidden" data-testid="inspector">
      <div className="flex items-center gap-2 border-b border-line2 px-5 py-3.5">
        <span className="size-2 rounded-full" style={{ background: color }} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[14px] font-[600]">
            {p.bar + 1}번째 8카운트 <span className="font-medium text-muted">· {SECTION_LABELS[spec.section].replace(/\(.*\)/, '')}</span>
          </div>
          <div className="mt-0.5 text-[12px] text-faint">
            {clock(p.countTimes[start])} 시작{spec.motifId ? ` · 모티프 ${spec.motifId}` : ''}
          </div>
        </div>
        {!p.following && p.currentBar !== p.bar && (
          <button type="button" onClick={p.onFollow} className="btn-quiet" title="재생 위치의 8카운트를 따라가요">
            재생 위치로
          </button>
        )}
        <LockButton on={locks.bar} onClick={() => p.onToggleFlag(p.bar, 'bar')} label="이 8카운트 전체 잠금 (전체 다시 만들기에서도 유지)" />
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
        {/* 8 counts */}
        <div>
          <div className="label mb-2 flex items-center justify-between">
            <span className="rail-label">8카운트 동작</span>
            <span>칸을 누르면 동작을 바꿀 수 있어요</span>
          </div>
          {p.kind === 'real' && (
            <div className="mb-3 text-[12px] leading-snug text-muted" data-testid="bar-kind" data-kind="real">
              <span className="inline-flex items-center gap-1.5 font-[550] text-fg"><span className="size-1.5 rounded-full bg-perfect" />실제 구절</span> {p.source ? <span className="text-faint">· {p.source}</span> : null}
              <div className="mt-1 text-[12px] text-faint">영상 속 사람이 실제로 춘 8카운트예요. 칸을 고치면 고친 칸만 달라져요.</div>
            </div>
          )}
          {p.kind === 'direct' && (
            <div className="mb-3 flex items-center gap-2 text-[12px] leading-snug text-warn" data-testid="bar-kind" data-kind="direct">
              <span className="min-w-0 flex-1">
                <span className="font-semibold">직접 편집</span> <span className="text-muted">· 실제 구절 대신 고른 자세를 써요</span>
              </span>
              <button type="button" className="btn-quiet shrink-0" onClick={() => p.onRevert(p.bar)} title="이 8카운트의 직접 편집을 지우고 실제 구절로 되돌려요">
                실제 구절로
              </button>
            </div>
          )}
          <div className="grid grid-cols-8 gap-1">
            {spec.upper.map((pose, c) => {
              const count = c + 1;
              const on = sel?.count === count;
              const live = p.currentCount === count;
              const upperLocked = locks.upper.includes(count);
              const lowerLocked = locks.lower.includes(count);
              const view = p.views?.[c] ?? null;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    p.onSelect({ bar: p.bar, count, track: sel?.track ?? 'upper' });
                    p.onSeekCount(p.bar, count);
                  }}
                  className="relative flex flex-col items-center rounded-[4px] border px-0.5 pb-1 pt-1.5 transition-colors"
                  style={on && live ? CELL.onLive : on ? CELL.on : live ? CELL.live : CELL.idle}
                >
                  <span className={`font-[family-name:var(--font-num)] text-[15px] font-bold leading-none ${on || live ? 'text-fg' : 'text-faint'}`}>{count}</span>
                  {view ? <FrameGlyph frame={view.frame} size={40} color={on ? GLYPH.on : live ? GLYPH.live : GLYPH.idle} /> : <PoseGlyph pose={pose} size={40} color={on ? GLYPH.on : live ? GLYPH.live : GLYPH.idle} />}
                  <span className="mt-0.5 text-[10px] font-medium leading-none text-muted" title={view ? `${ROUTINE_POSE_LABELS[pose]}${view.weak ? ' (불확실한 박: 이웃 박 동작으로 채움)' : ''}` : undefined}>
                    {view ? legsText(view.legs) : STEP_SHORT[spec.lower[c]].slice(0, 3)}
                  </span>
                  {view?.weak && <span className="absolute left-1 top-1 size-1.5 rounded-full bg-line2" title="불확실한 박 · 이웃 박 동작" />}
                  {(upperLocked || lowerLocked) && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-warn" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* picker */}
        {sel ? (
          <div className="border-t border-line pt-3">
            <div className="mb-2.5 flex items-center gap-2">
              <div className="seg">
                {(['upper', 'lower'] as const).map((track) => (
                  <button
                    key={track}
                    type="button"
                    onClick={() => p.onSelect({ ...sel, track })}
                    aria-pressed={sel.track === track}
                  >
                    {track === 'upper' ? '상체' : '하체'}
                  </button>
                ))}
              </div>
              <span className="text-[12.5px] font-medium text-muted">{sel.count}카운트</span>
              <span className="ml-auto" />
              <LockButton
                on={locks[sel.track].includes(sel.count)}
                onClick={() => p.onToggleCountLock(p.bar, sel.track, sel.count)}
                label={`${sel.count}카운트 ${sel.track === 'upper' ? '상체' : '하체'} 잠금`}
              />
              <button type="button" className="text-[12px] font-medium text-faint hover:text-fg" onClick={() => p.onSelect(null)}>
                닫기
              </button>
            </div>
            {sel.track === 'upper' ? (
              <>
                <div className="grid grid-cols-4 gap-1.5">
                  {ROUTINE_POSES.map((pose) => {
                    const active = spec.upper[sel.count - 1] === pose;
                    return (
                      <button
                        key={pose}
                        type="button"
                        onClick={() => p.onPose(p.bar, sel.count, pose)}
                        title={POSE_KINEMATICS_HINT[pose]}
                        className={`flex flex-col items-center rounded-[4px] border px-1 pb-1.5 pt-1 transition-colors ${active ? '' : 'hover:!bg-subtle'}`}
                        style={active ? CELL.on : CELL.idle}
                      >
                        <PoseGlyph pose={pose} size={50} color={active ? GLYPH.on : 'var(--color-muted)'} />
                        <span className={`mt-0.5 text-[11px] font-medium leading-tight ${active ? 'text-fg' : 'text-muted'}`}>{ROUTINE_POSE_LABELS[pose]}</span>
                      </button>
                    );
                  })}
                </div>
                {spec.motifId && p.kind === 'holds' && <div className="mt-2 text-[12px] text-faint">같은 모티프({spec.motifId})의 다른 후렴 마디에도 함께 적용돼요.</div>}
              </>
            ) : (
              <div className="grid grid-cols-4 gap-1.5">
                {ROUTINE_STEPS.map((step) => {
                  const active = spec.lower[sel.count - 1] === step;
                  return (
                    <button
                      key={step}
                      type="button"
                      onClick={() => p.onStep(p.bar, sel.count, step)}
                      className={`rounded-[4px] border px-1 py-2.5 text-[12.5px] font-medium transition-colors ${active ? 'text-fg' : 'text-muted hover:!bg-subtle'}`}
                      style={active ? CELL.on : CELL.idle}
                    >
                      {ROUTINE_STEP_LABELS[step]}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="text-[12px] leading-relaxed text-faint">
            고친 칸은 잠겨서(노란 점) 다시 만들어도 그대로 남아요.
          </div>
        )}

        {/* pattern / formation: tucked away, most people only change moves */}
        <details className="group border-t border-line" data-testid="pattern-formation">
          <summary className="flex cursor-pointer list-none items-center justify-between py-3 text-[12.5px] text-muted hover:text-fg">
            <span>
              팀 패턴·대형 바꾸기 <span className="font-normal text-faint">· 지금 {PATTERN_SHORT[spec.pattern]} · {FORMATION_LABELS[spec.formation]}</span>
            </span>
            <svg viewBox="0 0 16 16" className="size-3.5 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m4 6 4 4 4-4" />
            </svg>
          </summary>
        <div className="space-y-3 pb-3">
          <div>
            <div className="label mb-1.5 flex items-center justify-between">
              <span className="font-medium text-muted">팀 패턴</span>
              <LockButton on={locks.pattern} onClick={() => p.onToggleFlag(p.bar, 'pattern')} label="패턴 잠금" />
            </div>
            <div className="flex flex-wrap">
              {ROUTINE_PATTERNS.map((pattern) => (
                <button key={pattern} type="button" className="btn-quiet !h-7" aria-pressed={spec.pattern === pattern} onClick={() => p.onPattern(p.bar, pattern)} title={ROUTINE_PATTERN_LABELS[pattern]}>
                  {PATTERN_SHORT[pattern]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label mb-1.5 flex items-center justify-between">
              <span className="font-medium text-muted">대형</span>
              <LockButton on={locks.formation} onClick={() => p.onToggleFlag(p.bar, 'formation')} label="대형 잠금" />
            </div>
            <div className="flex flex-wrap">
              {FORMATION_TEMPLATES.map((formation) => (
                <button key={formation} type="button" className="btn-quiet !h-7" aria-pressed={spec.formation === formation} onClick={() => p.onFormation(p.bar, formation)}>
                  {FORMATION_LABELS[formation]}
                </button>
              ))}
            </div>
          </div>
        </div>
        </details>

        {p.warnings.length > 0 && (
          <div className="border-t border-line pt-3 text-[12.5px] leading-relaxed">
            <div className="mb-1 flex items-center gap-1.5 font-[550] text-fg"><span className="size-1.5 rounded-full bg-warn" />점검 필요 {p.warnings.length}건</div>
            <ul className="space-y-0.5 text-[12px] text-muted">
              {p.warnings.slice(0, 4).map((w, i) => (
                <li key={i}>· {w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-line2 px-5 py-3">
        <button type="button" className="btn flex-1 !rounded-[4px]" onClick={() => p.onRegenerate(p.bar)} disabled={locks.bar} title="이 8카운트만 다른 동작으로 바꿔요">
          {locks.bar ? '전체 잠김' : '이 8카운트 다시 만들기'}
        </button>
      </div>
    </aside>
  );
}
