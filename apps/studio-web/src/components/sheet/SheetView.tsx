'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { KcSheetV1 } from '@kc/shared-domain';
import { ArmFigure } from './ArmFigure';
import { FreezeLineup } from './FreezeLineup';
import { barLead, barsOf, cellMark, countAt, fixesInBar, partGist, rowsOfBar, shapeKo } from '@/lib/sheet/shapes';

/** "[club] event - song" -> song as the title, the rest as the subtitle. */
function splitTitle(title: string): { main: string; sub: string | null } {
  const dash = title.lastIndexOf(' - ');
  if (dash > 0 && dash < title.length - 3) return { main: title.slice(dash + 3).trim(), sub: title.slice(0, dash).trim() };
  return { main: title, sub: null };
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * The analysis screen built around the count sheet (docs/rebuild/PLAN-redesign.md D1): the video with a bar
 * scrubber, what to fix in the current 8-count, the sheet itself grouped by part, and everyone frozen at one count.
 */
export function SheetView({ clipId, sheet, title }: { clipId: string; sheet: KcSheetV1; title: string | null }) {
  const src = `/api/library/${encodeURIComponent(clipId)}/video`;
  const video = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(sheet.counts[0]?.t ?? 0);
  const [playing, setPlaying] = useState(false);
  const bars = useMemo(() => barsOf(sheet), [sheet]);
  const ci = countAt(sheet, t);
  const cur = sheet.counts[ci];
  const bar = bars.find((b) => b.bar === cur?.bar) ?? bars[0];
  const fixes = useMemo(() => (bar ? fixesInBar(sheet, bar) : []), [sheet, bar]);
  const rows = useMemo(() => (bar ? rowsOfBar(sheet, bar.bar) : []), [sheet, bar]);
  // bars worth a look: the quarter of 8-counts with the most cells off their part (at least 3 cells)
  const offBars = useMemo(() => {
    const n = bars.map((b) => ({ bar: b.bar, off: b.idx.reduce((k, i) => k + sheet.members.filter((m) => cellMark(sheet.counts[i].cells[m]) === 'off').length, 0) }));
    const cut = [...n].sort((a, b) => b.off - a.off)[Math.max(0, Math.floor(n.length / 4) - 1)]?.off ?? Infinity;
    return new Set(n.filter((x) => x.off >= Math.max(3, cut)).map((x) => x.bar));
  }, [bars, sheet]);

  // follow the video smoothly while it plays
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (video.current) setT(video.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const seek = useCallback((sec: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = sec + 0.01;
    setT(sec + 0.01);
  }, []);

  // arrow keys step by count, shift+arrow by 8-count
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      if (e.shiftKey) {
        const bi = bars.findIndex((b) => b.bar === bar?.bar) + step;
        if (bars[bi]) seek(sheet.counts[bars[bi].idx[0]].t);
      } else {
        const n = sheet.counts[ci + step];
        if (n) seek(n.t);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bars, bar, ci, seek, sheet]);

  const { main, sub } = splitTitle(title ?? clipId);
  const first = sheet.counts[0]?.t ?? 0;
  const last = sheet.counts[sheet.counts.length - 1]?.t ?? 0;
  const side = (s: 'L' | 'R') => (s === 'L' ? '왼팔' : '오른팔');
  const countLabel = (i: number) => sheet.counts[i].count;

  if (!cur || !bar) return null;
  return (
    <div className="mx-auto max-w-[1240px] px-5 pb-20 pt-8 sm:px-10">
      <header className="mb-7">
        <h1 className="text-[28px] font-bold leading-tight tracking-[-0.02em]">{main}</h1>
        <p className="mt-1.5 text-[15px] text-muted">
          {sub ? `${sub}. ` : ''}
          {sheet.members.length}명, {fmt(last - first)} 분량.{' '}
          {sheet.refMember ? `${sheet.refMember}번을 기준으로, 각자 자기 파트와 맞춰 봤어요.` : '각자 자기 파트와 맞춰 봤어요.'}
        </p>
      </header>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div>
          <div className="overflow-hidden rounded-md bg-black">
            <video
              ref={video}
              src={src}
              controls
              playsInline
              preload="auto"
              className="block aspect-video w-full"
              onPlay={() => setPlaying(true)}
              onPause={() => {
                setPlaying(false);
                if (video.current) setT(video.current.currentTime);
              }}
              onSeeked={() => video.current && setT(video.current.currentTime)}
              onLoadedMetadata={() => video.current && (video.current.currentTime = t)}
            />
          </div>
          <BarScrubber bars={bars} current={bar.bar} withParts={sheet.parts} offBars={offBars} onPick={(b) => seek(sheet.counts[b.idx[0]].t)} progress={(ci - bar.idx[0] + 0.5) / bar.idx.length} />
          <p className="mt-1 text-[13px] text-faint">한 칸이 한 8카운트예요. 회색은 파트가 나뉘는 곳, 빨간 점은 어긋난 칸이 가장 많은 곳이에요. ← → 키로 한 카운트씩, Shift를 같이 누르면 8카운트씩 움직여요.</p>
        </div>

        <aside>
          <h2 className="text-[17px] font-semibold">
            {bar.bar}번째 8카운트, 지금 <span className="font-num text-[19px] font-semibold">{cur.count}</span>카운트
          </h2>
          <p className="mb-4 mt-1 text-muted">{barLead(sheet, bar.bar)}</p>
          {fixes.length === 0 ? (
            <p className="border-y border-line2 py-4 text-muted">이 8카운트는 모두 자기 파트와 맞았어요.</p>
          ) : (
            <ol className="m-0 list-none border-b border-line2 p-0">
              {fixes.slice(0, 3).map((f) => (
                <li key={`${f.member}${f.side}${f.from}`} className="grid grid-cols-[40px_1fr] gap-3 border-t border-line2 py-3.5">
                  <span className="font-num text-[30px] font-bold leading-none">{f.member}</span>
                  <div>
                    <button type="button" onClick={() => seek(sheet.counts[f.from].t)} className="font-num text-[16px] font-semibold underline decoration-line2 underline-offset-4 hover:decoration-fg">
                      {countLabel(f.from)}
                      {f.to > f.from ? `–${countLabel(f.to)}` : ''}카운트
                    </button>
                    <p className="mt-0.5 text-muted">
                      <b className="font-semibold text-fg">{side(f.side)}</b>을 <b className="font-semibold text-fg">{shapeKo(f.ref)}</b>로 해야 하는데{' '}
                      <b className="font-semibold text-fg">{shapeKo(f.mine)}</b>로 했어요{f.near ? ', 한 칸 차이예요' : ''}.
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {fixes.length > 3 && <p className="mt-2 text-[13px] text-faint">그 밖에 {fixes.length - 3}곳은 아래 악보에 표시했어요.</p>}
        </aside>
      </div>

      <section className="mt-12">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h2 className="text-[20px] font-bold">카운트 악보</h2>
          <span className="text-[13px] text-muted">칸을 누르면 그 카운트로 가요</span>
        </div>
        <div className="overflow-x-auto rounded-md border border-line2 bg-surface">
          <table className="w-full min-w-[640px] border-collapse">
            <thead>
              <tr className="border-b border-line2">
                <th className="w-16" />
                {bar.idx.map((i) => (
                  <th key={i} className={`h-10 border-l border-line2 font-num text-[20px] font-semibold ${i === ci ? 'text-fg shadow-[inset_0_-3px_0_var(--color-tape)]' : 'text-muted'}`}>
                    {sheet.counts[i].count}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <PartRows key={g.label ?? 'all'} label={g.label} gist={g.label === '파트 밖' ? '어느 파트와도 잘 맞지 않아 가장 비슷한 파트와 비교했어요' : g.label ? partGist(sheet, bar, g.members) : null} members={g.members} sheet={sheet} idx={bar.idx} ci={ci} onPick={(i) => seek(sheet.counts[i].t)} />
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-muted">
          <span className="inline-flex items-center gap-2"><i className="inline-block size-3.5 rounded-full border-2 border-off" />자기 파트와 다른 동작</span>
          <span className="inline-flex items-center gap-2"><i className="inline-block h-0.5 w-4 bg-[#c98a1b]" />한 칸 차이</span>
          <span className="inline-flex items-center gap-2"><i className="inline-block size-3.5 rounded-sm border border-line2 bg-[repeating-linear-gradient(135deg,transparent_0_2px,#c3c9d3_2px_3px)]" />움직이는 중이거나 기준이 갈려서 판단하지 않음</span>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-[20px] font-bold">
          <span className="font-num text-[22px]">{cur.count}</span>카운트에 멈춘 모습
        </h2>
        <p className="mb-3.5 mt-1 text-muted">같은 순간의 전원이에요. 빨간 테두리는 자기 파트와 다른 사람이에요.</p>
        <FreezeLineup sheet={sheet} src={src} countIndex={ci} order={rows.flatMap((g) => g.members)} />
      </section>

      <p className="mt-12 text-[13px] text-faint">
        팔 모양은 영상에서 추정한 3D 자세를 응원 기본 동작으로 읽은 결과라 틀릴 수 있어요.{' '}
        <Link href={`/analyze/${encodeURIComponent(clipId)}?view=classic`} className="underline underline-offset-4">
          예전 분석 화면 보기
        </Link>
      </p>
    </div>
  );
}

function BarScrubber({ bars, current, withParts, offBars, onPick, progress }: { bars: { bar: number; idx: number[] }[]; current: number; withParts: KcSheetV1['parts']; offBars: Set<number>; onPick: (b: { bar: number; idx: number[] }) => void; progress: number }) {
  const ci = bars.findIndex((b) => b.bar === current);
  return (
    <div className="relative mt-3 h-9">
      <div className="absolute inset-x-0 top-2 flex h-4 gap-[2px]">
        {bars.map((b) => (
          <button
            key={b.bar}
            type="button"
            title={`${b.bar}번째 8카운트`}
            aria-label={`${b.bar}번째 8카운트로 가기`}
            onClick={() => onPick(b)}
            className={`relative flex-1 rounded-[2px] ${b.bar === current ? 'bg-fg' : withParts[String(b.bar)] ? 'bg-[#cfd5df] hover:bg-[#b9c1ce]' : 'bg-hover hover:bg-line2'}`}
          >
            {offBars.has(b.bar) && <i className="absolute -bottom-2 left-1/2 size-1 -translate-x-1/2 rounded-full bg-off" />}
          </button>
        ))}
      </div>
      <div className="pointer-events-none absolute top-0 h-8 w-[3px] rounded-sm bg-tape" style={{ left: `calc(${((ci + Math.min(Math.max(progress, 0), 1)) / bars.length) * 100}% - 1px)` }} />
    </div>
  );
}

function PartRows({ label, gist, members, sheet, idx, ci, onPick }: { label: string | null; gist: string | null; members: string[]; sheet: KcSheetV1; idx: number[]; ci: number; onPick: (i: number) => void }) {
  return (
    <>
      {label && (
        <tr>
          <td colSpan={idx.length + 1} className="border-t border-line2 bg-bg px-4 pb-1.5 pt-2.5 text-[13px] text-muted">
            <b className="font-semibold text-fg">{label}</b>&nbsp; {members.join('·')}번, {gist}
          </td>
        </tr>
      )}
      {members.map((m) => (
        <tr key={m}>
          <td className="w-16 text-center font-num text-[24px] font-bold">{m}</td>
          {idx.map((i) => {
            const c = sheet.counts[i].cells[m];
            const mark = cellMark(c);
            return (
              <td key={i} className={`border-l border-line2 p-0 ${i === ci ? 'bg-tape-soft' : ''}`}>
                <button type="button" onClick={() => onPick(i)} className={`sheet-cell relative block h-[62px] w-full ${mark === 'unsure' ? 'sheet-unsure' : ''}`} data-mark={mark} aria-label={`${m}번 ${sheet.counts[i].count}카운트: 왼팔 ${shapeKo(c?.L)}, 오른팔 ${shapeKo(c?.R)}`}>
                  <ArmFigure L={c?.L ?? null} R={c?.R ?? null} className="mx-auto block h-[52px] w-[46px]" />
                </button>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
