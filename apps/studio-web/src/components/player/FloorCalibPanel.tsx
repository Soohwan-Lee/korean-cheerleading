'use client';

import { useEffect, useState } from 'react';
import type { FloorCalibration } from '@kc/shared-domain';
import { floorProblem, floorSize, floorState, STAGE_MAX, STAGE_MIN, type Pt } from '@/lib/analysis/floor-calib';

interface Props {
  floor: FloorCalibration | null;
  points: Pt[];
  stageW: number;
  stageD: number;
  /** raw text of the two inputs, so half-typed numbers are not rewritten */
  wText: string;
  dText: string;
  running: boolean;
  startedAt: number | null;
  onSize: (field: 'w' | 'd', text: string) => void;
  onUndoPoint: () => void;
  onClear: () => void;
  onApply: () => void;
  onCancel: () => void;
  onAuto: () => void;
}

function Field({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId: string }) {
  return (
    <label className="flex flex-1 items-center gap-2 rounded-xl border border-line2 bg-black/30 px-3 py-2 text-[12.5px]">
      <span className="shrink-0 text-muted">{label}</span>
      <input
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-w-0 bg-transparent text-right font-semibold tabular-nums outline-none"
        data-testid={testId}
      />
      <span className="shrink-0 text-faint">m</span>
    </label>
  );
}

/** Side panel of the "무대 바닥 맞추기" mode: how to, real size of the clicked rectangle, apply / cancel. */
export function FloorCalibPanel({ floor, points, stageW, stageD, wText, dText, running, startedAt, onSize, onUndoPoint, onClear, onApply, onCancel, onAuto }: Props) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [running]);
  const seconds = startedAt ? Math.max(0, Math.round((Date.now() - startedAt) / 1000)) : 0;
  const problem = points.length === 4 ? floorProblem({ points, stageW, stageD }) : points.length === 0 ? null : '바닥 모서리 4점을 모두 찍어 주세요.';
  const textProblem = !Number.isFinite(stageW) || !Number.isFinite(stageD) ? `가로·세로를 ${STAGE_MIN}~${STAGE_MAX}m 사이 숫자로 적어 주세요.` : null;
  const blocked = points.length !== 4 || !!problem || !!textProblem;
  const state = floorState(floor);
  const current = state === 'calibrated' && floor ? floorSize(floor) : null;
  return (
    <section className="panel border-l-2 border-l-[#F5C84B] p-3.5" data-testid="floor-panel">
      <div className="text-[13px] font-bold">무대 바닥 맞추기</div>
      <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[12.5px] leading-relaxed text-muted">
        <li>영상을 멈추고, 바닥 위 사각형의 네 모서리를 눌러 주세요. 무대 모서리나 테이프·바닥 무늬 모서리도 좋아요. 확대경으로 정확히 맞춰요.</li>
        <li>찍은 사각형의 실제 크기를 적어 주세요. 가로는 관객석 쪽(아래) 변이에요.</li>
        <li>격자가 바닥에 평평하게 놓였는지 보고 적용하세요.</li>
      </ol>
      <div className="mt-3 flex gap-2">
        <Field label="가로" value={wText} onChange={(v) => onSize('w', v)} testId="floor-w" />
        <Field label="세로(깊이)" value={dText} onChange={(v) => onSize('d', v)} testId="floor-d" />
      </div>
      <div className="mt-2 text-[12px] text-faint">
        {current ? `지금 보정: 가로 ${current.w.toFixed(1)}m × 세로 ${current.d.toFixed(1)}m` : state === 'approximate' ? '지금은 발 위치로 대략 추정한 바닥이에요 (거리가 정확하지 않아요).' : '아직 바닥 정보가 없어요.'}
      </div>
      {(problem || textProblem) && points.length > 0 && (
        <p className="mt-2 text-[12.5px] leading-relaxed text-[#F5C84B]" role="status" data-testid="floor-problem">{textProblem ?? problem}</p>
      )}
      {running && <p className="mt-2 text-[12.5px] text-muted" data-testid="floor-running">바닥을 반영해서 점수를 다시 계산하는 중이에요… {seconds}초</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary !h-8 !px-3 !text-[12.5px] disabled:opacity-50" disabled={blocked || running} onClick={onApply} data-testid="floor-apply">
          적용하고 다시 계산
        </button>
        <button type="button" className="btn !h-8 !px-3 !text-[12.5px] disabled:opacity-50" disabled={points.length === 0 || running} onClick={onUndoPoint} data-testid="floor-undo">
          마지막 점 지우기
        </button>
        <button type="button" className="btn !h-8 !px-3 !text-[12.5px] disabled:opacity-50" disabled={points.length === 0 || running} onClick={onClear}>
          처음부터
        </button>
        <button type="button" className="btn !h-8 !px-3 !text-[12.5px]" onClick={onCancel} data-testid="floor-cancel">
          닫기
        </button>
      </div>
      {state === 'calibrated' && (
        <button type="button" className="mt-2.5 text-[12px] font-semibold text-accent hover:underline disabled:opacity-50" disabled={running} onClick={onAuto} data-testid="floor-auto">
          보정 지우고 자동 추정으로 되돌리기
        </button>
      )}
    </section>
  );
}
