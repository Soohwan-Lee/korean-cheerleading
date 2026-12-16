'use client';

/**
 * Single motion-snippet review card for `/create/library`.
 *
 * Displays the cropped video still alongside the extracted pose silhouette at the snap
 * arrival instant, with controls to relabel, approve, reject, bulk-exclude the member,
 * or clear an existing verdict.
 */

import { useState } from 'react';
import {
  ROUTINE_POSES,
  baseSnippetId,
  curatedLabel,
  snippetVerdict,
  type MotionCuration,
  type MotionMove,
  type MotionSnippet,
  type RoutinePose,
} from '@kc/shared-domain';
import { ROUTINE_POSE_LABELS } from '@kc/gen';
import { VERDICT_STYLE, arrivalTime, stillUrl, viewFraction } from '@/lib/create/review';
import { SnippetFigure } from './SnippetFigure';
import { clock } from './labels';

function StillImage({ snippet }: { snippet: MotionSnippet }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="grid aspect-square min-w-0 max-w-[176px] flex-1 place-items-center overflow-hidden rounded-[4px] bg-subtle">
      {failed ? (
        <span className="px-4 text-center text-[12px] leading-snug text-faint" title="원본 영상이 이 컴퓨터에 없거나 그 순간을 잘라내지 못했어요. 오른쪽 실루엣으로 판단해 주세요.">
          원본 장면 없음
          <span className="mt-0.5 block text-[11px]">실루엣으로 판단해 주세요</span>
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={stillUrl(snippet)} alt="" width={176} height={176} loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} />
      )}
    </div>
  );
}

export interface SnippetCardProps {
  snippet: MotionSnippet;
  move: MotionMove;
  curation: MotionCuration;
  focused: boolean;
  onFocus: (id: string) => void;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onClear: (id: string) => void;
  onRelabel: (id: string, pose: RoutinePose) => void;
  onBulk: (s: MotionSnippet) => void;
}

/** Review card rendered in the `/create/library` grid for one mined motion snippet. */
export function SnippetCard({
  snippet,
  move,
  curation,
  focused,
  onFocus,
  onApprove,
  onReject,
  onClear,
  onRelabel,
  onBulk,
}: SnippetCardProps) {
  const verdict = snippetVerdict(curation, snippet);
  const own = curation.snippets[baseSnippetId(snippet.id)];
  const byRule = !own && verdict === 'rejected';
  const relabelled = curatedLabel(curation, snippet.id);
  const shown = relabelled ?? move.pose ?? 'neutral';

  return (
    <div
      data-sid={snippet.id}
      data-focus={focused}
      onClick={() => onFocus(snippet.id)}
      className={`rounded-[4px] border p-3 transition-colors ${VERDICT_STYLE[verdict]} ${focused ? 'outline-2 outline-offset-2 outline-fg' : ''}`}
    >
      <div className="flex gap-2">
        <StillImage snippet={snippet} />
        <div className="grid aspect-square min-w-0 max-w-[176px] flex-1 place-items-center overflow-hidden rounded-[4px] bg-[#eaecf0]">
          <SnippetFigure snippet={snippet} frame={viewFraction(snippet) * (snippet.kp.length - 1)} />
        </div>
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 text-[12px]">
        <span className="font-mono text-muted">{snippet.clipId.slice(0, 11)}</span>
        <span className="font-medium text-fg">{snippet.member}</span>
        <span className="tabular-nums text-muted">{clock(arrivalTime(snippet))}</span>
        <span className="ml-auto text-faint" title="라이브러리를 만들 때 계산한 품질(0~100)이에요.">품질 {Math.round(snippet.quality * 100)}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <select
          value={shown}
          onChange={(e) => onRelabel(snippet.id, e.target.value as RoutinePose)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="field !h-8 min-w-0 flex-1 !rounded-[4px] !px-2 !text-[12.5px]"
          title="이 조각이 실제로 보여주는 동작으로 바꿔요"
        >
          {ROUTINE_POSES.map((p, i) => (
            <option key={p} value={p}>
              {i + 1}. {ROUTINE_POSE_LABELS[p]}
              {p === move.pose ? ' (자동)' : ''}
            </option>
          ))}
        </select>
        <button type="button" className="btn !h-8 !rounded-[4px] !px-2.5 !text-[12.5px] !text-right hover:!bg-subtle" onClick={(e) => (e.stopPropagation(), onApprove(snippet.id))} title="승인 (A)">
          승인
        </button>
        <button type="button" className="btn !h-8 !rounded-[4px] !px-2.5 !text-[12.5px] !text-off hover:!bg-subtle" onClick={(e) => (e.stopPropagation(), onReject(snippet.id))} title="제외 (X)">
          제외
        </button>
      </div>
      <div className="mt-2 flex min-h-5 items-center gap-2 text-[12px]">
        {verdict === 'approved' && !relabelled && <span className="font-medium text-perfect">✓ 승인됨</span>}
        {verdict === 'approved' && relabelled && <span className="font-medium text-perfect">→ {ROUTINE_POSE_LABELS[relabelled]}로 바꿈</span>}
        {verdict === 'rejected' && <span className="font-medium text-miss">{byRule ? '규칙으로 제외됨' : '제외됨'}</span>}
        {verdict === 'pending' && <span className="text-faint">검수 전</span>}
        <button type="button" className="ml-auto text-faint underline-offset-2 hover:text-fg hover:underline" onClick={(e) => (e.stopPropagation(), onBulk(snippet))} title="이 클립의 이 멤버 조각을 모든 동작에서 제외 (B)">
          이 멤버 전부 제외
        </button>
        {own && (
          <button type="button" className="text-faint underline-offset-2 hover:text-fg hover:underline" onClick={(e) => (e.stopPropagation(), onClear(snippet.id))} title="결정 취소 (U)">
            취소
          </button>
        )}
      </div>
    </div>
  );
}
