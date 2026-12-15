'use client';

import { useEffect, useRef, useState } from 'react';
import { KeyHints, type ToggleState } from './Transport';

export interface ViewState {
  /** show every metric (current section, sub-scores, formation, reference compare, detailed timeline) */
  detail: boolean;
  /** larger score and practice list for a projected screen during practice */
  big: boolean;
}

type Row = { label: string; hint: string; on: boolean; onClick: () => void; testId?: string };

/** How many settings differ from the defaults (shown as a badge on the 도구 button). */
export function changedCount(t: ToggleState, v: ViewState): number {
  return [t.slow, t.loop, t.metronome, t.editor, t.memberColor, !t.skeleton, !t.labels, !t.fx, v.detail, v.big].filter(Boolean).length;
}

/** All advanced player settings behind one "도구" button; nothing here is needed to watch the result. */
export function ToolsMenu({
  toggles,
  view,
  onToggle,
  onView,
  onCalibrate,
}: {
  toggles: ToggleState;
  view: ViewState;
  onToggle: <K extends keyof ToggleState>(key: K) => void;
  onView: (next: ViewState) => void;
  /** start "무대 바닥 맞추기"; absent when there is no video */
  onCalibrate?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const t = (key: keyof ToggleState, label: string, hint: string): Row => ({ label, hint, on: toggles[key], onClick: () => onToggle(key), testId: `tool-${key}` });
  const groups: { title: string; rows: Row[] }[] = [
    {
      title: '보기',
      rows: [
        { label: '자세히 보기', hint: '구간, 팔·다리·박자, 대형, 기준 안무 비교까지 보여줘요', on: view.detail, onClick: () => onView({ ...view, detail: !view.detail }), testId: 'tool-detail' },
        { label: '큰 글씨', hint: '연습실 화면에 띄울 때 크게 보여줘요', on: view.big, onClick: () => onView({ ...view, big: !view.big }), testId: 'tool-big' },
      ],
    },
    {
      title: '재생',
      rows: [t('slow', '0.5배속', '절반 속도로 재생해요'), t('loop', '8카운트 반복', '지금 8카운트를 계속 반복해요'), t('metronome', '박자 소리', '분석된 박자에 맞춰 딸깍 소리를 내요')],
    },
    {
      title: '영상 위에 표시',
      rows: [
        t('skeleton', '관절 선', '분석한 관절(뼈대)을 선으로 그려요'),
        t('labels', '이름·점수', '사람 머리 위에 이름과 점수를 보여줘요'),
        t('fx', '바닥 효과', '발밑에 판정 색 원을 그려요'),
        t('memberColor', '멤버 색상', '판정 색 대신 멤버마다 다른 색으로 그려요'),
      ],
    },
  ];

  const badge = changedCount(toggles, view);
  return (
    <div ref={ref} className="relative">
      <button type="button" className="btn !h-8 !px-3 !text-[13px]" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((v) => !v)} data-testid="tools">
        <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          <path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6" />
          <circle cx="10" cy="4.5" r="1.5" />
          <circle cx="6" cy="11.5" r="1.5" />
        </svg>
        도구
        {badge > 0 && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-semibold tabular-nums text-white">{badge}</span>}
      </button>
      {open && (
        <div className="panel-raised animate-pop absolute right-0 top-full z-40 mt-2 flex max-h-[calc(100dvh-120px)] w-[320px] flex-col overflow-hidden max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:mt-0 max-sm:w-auto" role="menu" aria-label="도구">
          <div className="overflow-y-auto py-1.5">
            {groups.map((g) => (
              <div key={g.title} className="px-1.5 py-1">
                <div className="px-2.5 pb-1 pt-1.5 text-[11.5px] font-semibold text-faint">{g.title}</div>
                {g.rows.map((r) => (
                  <button key={r.label} type="button" role="switch" aria-checked={r.on} onClick={r.onClick} className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-subtle" data-testid={r.testId}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-fg">{r.label}</span>
                      <span className="block text-[11.5px] leading-snug text-faint">{r.hint}</span>
                    </span>
                    <span className="switch" aria-hidden />
                  </button>
                ))}
              </div>
            ))}
            <div className="px-1.5 py-1">
              <div className="px-2.5 pb-1 pt-1.5 text-[11.5px] font-semibold text-faint">고치기</div>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-subtle"
                onClick={() => {
                  onToggle('editor');
                  setOpen(false);
                }}
                data-testid="tool-editor"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-fg">{toggles.editor ? '사람 번호 고치기 끝내기' : '사람 번호 고치기'}</span>
                  <span className="block text-[11.5px] leading-snug text-faint">영상 속 사람을 눌러 바뀐 번호를 바로잡거나 빼요</span>
                </span>
              </button>
              {onCalibrate && (
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-subtle"
                  onClick={() => {
                    onCalibrate();
                    setOpen(false);
                  }}
                  data-testid="tool-calibrate"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium text-fg">무대 바닥 맞추기</span>
                    <span className="block text-[11.5px] leading-snug text-faint">바닥 네 모서리를 찍어 대형·동선 점수를 정확하게 해요</span>
                  </span>
                </button>
              )}
            </div>
          </div>
          <div className="hidden border-t border-line px-4 py-2.5 sm:block">
            <KeyHints />
          </div>
        </div>
      )}
    </div>
  );
}
