'use client';

/**
 * Left navigation sidebar for `/create/library`.
 *
 * Lists every non-empty motion move with its pose glyph and review completion count,
 * followed by active clip/member exclusion rules that can be removed inline.
 */

import type { CurationRule, MotionMove } from '@kc/shared-domain';
import { ROUTINE_POSE_LABELS } from '@kc/gen';
import { PoseGlyph } from './PoseGlyph';

interface MoveProgress {
  total: number;
  approved: number;
  rejected: number;
}

export interface ReviewSidebarProps {
  moveList: readonly MotionMove[];
  moveId: string | null;
  progress: ReadonlyMap<string, MoveProgress>;
  rules: readonly CurationRule[];
  onSelectMove: (id: string) => void;
  onRemoveRule: (index: number) => void;
}

/** Sticky move-selector rail and exclusion-rule list shown alongside the snippet grid. */
export function ReviewSidebar({
  moveList,
  moveId,
  progress,
  rules,
  onSelectMove,
  onRemoveRule,
}: ReviewSidebarProps) {
  return (
    <aside className="w-full shrink-0 space-y-3 lg:sticky lg:top-16 lg:w-[230px]">
      <nav className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:block lg:max-h-[calc(100dvh-220px)] lg:overflow-y-auto lg:px-0 lg:pb-0" aria-label="동작 목록">
        {moveList.map((m) => {
          const p = progress.get(m.id);
          const on = m.id === moveId;
          const done = p ? p.approved + p.rejected : 0;
          return (
            <button
              key={m.id}
              type="button"
              data-on={on}
              onClick={() => onSelectMove(m.id)}
              className="flex shrink-0 items-center gap-2.5 rounded-[4px] px-2 py-1.5 text-left transition-colors hover:bg-subtle data-[on=true]:bg-subtle lg:w-full"
            >
              {m.pose && <PoseGlyph pose={m.pose} size={28} color={on ? 'var(--color-fg)' : 'var(--color-faint)'} />}
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[13px] font-medium ${on ? 'text-fg' : 'text-muted'}`}>{m.pose ? ROUTINE_POSE_LABELS[m.pose] : m.label}</span>
                <span className="block text-[11.5px] tabular-nums text-faint">
                  {done}/{p?.total ?? m.snippets.length} 검수
                </span>
              </span>
              {p && p.total > 0 && done === p.total && <span className="text-[12px] text-perfect">✓</span>}
            </button>
          );
        })}
      </nav>
      {rules.length > 0 && (
        <div className="border-t border-line px-2 pt-3">
          <div className="label mb-1.5">제외 규칙</div>
          <ul className="space-y-1">
            {rules.map((r, i) => (
              <li key={`${r.clipId}:${r.type === 'exclude-member' ? r.member : '*'}`} className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <span className="min-w-0 flex-1 truncate font-mono">
                  {r.clipId.slice(0, 11)} · {r.type === 'exclude-member' ? r.member : '전체'}
                </span>
                <button type="button" className="text-faint underline-offset-2 hover:text-fg hover:underline" onClick={() => onRemoveRule(i)}>
                  해제
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
