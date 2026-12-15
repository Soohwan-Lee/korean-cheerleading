'use client';

import { useState } from 'react';
import type { IdsV1 } from '@kc/shared-domain';
import { isTracklet, memberName } from '@/lib/analysis/ids';
import type { AnalysisModel } from '@/lib/analysis/model';
import type { OverlayPerson } from '@/lib/overlay/draw';

interface Props {
  model: AnalysisModel;
  ids: IdsV1;
  person: OverlayPerson;
  x: number;
  y: number;
  bounds: { w: number; h: number };
  onMerge: (rawId: string, memberId: string) => void;
  onRename: (memberId: string, name: string) => void;
  onExclude: (rawId: string, excluded: boolean) => void;
  onSplit: (id: string) => void;
  onClose: () => void;
}

/** Popover for fixing identities: assign a tracklet to a member, rename, exclude, or split an ID swap. */
export function IdEditor({ model, ids, person, x, y, bounds, onMerge, onRename, onExclude, onSplit, onClose }: Props) {
  const member = model.memberById.get(person.id);
  const [name, setName] = useState(member ? memberName(member, ids) : '');
  const W = 280;
  const left = Math.max(8, Math.min(bounds.w - W - 8, x + 14));
  const top = Math.max(8, Math.min(bounds.h - 330, y - 20));
  return (
    <div data-stage-ui className="panel-raised animate-pop absolute z-30 p-4" style={{ left, top, width: W }} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-start justify-between">
        <div>
          <div className="label">사람 번호 고치기</div>
          <div className="mt-1 flex items-center gap-2 text-[15px] font-semibold">
            {member && <span className="size-2.5 rounded-full" style={{ background: member.color }} />}
            {member ? memberName(member, ids) : `${person.rawId} · 미배정`}
          </div>
        </div>
        <button type="button" onClick={onClose} className="grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" aria-label="닫기">
          <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
            <path d="m4 4 8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>

      <div className="mt-4 space-y-3">
        <label className="block">
          <span className="mb-1 block text-[12px] font-medium text-muted">{isTracklet(person.rawId) && !member ? '어느 멤버인가요?' : '다른 멤버와 합치기'}</span>
          <select
            className="field w-full"
            value=""
            onChange={(e) => e.target.value && onMerge(person.rawId, e.target.value)}
          >
            <option value="">멤버 선택…</option>
            {model.members.filter((m) => m.id !== person.id).map((m) => (
              <option key={m.id} value={m.id}>{memberName(m, ids)}</option>
            ))}
          </select>
        </label>

        {member && (
          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-muted">이름 바꾸기</span>
            <div className="flex gap-1.5">
              <input className="field min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') onRename(member.id, name); }} placeholder="예: 지민" />
              <button type="button" className="btn !h-9 !px-3" onClick={() => onRename(member.id, name)}>저장</button>
            </div>
          </label>
        )}

        <div className="flex flex-col gap-1.5 pt-1">
          <button type="button" className="btn !justify-start" onClick={() => onExclude(person.rawId, !person.excluded)}>
            {person.excluded ? '다시 단원으로 포함' : '단원 아님 (관객·스태프 제외)'}
          </button>
          {member && (
            <button type="button" className="btn !justify-start" onClick={() => onSplit(person.id)} title="두 사람의 번호가 바뀐 시점부터 다른 사람으로 나눕니다">
              이 시점부터 다른 사람으로 분리
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
