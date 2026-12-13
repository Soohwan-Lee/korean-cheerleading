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
    <button type="button" onClick={onClick} aria-pressed={on} title={label} className={`grid size-6 place-items-center rounded-md transition-colors ${on ? 'bg-great/20 text-great' : 'text-faint hover:bg-white/8 hover:text-fg'}`}>
      <Lock on={on} />
    </button>
  );
}

export function Inspector(p: Props) {
  const spec = p.routine.bars[p.bar];
  const locks = locksOf(p.locks, p.bar);
  const start = p.bar * BAR_COUNTS;
  const sel = p.selection && p.selection.bar === p.bar ? p.selection : null;
  const color = SECTION_COLORS[spec.section];

  return (
    <aside className="panel flex min-h-0 flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <span className="size-2.5 rounded-full" style={{ background: color }} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[14px] font-bold">
            {p.bar + 1}번째 8카운트 <span className="font-medium text-muted">· {SECTION_LABELS[spec.section].replace(/\(.*\)/, '')}</span>
          </div>
          <div className="text-[11.5px] text-faint">
            {clock(p.countTimes[start])} 시작{spec.motifId ? ` · 모티프 ${spec.motifId}` : ''}
          </div>
        </div>
        {!p.following && p.currentBar !== p.bar && (
          <button type="button" onClick={p.onFollow} className="chip h-7 px-2.5 text-[11.5px]" title="재생 위치의 8카운트를 따라가요">
            재생 위치로
          </button>
        )}
        <LockButton on={locks.bar} onClick={() => p.onToggleFlag(p.bar, 'bar')} label="이 8카운트 전체 잠금 (전체 다시 만들기에서도 유지)" />
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {/* 8 counts */}
        <div>
          <div className="eyebrow mb-2 flex items-center justify-between">
            <span>8카운트 동작</span>
            <span className="font-medium normal-case tracking-normal text-faint">칸을 눌러 편집 · 노란 점 = 잠김</span>
          </div>
          {p.kind === 'real' && (
            <div className="mb-2 rounded-lg bg-good/10 px-2.5 py-1.5 text-[11.5px] leading-snug text-good" data-testid="bar-kind" data-kind="real">
              <span className="font-bold">실제 구절</span> {p.source ? <span className="text-good/80">· {p.source}</span> : null}
              <div className="mt-0.5 text-[11px] text-muted">칸을 고치면 이 8카운트가 <b className="text-fg">직접 편집</b>으로 바뀌어요. 지금 모양을 그대로 복사한 뒤 고친 칸만 달라져요.</div>
            </div>
          )}
          {p.kind === 'direct' && (
            <div className="mb-2 flex items-center gap-2 rounded-lg bg-great/10 px-2.5 py-1.5 text-[11.5px] leading-snug text-great" data-testid="bar-kind" data-kind="direct">
              <span className="min-w-0 flex-1">
                <span className="font-bold">직접 편집</span> <span className="text-muted">· 실제 구절 대신 고른 자세를 써요</span>
              </span>
              <button type="button" className="chip h-6 shrink-0 px-2 text-[11px]" onClick={() => p.onRevert(p.bar)} title="이 8카운트의 직접 편집을 지우고 실제 구절로 되돌려요">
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
                  className="relative flex flex-col items-center rounded-lg border px-0.5 pb-1 pt-1.5 transition-colors"
                  style={{
                    borderColor: on ? '#7c83ff' : 'rgba(255,255,255,0.07)',
                    background: on ? 'rgba(124,131,255,0.16)' : live ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.025)',
                  }}
                >
                  <span className={`text-[10px] font-bold ${live ? 'text-fg' : 'text-faint'}`}>{count}</span>
                  {view ? <FrameGlyph frame={view.frame} size={40} color={on || live ? '#ffffff' : '#aab0c0'} /> : <PoseGlyph pose={pose} size={40} color={on || live ? '#ffffff' : '#aab0c0'} />}
                  <span className="mt-0.5 text-[9.5px] font-semibold leading-none text-muted" title={view ? `${ROUTINE_POSE_LABELS[pose]}${view.weak ? ' (불확실한 박: 이웃 박 동작으로 채움)' : ''}` : undefined}>
                    {view ? legsText(view.legs) : STEP_SHORT[spec.lower[c]].slice(0, 3)}
                  </span>
                  {view?.weak && <span className="absolute left-1 top-1 size-1.5 rounded-full bg-white/35" title="불확실한 박 · 이웃 박 동작" />}
                  {(upperLocked || lowerLocked) && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-great" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* picker */}
        {sel ? (
          <div className="rounded-xl border border-line2 bg-raised p-3">
            <div className="mb-2.5 flex items-center gap-2">
              <div className="flex rounded-lg bg-black/25 p-0.5 text-[12px] font-semibold">
                {(['upper', 'lower'] as const).map((track) => (
                  <button
                    key={track}
                    type="button"
                    onClick={() => p.onSelect({ ...sel, track })}
                    className={`rounded-md px-2.5 py-1 transition-colors ${sel.track === track ? 'bg-accent text-[#0b0c14]' : 'text-muted hover:text-fg'}`}
                  >
                    {track === 'upper' ? '상체' : '하체'}
                  </button>
                ))}
              </div>
              <span className="text-[12.5px] font-semibold text-muted">{sel.count}카운트</span>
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
                        className="flex flex-col items-center rounded-lg border px-1 pb-1.5 pt-1 transition-colors hover:bg-white/8"
                        style={{
                          borderColor: active ? '#7c83ff' : 'rgba(255,255,255,0.07)',
                          background: active ? 'rgba(124,131,255,0.2)' : 'rgba(255,255,255,0.02)',
                        }}
                      >
                        <PoseGlyph pose={pose} size={50} color={active ? '#ffffff' : '#b3b9c8'} />
                        <span className={`mt-0.5 text-[10.5px] font-semibold leading-tight ${active ? 'text-fg' : 'text-muted'}`}>{ROUTINE_POSE_LABELS[pose]}</span>
                      </button>
                    );
                  })}
                </div>
                {spec.motifId && p.kind === 'holds' && <div className="mt-2 text-[11.5px] text-faint">같은 모티프({spec.motifId})의 다른 후렴 마디에도 함께 적용돼요.</div>}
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
                      className="rounded-lg border px-1 py-2.5 text-[12px] font-semibold transition-colors hover:bg-white/8"
                      style={{
                        borderColor: active ? '#7c83ff' : 'rgba(255,255,255,0.07)',
                        background: active ? 'rgba(124,131,255,0.2)' : 'rgba(255,255,255,0.02)',
                        color: active ? '#fff' : '#9aa1b2',
                      }}
                    >
                      {ROUTINE_STEP_LABELS[step]}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-line2 px-3 py-3 text-[12.5px] leading-relaxed text-faint">
            위 카운트 칸이나 타임라인의 동작을 눌러 포즈를 바꿔보세요. 직접 고친 칸은 잠겨서 다시 만들기에서도 그대로 남아요.
          </div>
        )}

        {/* pattern / formation */}
        <div className="space-y-3">
          <div>
            <div className="eyebrow mb-1.5 flex items-center justify-between">
              <span>팀 패턴</span>
              <LockButton on={locks.pattern} onClick={() => p.onToggleFlag(p.bar, 'pattern')} label="패턴 잠금" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ROUTINE_PATTERNS.map((pattern) => (
                <button key={pattern} type="button" className="chip" data-on={spec.pattern === pattern} onClick={() => p.onPattern(p.bar, pattern)} title={ROUTINE_PATTERN_LABELS[pattern]}>
                  {PATTERN_SHORT[pattern]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="eyebrow mb-1.5 flex items-center justify-between">
              <span>대형</span>
              <LockButton on={locks.formation} onClick={() => p.onToggleFlag(p.bar, 'formation')} label="대형 잠금" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FORMATION_TEMPLATES.map((formation) => (
                <button key={formation} type="button" className="chip" data-on={spec.formation === formation} onClick={() => p.onFormation(p.bar, formation)}>
                  {FORMATION_LABELS[formation]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {p.warnings.length > 0 && (
          <div className="rounded-xl border border-good/30 bg-good/8 p-3 text-[12px] leading-relaxed text-good">
            <div className="mb-1 font-bold">점검 필요 {p.warnings.length}건</div>
            <ul className="space-y-0.5 text-[11.5px] text-good/90">
              {p.warnings.slice(0, 4).map((w, i) => (
                <li key={i}>· {w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-line p-3">
        <button type="button" className="btn btn-primary flex-1" onClick={() => p.onRegenerate(p.bar)} disabled={locks.bar}>
          {locks.bar ? '전체 잠김' : '이 8카운트 다시 만들기'}
        </button>
      </div>
    </aside>
  );
}
