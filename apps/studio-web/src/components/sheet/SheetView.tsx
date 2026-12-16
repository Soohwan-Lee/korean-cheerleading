'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { KcSheetV1, SheetCell } from '@kc/shared-domain';
import { ArmFigure, type ArmTone } from './ArmFigure';
import { FreezeLineup } from './FreezeLineup';
import { barLead, barsOf, cellMark, countAt, fixesInBar, offInBar, partGist, rowsOfBar, shapeKo, stageOrder, type Bar } from '@/lib/sheet/shapes';
import s from './sheet.module.css';

/** "[club] event - song" -> song as the title, the rest as the subtitle. */
function splitTitle(title: string): { main: string; sub: string | null } {
  const dash = title.lastIndexOf(' - ');
  if (dash > 0 && dash < title.length - 3) return { main: title.slice(dash + 3).trim(), sub: title.slice(0, dash).trim() };
  return { main: title, sub: null };
}

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const toneOf = (c: SheetCell | undefined, side: 'L' | 'R'): ArmTone => {
  const r = side === 'L' ? c?.relL : c?.relR;
  return r === 'off' ? 'off' : r === 'near' ? 'near' : 'plain';
};

/**
 * The analysis screen built around the count sheet (docs/rebuild/PLAN-redesign.md D1). Top to bottom it answers:
 * who (pick a member, or the team), where (which 8-counts went off), what now (video and the fixes in this
 * 8-count), how exactly (the count sheet against each part's reference), and what it looked like (frozen line-up).
 */
export function SheetView({ clipId, sheet, title }: { clipId: string; sheet: KcSheetV1; title: string | null }) {
  const src = `/api/library/${encodeURIComponent(clipId)}/video`;
  const video = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(sheet.counts[0]?.t ?? 0);
  const [playing, setPlaying] = useState(false);
  const [who, setWho] = useState<string | null>(null);
  const bars = useMemo(() => barsOf(sheet), [sheet]);
  const order = useMemo(() => stageOrder(sheet), [sheet]);
  const ci = countAt(sheet, t);
  const cur = sheet.counts[ci];
  const bi = Math.max(0, bars.findIndex((b) => b.bar === cur?.bar));
  const bar = bars[bi];
  const offs = useMemo(() => bars.map((b) => offInBar(sheet, b, who)), [bars, sheet, who]);
  const maxOff = Math.max(1, ...offs);
  const worst = useMemo(() => bars.map((b, k) => ({ b, k })).sort((a, z) => offs[z.k] - offs[a.k])[0], [bars, offs]);
  const fixes = useMemo(() => (bar ? fixesInBar(sheet, bar).filter((f) => !who || f.member === who) : []), [sheet, bar, who]);
  const rows = useMemo(() => (bar ? rowsOfBar(sheet, bar.bar) : []), [sheet, bar]);
  const teamAvg = useMemo(() => {
    const v = Object.values(sheet.summary);
    return v.length ? v.reduce((a, x) => a + x.matchOrNear, 0) / v.length : 0;
  }, [sheet]);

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
    if (v) {
      v.pause();
      v.currentTime = sec + 0.01;
    }
    setT(sec + 0.01);
  }, []);
  const goBar = useCallback((b: Bar | undefined) => b && seek(sheet.counts[b.idx[0]].t), [seek, sheet]);
  const nextOff = useMemo(() => {
    for (let k = 1; k < bars.length; k++) {
      const j = (bi + k) % bars.length;
      if (offs[j] > 0) return bars[j];
    }
    return undefined;
  }, [bars, bi, offs]);

  // arrow keys step by count, shift+arrow by 8-count
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      if (e.shiftKey) goBar(bars[bi + step]);
      else if (sheet.counts[ci + step]) seek(sheet.counts[ci + step].t);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bars, bi, ci, goBar, seek, sheet]);

  if (!cur || !bar) return null;
  const { main, sub } = splitTitle(title ?? clipId);
  const first = sheet.counts[0].t;
  const last = sheet.counts[sheet.counts.length - 1].t;
  const whoName = who ? `${who}번이` : '팀 전체에서';
  const sideKo = (x: 'L' | 'R') => (x === 'L' ? '왼팔' : '오른팔');

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>{main}</h1>
          <p className={s.sub}>
            {sub ? `${sub}. ` : ''}
            {sheet.members.length}명, {fmt(last - first)} 분량
          </p>
        </div>
        <Link href={`/analyze/${encodeURIComponent(clipId)}?view=classic`} className={s.classic}>
          예전 분석 화면
        </Link>
      </header>

      {/* who */}
      <section>
        <h2 className={s.h2}>누구를 볼까요?</h2>
        <p className={s.hint}>무대 왼쪽부터 선 순서예요. 막대는 판단한 카운트 중 자기 파트와 같은 팔 모양을 한 비율이에요(한 칸 차이까지 포함).{sheet.refMember ? ` '기준'은 표가 갈릴 때 따르는 사람이에요.` : ''}</p>
        <div className={s.roster} style={{ '--n': order.length } as React.CSSProperties} role="group" aria-label="멤버 고르기">
          <button type="button" className={s.who} aria-pressed={who === null} onClick={() => setWho(null)}>
            <span className={s.whoAll}>팀 전체</span>
            <span className={s.meter}>
              <i style={{ width: pct(teamAvg) }} />
            </span>
            <span className={s.pct}>
              평균 <b>{pct(teamAvg)}</b>
            </span>
          </button>
          {order.map((m) => {
            const sm = sheet.summary[m];
            return (
              <button key={m} type="button" className={s.who} aria-pressed={who === m} onClick={() => setWho(who === m ? null : m)} aria-label={`${m}번 보기`}>
                <span className={s.whoNum}>
                  {m}
                  {m === sheet.refMember && <small className={s.whoTag}>기준</small>}
                </span>
                <span className={s.meter}>
                  <i style={{ width: pct(sm?.matchOrNear ?? 0) }} />
                </span>
                <span className={s.pct}>
                  <b>{sm ? pct(sm.matchOrNear) : '-'}</b>
                                  </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* where */}
      <section className={s.section}>
        <div className={s.sectionHead}>
          <h2 className={s.h2}>어디서 어긋났나요?</h2>
          {worst && offs[worst.k] > 0 && (
            <button type="button" className={s.btn} onClick={() => goBar(worst.b)}>
              가장 많이 어긋난 {worst.b.bar}번째 8카운트로 가기
            </button>
          )}
        </div>
        <p className={s.hint}>
          막대 하나가 8카운트 하나예요. 높을수록 {whoName} 어긋난 팔이 많아요. 막대 아래 회색 줄은 파트가 나뉘는 곳이에요. 누르면 그 8카운트로 가요.
        </p>
        <div className={s.trend}>
          <div className={s.cols}>
            {bars.map((b, k) => (
              <button
                key={b.bar}
                type="button"
                className={s.col}
                data-now={k === bi}
                onClick={() => goBar(b)}
                title={`${b.bar}번째 8카운트: 어긋난 팔 ${offs[k]}개`}
                aria-label={`${b.bar}번째 8카운트, 어긋난 팔 ${offs[k]}개`}
              >
                <i style={{ height: `${(offs[k] / maxOff) * 100}%` }} />
              </button>
            ))}
          </div>
          <div className={s.axis} aria-hidden>
            {bars.map((b) => (
              <span key={b.bar}>{sheet.parts[String(b.bar)] ? <i className={s.split} /> : null}</span>
            ))}
          </div>
          <div className={s.axis} aria-hidden>
            {bars.map((b, k) => (
              <span key={b.bar}>{k === 0 || b.bar % 4 === 1 ? b.bar : ''}</span>
            ))}
          </div>
        </div>
      </section>

      {/* now */}
      <div className={s.main}>
        <video
          ref={video}
          src={src}
          controls
          playsInline
          preload="auto"
          className={s.video}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false);
            if (video.current) setT(video.current.currentTime);
          }}
          onSeeked={() => video.current && setT(video.current.currentTime)}
          onLoadedMetadata={() => {
            if (video.current) video.current.currentTime = t;
          }}
        />
        <aside className={s.now} aria-live="polite">
          <div className={s.where}>
            <p className={s.whereText}>
              <span className={s.n}>{bar.bar}</span>번째 8카운트의 <span className={s.n}>{cur.count}</span>카운트
            </p>
            <div className={s.stepper}>
              <button type="button" className={s.btn} onClick={() => goBar(bars[bi - 1])} disabled={bi === 0}>
                이전
              </button>
              <button type="button" className={s.btn} onClick={() => goBar(bars[bi + 1])} disabled={bi === bars.length - 1}>
                다음
              </button>
            </div>
          </div>
          <p className={s.lead}>{barLead(sheet, bar.bar)}</p>
          {fixes.length === 0 ? (
            <p className={s.allClear}>이 8카운트는 {who ? `${who}번이` : '모두'} 자기 파트와 맞았어요.</p>
          ) : (
            <ol className={s.fixes}>
              {fixes.slice(0, who ? 4 : 3).map((f) => {
                const c = sheet.counts[f.from].cells[f.member];
                const tone = { L: f.side === 'L' ? toneOf(c, 'L') : 'plain', R: f.side === 'R' ? toneOf(c, 'R') : 'plain' } as const;
                return (
                  <li key={`${f.member}${f.side}${f.from}`} className={s.fix}>
                    <span className={s.fixNum}>{f.member}</span>
                    <div>
                      <button type="button" className={s.fixWhen} onClick={() => seek(sheet.counts[f.from].t)}>
                        {sheet.counts[f.from].count}
                        {f.to > f.from ? `–${sheet.counts[f.to].count}` : ''}카운트 {sideKo(f.side)}
                      </button>
                      <p className={s.fixText}>
                        <b>{shapeKo(f.ref)}</b>여야 하는데 <b>{shapeKo(f.mine)}</b>로 했어요{f.near ? '. 한 칸 차이예요' : ''}.
                      </p>
                    </div>
                    <div className={s.pair} aria-hidden>
                      <figure>
                        <ArmFigure L={c?.refL ?? null} R={c?.refR ?? null} className={s.figSm} />
                        <figcaption>기준</figcaption>
                      </figure>
                      <figure>
                        <ArmFigure L={c?.L ?? null} R={c?.R ?? null} tone={tone} should={{ L: c?.refL, R: c?.refR }} className={s.figSm} />
                        <figcaption>{f.member}번</figcaption>
                      </figure>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {fixes.length > (who ? 4 : 3) && <p className={s.more}>그 밖에 {fixes.length - (who ? 4 : 3)}곳은 아래 악보에 빨갛게 표시했어요.</p>}
          {nextOff && (
            <button type="button" className={`${s.btn} ${s.btnInk} ${s.jump}`} onClick={() => goBar(nextOff)}>
              {who ? `${who}번이 ` : ''}다음으로 어긋난 곳 보기 ({nextOff.bar}번째 8카운트)
            </button>
          )}
        </aside>
      </div>

      {/* how exactly */}
      <section className={s.section}>
        <div className={s.sectionHead}>
          <div>
            <h2 className={s.h2}>카운트 악보</h2>
            <p className={s.hint}>파트마다 맨 위 줄이 기준 동작이에요. 기준과 같으면 흐리게, 다른 팔만 빨갛게 그렸어요. 칸을 누르면 그 카운트로 가요.</p>
          </div>
        </div>
        <div className={s.sheetWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th className={s.corner} />
                {bar.idx.map((i) => (
                  <th key={i} className={s.cHead} data-now={i === ci} scope="col">
                    {sheet.counts[i].count}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <PartRows
                  key={g.label ?? 'all'}
                  label={g.label}
                  gist={g.label === '파트 밖' ? '어느 파트와도 잘 맞지 않아 가장 비슷한 파트와 비교했어요' : partGist(sheet, bar, g.members)}
                  members={g.members}
                  sheet={sheet}
                  idx={bar.idx}
                  ci={ci}
                  who={who}
                  onPick={(i) => seek(sheet.counts[i].t)}
                />
              ))}
            </tbody>
          </table>
        </div>
        <div className={s.legend}>
          <span>
            <ArmFigure L="T side" R="T side" quiet className={s.legendFig} />
            기준과 같음
          </span>
          <span>
            <ArmFigure L="T side" R="up" tone={{ L: 'plain', R: 'off' }} should={{ R: 'T side' }} className={s.legendFig} />
            다른 팔은 빨강, 점선은 해야 할 위치
          </span>
          <span>
            <ArmFigure L="T side" R="high diagonal out" tone={{ L: 'plain', R: 'near' }} should={{ R: 'T side' }} className={s.legendFig} />
            한 칸 차이
          </span>
          <span>
            <i className={s.legendHatch} />
            움직이는 중이라 판단 안 함
          </span>
        </div>
      </section>

      {/* what it looked like */}
      <section className={s.section}>
        <h2 className={s.h2}>{cur.count}카운트에 멈춘 모습</h2>
        <p className={s.hint}>같은 순간의 전원을 무대 왼쪽부터 보여줘요. 빨간 테두리는 자기 파트와 다른 사람이에요.</p>
        <div style={{ marginTop: 14 }}>
          <FreezeLineup sheet={sheet} src={src} countIndex={ci} order={order} mine={who} />
        </div>
      </section>

      <p className={s.foot}>
        팔 모양은 영상에서 추정한 3D 자세를 응원 기본 동작으로 읽은 결과라 틀릴 수 있어요. 기준은 각 파트에서 가장 많은 사람이 한 동작이에요.
        {sheet.refMember ? ` 표가 갈리면 ${sheet.refMember}번을 따라요.` : ''}
      </p>
    </div>
  );
}

function PartRows({ label, gist, members, sheet, idx, ci, who, onPick }: { label: string | null; gist: string; members: string[]; sheet: KcSheetV1; idx: number[]; ci: number; who: string | null; onPick: (i: number) => void }) {
  return (
    <>
      <tr className={s.groupRow}>
        <td colSpan={idx.length + 1}>
          <b>{label ?? '모두'}</b>
          {label ? `${members.join('·')}번, ` : ''}
          {gist}
        </td>
      </tr>
      {label !== '파트 밖' && (
        <tr className={s.refRow}>
          <th scope="row" className={s.rowHead}>
            <span className={s.rowRef}>기준</span>
          </th>
          {idx.map((i) => {
            const c = members.map((m) => sheet.counts[i].cells[m]).find((x) => x?.refL || x?.refR);
            return (
              <td key={i} className={s.cell} data-now={i === ci}>
                <button type="button" className={s.cellBtn} onClick={() => onPick(i)} aria-label={`기준 ${sheet.counts[i].count}카운트`}>
                  <ArmFigure L={c?.refL ?? null} R={c?.refR ?? null} />
                </button>
              </td>
            );
          })}
        </tr>
      )}
      {members.map((m) => (
        <tr key={m} className={m === who ? s.mine : undefined}>
          <th scope="row" className={s.rowHead}>
            <span className={s.rowNum}>{m}</span>
          </th>
          {idx.map((i) => {
            const c = sheet.counts[i].cells[m];
            const mark = cellMark(c);
            const tone = { L: toneOf(c, 'L'), R: toneOf(c, 'R') };
            return (
              <td key={i} className={s.cell} data-now={i === ci}>
                <button type="button" onClick={() => onPick(i)} className={`${s.cellBtn} ${mark === 'unsure' ? s.unsure : ''}`} aria-label={`${m}번 ${sheet.counts[i].count}카운트: 왼팔 ${shapeKo(c?.L)}, 오른팔 ${shapeKo(c?.R)}`}>
                  <ArmFigure L={c?.L ?? null} R={c?.R ?? null} tone={tone} should={{ L: c?.refL, R: c?.refR }} quiet={mark === 'ok' || mark === 'unsure'} />
                </button>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
