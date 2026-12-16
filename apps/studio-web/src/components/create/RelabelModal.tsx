'use client';

/**
 * Keyboard-assisted pose relabelling modal for `/create/library`.
 *
 * Opened via `R` or typing `1` (the prefix of poses 10..17); highlights pose buttons whose
 * 1-based number starts with the typed digit buffer and lets the reviewer click or finish typing.
 */

import { ROUTINE_POSES, type RoutinePose } from '@kc/shared-domain';
import { ROUTINE_POSE_LABELS } from '@kc/gen';
import { PoseGlyph } from './PoseGlyph';

export interface RelabelModalProps {
  buffer: string;
  onSelect: (pose: RoutinePose) => void;
  onClose: () => void;
}

/** Modal overlay showing all numbered poses for fast keyboard or mouse relabelling. */
export function RelabelModal({ buffer, onSelect, onClose }: RelabelModalProps) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-fg/40" onClick={onClose}>
      <div className="panel-raised w-[min(720px,92vw)] !rounded-[4px] !border-line2 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-baseline gap-2">
          <h3 className="text-[15px] font-semibold">이 조각은 어떤 동작인가요?</h3>
          <span className="text-[12px] text-muted">번호를 누르세요 (10 이상은 두 자리, 또는 Enter) · Esc 닫기</span>
          <span className="ml-auto font-mono text-[15px] font-semibold text-fg">{buffer || '_'}</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
          {ROUTINE_POSES.map((p, i) => {
            const hit = buffer !== '' && String(i + 1).startsWith(buffer);
            return (
              <button
                key={p}
                type="button"
                className="flex items-center gap-2 rounded-[4px] border border-line2 bg-surface px-2 py-1.5 text-left hover:bg-subtle data-[hit=true]:bg-tape-soft"
                data-hit={hit}
                style={hit ? { borderColor: 'var(--color-fg)' } : undefined}
                onClick={() => onSelect(p)}
              >
                <PoseGlyph pose={p} size={30} color="var(--color-muted)" />
                <span className="min-w-0">
                  <span className="block font-mono text-[11px] text-faint">{i + 1}</span>
                  <span className="block truncate text-[12.5px] font-medium">{ROUTINE_POSE_LABELS[p]}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
