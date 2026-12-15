'use client';

import { useEffect, useRef, useState } from 'react';
import type { AnalysisV3 } from '@kc/shared-domain';
import { sameSongClips } from '@/lib/analysis/ref-library';
import type { ReferenceApi } from './useReference';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const num = (v: number | null, nd = 1) => (v === null ? '–' : v.toFixed(nd));

function offsetText(delta: number): string {
  if (delta === 0) return '같은 위치';
  const n = Math.abs(delta);
  const bars = Math.floor(n / 8);
  const rest = n % 8;
  // 106 counts is hard to picture; "8카운트 13개 + 2카운트" is how a club counts it
  const human = bars > 0 ? `8카운트 ${bars}개${rest ? ` + ${rest}카운트` : ''}` : `${n}카운트`;
  return `기준에서는 ${human} ${delta > 0 ? '뒤' : '앞'}에 나와요`;
}

const SHIFT_BUTTONS: { label: string; d: number }[] = [
  { label: '−8', d: -8 },
  { label: '−1', d: -1 },
  { label: '+1', d: 1 },
  { label: '+8', d: 8 },
];

/**
 * "기준 안무와 비교": pick a reference (another analysed clip or an exported generated routine), line the two up by the
 * beat grid (automatic + manual counts), switch the whole player between group mode and reference mode and read the
 * per-8-count differences. The numbers come from `@kc/eval/reference`; nothing here is a judgement of its own.
 */
export function ReferenceCard({
  reference: r,
  base,
  clipId,
  onSeek,
}: {
  reference: ReferenceApi;
  base: AnalysisV3;
  clipId: string;
  onSeek: (t: number) => void;
}) {
  const [open, setOpen] = useState(r.source !== null);
  const [showAll, setShowAll] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (r.source) setOpen(true);
  }, [r.source]);
  useEffect(() => {
    if (open && r.library === null) r.loadLibrary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const mine = r.library?.find((c) => c.clipId === clipId) ?? null;
  const others = (r.library ?? []).filter((c) => c.clipId !== clipId && !c.demo);
  const sameSong = sameSongClips(mine, others);
  const rest = others.filter((c) => !sameSong.includes(c));
  const cmp = r.comparison;
  const al = cmp?.alignment ?? null;
  const issuesBars = cmp ? cmp.bars.filter((b) => b.issues.length > 0) : [];
  const shownBars = showAll ? issuesBars : issuesBars.slice(0, 8);
  const st = cmp?.stats ?? null;
  const g = base.summary;

  return (
    <section className="side-section min-w-0" data-testid="ref-card">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="flex items-center gap-2 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <svg viewBox="0 0 16 16" className={`size-3.5 text-faint transition-transform ${open ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m6 3.5 4.5 4.5L6 12.5" />
          </svg>
          <span className="side-title">기준 안무와 비교</span>
          <span className="text-[12px] text-faint">{open ? '접기' : r.source ? '' : '선택하기'}</span>
        </button>
        {r.source && (
          <div className="seg" role="group" aria-label="비교 기준">
            {([['group', '그룹 기준'], ['ref', '기준 안무']] as const).map(([m, label]) => (
              <button
                key={m}
                type="button"
                data-testid={`ref-mode-${m}`}
                aria-pressed={r.mode === m}
                disabled={m === 'ref' && !cmp}
                onClick={() => r.setMode(m)}
                className="disabled:opacity-40"
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {open && (
        <div className="mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 text-[12.5px]">
          <p className="leading-relaxed text-muted">
            그룹 기준은 같은 영상 속 다른 단원과 비교해요. 기준 안무를 고르면 선배 영상이나 만들어 둔 안무와 박자에 맞춰 겹쳐 놓고 단원마다 비교합니다.
          </p>
          <div className="grid gap-2">
            <select
              data-testid="ref-select"
              className="field w-full min-w-0 !h-9 !text-[13px]"
              value={r.source?.kind === 'clip' ? r.source.id : ''}
              onChange={(e) => e.target.value && r.chooseClip(e.target.value)}
              disabled={r.loading}
            >
              <option value="">다른 분석 영상을 기준으로…</option>
              {sameSong.length > 0 && (
                <optgroup label="같은 곡으로 보이는 영상">
                  {sameSong.map((c) => (
                    <option key={c.clipId} value={c.clipId}>{c.title}</option>
                  ))}
                </optgroup>
              )}
              {rest.length > 0 && (
                <optgroup label={sameSong.length ? '다른 곡' : '분석한 영상'}>
                  {rest.map((c) => (
                    <option key={c.clipId} value={c.clipId}>{c.title}</option>
                  ))}
                </optgroup>
              )}
            </select>
            <div className="grid gap-1.5">
              <input
                ref={fileRef}
                data-testid="ref-file"
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) r.chooseFile(f);
                  e.target.value = '';
                }}
              />
              <div className="flex items-center gap-2">
                <button type="button" className="btn !h-8 shrink-0 whitespace-nowrap !px-3 !text-[12px]" onClick={() => fileRef.current?.click()} disabled={r.loading}>
                  만든 안무 파일 열기
                </button>
                {r.source && (
                  <button type="button" className="ml-auto shrink-0 whitespace-nowrap text-[11.5px] text-muted underline" onClick={r.clear} data-testid="ref-clear">
                    기준 없애기
                  </button>
                )}
              </div>
              <span className="text-[11px] leading-snug text-faint">안무 만들기 화면의 “기준 안무 파일 받기”로 저장한 파일을 열 수 있어요</span>
            </div>
          </div>

          {r.loading && <div className="text-muted">기준을 불러오는 중…</div>}
          {r.error && <div className="rounded-lg border border-miss/40 bg-miss/10 px-3 py-2 text-miss" role="alert">{r.error}</div>}

          {r.source && (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border border-line p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 truncate text-[13px] font-semibold" title={r.source.title}>
                  {r.source.kind === 'file' ? '만든 안무 · ' : ''}
                  {r.source.title}
                </div>
                {r.computing && <span className="shrink-0 text-[11px] text-muted">계산 중…</span>}
              </div>

              {r.auto && (
                <div className="grid gap-1.5" data-testid="ref-alignment">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">박자 맞춤</span>
                    <span className="font-semibold tabular-nums">
                      {al ? offsetText(al.delta) : '…'}
                      {r.manual !== 0 && <span className="ml-1 text-faint">(자동 {r.auto.auto >= 0 ? '+' : ''}{r.auto.auto} · 직접 {r.manual > 0 ? '+' : ''}{r.manual}카운트)</span>}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {SHIFT_BUTTONS.map((b) => (
                      <button key={b.label} type="button" data-testid={`ref-shift${b.d}`} className="btn !h-7 !px-2.5 !text-[12px]" onClick={() => r.setManual(r.manual + b.d)}>
                        {b.label}
                      </button>
                    ))}
                    <button type="button" className="ml-1 text-[11.5px] text-muted underline disabled:opacity-40" disabled={r.manual === 0} onClick={() => r.setManual(0)}>
                      자동으로
                    </button>
                  </div>
                  <div className={`rounded-lg px-2.5 py-2 text-[12px] leading-relaxed ${r.auto.confident ? 'bg-perfect/10 text-perfect' : 'bg-warn-soft text-warn'}`} data-testid="ref-confidence">
                    {r.auto.confident
                      ? `같은 안무로 보여요 · 8카운트 ${r.auto.blocks}개 중 ${pct(r.auto.blockHit)}가 맞아요 (우연히 맞는 정도 ${pct(r.auto.chance)})`
                      : `같은 안무로 보기 어려워요 · 맞는 8카운트 ${pct(r.auto.blockHit)} (우연 수준 ${pct(r.auto.chance)}). 기준이 다른 안무라면 점수가 낮게 나오는 게 정상이에요. 위치가 틀렸다면 위 버튼으로 맞춰 보세요.`}
                  </div>
                  <label className="flex items-center gap-2 text-[12px] text-muted">
                    <input type="checkbox" checked={r.mirror} onChange={(e) => r.setMirror(e.target.checked)} />
                    기준 영상이 반대편(거울상)에서 찍혔어요
                  </label>
                </div>
              )}

              {cmp && st && (
                <div className="grid gap-1.5" data-testid="ref-summary">
                  <div className="grid grid-cols-4 gap-1.5 text-center">
                    {([['종합', cmp.analysis.summary.total, g.total], ['팔', cmp.analysis.summary.arm, g.arm], ['다리', cmp.analysis.summary.leg, g.leg], ['타이밍', cmp.analysis.summary.timing, g.timing]] as const).map(([k, v, gv]) => (
                      <div key={k} className="rounded-md bg-subtle px-1 py-1.5">
                        <div className="text-[11px] text-faint">{k}</div>
                        <div className="text-[15px] font-semibold tabular-nums">{num(v)}</div>
                        <div className="text-[10.5px] tabular-nums text-faint" title="같은 영상 속 다른 단원과 비교했을 때의 점수">그룹 기준 {num(gv)}</div>
                      </div>
                    ))}
                  </div>
                  <div className="text-[12px] leading-relaxed text-muted">
                    기준과 다르게 움직인 순간 <b className="text-fg tabular-nums">{st.differs}</b> / {st.compared}
                    {st.compared > 0 && <span> ({pct(st.differs / st.compared)})</span>}
                    <span className="text-faint"> · 반박자 단위</span>
                    {st.skippedNoReference > 0 && <span> · 기준에 없는 구간 {st.skippedNoReference}칸 제외</span>}
                  </div>
                  {r.agreement && r.agreement.memberWindows > 0 && (
                    <div className="text-[12px] leading-relaxed text-muted" data-testid="ref-agreement" title={r.agreement.kappa !== null ? `우연히 같을 확률을 뺀 일치도(Cohen κ) ${r.agreement.kappa.toFixed(2)}. 1에 가까울수록 두 기준의 판정이 같아요.` : undefined}>
                      그룹 기준과 같은 판정 <b className="text-fg tabular-nums">{pct(r.agreement.agree)}</b>
                      <span className="text-faint"> (단원 × 반박자 {r.agreement.memberWindows}칸 중)</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {cmp && (
            <div className="grid gap-1.5" data-testid="ref-bars">
              <div className="flex items-center justify-between">
                <div className="text-[12.5px] font-semibold">8카운트별로 다른 점</div>
                <div className="text-[11px] text-faint">눌러서 이동</div>
              </div>
              {issuesBars.length === 0 && <div className="rounded-lg bg-subtle px-3 py-2 text-muted">눈에 띄게 다른 8카운트가 없어요.</div>}
              {shownBars.map((b) => (
                <button
                  key={b.bar}
                  type="button"
                  data-testid={`ref-bar-${b.bar + 1}`}
                  onClick={() => onSeek(b.t0)}
                  className="rounded-lg border border-line px-3 py-2 text-left transition-colors hover:bg-subtle"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{b.bar + 1}번째 8카운트</span>
                    <span className="text-[11px] tabular-nums text-faint">{b.mean !== null ? `${b.mean.toFixed(0)}점` : ''} · 다른 칸 {b.differs}/{b.windows}</span>
                  </div>
                  <div className="mt-0.5 leading-relaxed text-miss">{b.issues.join(' · ')}</div>
                </button>
              ))}
              {issuesBars.length > 8 && (
                <button type="button" className="text-left text-[12px] text-muted underline" onClick={() => setShowAll((s) => !s)}>
                  {showAll ? '접기' : `나머지 ${issuesBars.length - 8}개 더 보기`}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
