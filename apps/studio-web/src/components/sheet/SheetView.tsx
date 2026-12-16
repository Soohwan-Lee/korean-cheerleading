'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { KcSheetV1, SheetCell } from '@kc/shared-domain';
import { ArmFigure, type ArmTone } from './ArmFigure';
import { FreezeLineup } from './FreezeLineup';
import { barLead, barsOf, cellMark, countAt, fixesInBar, offInBar, partGist, rowsOfBar, shapeKo, stageOrder, stagePositions, type Bar } from '@/lib/sheet/shapes';
import s from './sheet.module.css';

/** "[club] event - song" -> song as the title, the rest as the subtitle. */
function splitTitle(title: string): { main: string; sub: string | null } {
  const dash = title.lastIndexOf(' - ');
  if (dash > 0 && dash < title.length - 3) return { main: title.slice(dash + 3).trim(), sub: title.slice(0, dash).trim() };
  return { main: title, sub: null };
}

const duration = (sec: number) => (sec >= 60 ? `${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초` : `${Math.round(sec)}초`);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const toneOf = (c: SheetCell | undefined, side: 'L' | 'R'): ArmTone => {
  const r = side === 'L' ? c?.relL : c?.relR;
  return r === 'off' ? 'off' : r === 'near' ? 'near' : 'plain';
};
const sideKo = (x: 'L' | 'R') => (x === 'L' ? '왼팔' : '오른팔');

/**
 * The analysis screen built around the count sheet (docs/rebuild/PLAN-redesign.md D1): the squad on the floor as
 * they stood (pick who to look at), the video with an 8-count strip of where arms went off, a counter with this
 * 8-count's fixes, the count sheet against each part's reference, and everyone frozen at the current count.
 */
export function SheetView({ clipId, sheet, title }: { clipId: string; sheet: KcSheetV1; title: string | null }) {
  const src = `/api/library/${encodeURIComponent(clipId)}/video`;
  const video = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(sheet.counts[0]?.t ?? 0);
  const [playing, setPlaying] = useState(false);
  const [who, setWho] = useState<string | null>(null);
  const [loopNo, setLoopNo] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const [mirror, setMirror] = useState(false);
  const loopRange = useRef<[number, number] | null>(null);
  const bars = useMemo(() => barsOf(sheet), [sheet]);
  const order = useMemo(() => stageOrder(sheet), [sheet]);
  const spots = useMemo(() => stagePositions(sheet), [sheet]);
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
      const v = video.current;
      if (v) {
        const r = loopRange.current;
        if (r && v.currentTime >= r[1]) v.currentTime = r[0];
        setT(v.currentTime);
      }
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

  const togglePlay = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  }, []);

  // space plays/pauses, arrow keys step by count, shift+arrow by 8-count
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLVideoElement)) {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      if (e.shiftKey) goBar(bars[bi + step]);
      else if (sheet.counts[ci + step]) seek(sheet.counts[ci + step].t);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bars, bi, ci, goBar, seek, sheet, togglePlay]);

  useEffect(() => {
    if (video.current) video.current.playbackRate = rate;
  }, [rate]);

  // loop the 8-count that was current when looping was switched on (it does not drift to the next one)
  useEffect(() => {
    const k = bars.findIndex((b) => b.bar === loopNo);
    const lb = bars[k];
    if (!lb) {
      loopRange.current = null;
      return;
    }
    const start = sheet.counts[lb.idx[0]].t;
    const lastT = sheet.counts[lb.idx[lb.idx.length - 1]].t;
    const next = bars[k + 1];
    const end = next ? sheet.counts[next.idx[0]].t : lastT + (lastT - start) / Math.max(1, lb.idx.length - 1);
    loopRange.current = [start, end];
  }, [bars, loopNo, sheet]);

  if (!cur || !bar) return null;
  const { main, sub } = splitTitle(title ?? clipId);
  const first = sheet.counts[0].t;
  const last = sheet.counts[sheet.counts.length - 1].t;
  const shown = who ? 4 : 3;
  const playX = ((bi + (ci - bar.idx[0] + 0.5) / bar.idx.length) / bars.length) * 100;

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>{main}</h1>
          <p className={s.meta}>
            {sub ? `${sub}, ` : ''}
            {sheet.members.length}명, {duration(last - first)}
          </p>
        </div>
        <Link href={`/analyze/${encodeURIComponent(clipId)}?view=classic`} className={s.textLink}>
          예전 분석 화면
        </Link>
      </header>

      {/* the floor */}
      <section className={s.stageWrap} aria-label="멤버 고르기">
        <div className={s.stageBar}>
          <span>영상 속 서 있던 자리예요. 번호를 누르면 그 사람만 따라가요. 숫자는 자기 파트와 맞은 비율이에요.</span>
          {who ? (
            <button type="button" className={s.textLink} onClick={() => setWho(null)}>
              팀 전체 보기 (평균 {pct(teamAvg)})
            </button>
          ) : (
            <span>
              팀 평균 <b>{pct(teamAvg)}</b>
            </span>
          )}
        </div>
        <div className={s.stage}>
          {order.map((m) => {
            const [x, y] = spots[m] ?? [0.5, 0.5];
            const sm = sheet.summary[m];
            return (
              <button
                key={m}
                type="button"
                className={s.spot}
                style={{ left: `${6 + x * 88}%`, top: `${30 + y * 34}%` }}
                aria-pressed={who === m}
                aria-label={`${m}번만 보기`}
                onClick={() => setWho(who === m ? null : m)}
              >
                <span className={s.disc}>{m}</span>
                <span className={s.spotPct}>
                  {sm ? pct(sm.matchOrNear) : '-'}
                  {m === sheet.refMember && <span className={s.spotRef}> 기준</span>}
                </span>
              </button>
            );
          })}
          <span className={s.stageFront}>무대 앞</span>
        </div>
      </section>

      {/* now */}
      <div className={s.main}>
        <div>
          <video
            ref={video}
            src={src}
            controls={!mirror}
            onClick={() => mirror && togglePlay()}
            playsInline
            preload="auto"
            className={s.video}
            data-mirror={mirror}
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
          <div className={s.tools} role="group" aria-label="연습 도구">
            <button type="button" className={`${s.tool} ${s.play}`} onClick={togglePlay} aria-label={playing ? '멈춤 (스페이스)' : '재생 (스페이스)'}>
              {playing ? '멈춤' : '재생'}
            </button>
            <button type="button" className={s.tool} aria-pressed={loopNo !== null} onClick={() => setLoopNo((x) => (x === null ? bar.bar : null))}>
              {loopNo !== null ? `${loopNo}번째 8카운트 반복 중 (끄기)` : '이 8카운트 반복'}
            </button>
            <span className={s.toolGroup} role="radiogroup" aria-label="재생 속도">
              {[0.5, 0.75, 1].map((r) => (
                <button key={r} type="button" role="radio" aria-checked={rate === r} className={s.tool} onClick={() => setRate(r)}>
                  {r === 1 ? '보통' : `${r}배`}
                </button>
              ))}
            </span>
            <button type="button" className={s.tool} aria-pressed={mirror} onClick={() => setMirror((x) => !x)} title="거울 보듯 좌우를 뒤집어요">
              거울 모드
            </button>
          </div>
          <div className={s.strip}>
            {bars.map((b, k) => (
              <button
                key={b.bar}
                type="button"
                className={s.stripCol}
                data-now={k === bi}
                onClick={() => goBar(b)}
                title={`${b.bar}번째 8카운트: 어긋난 팔 ${offs[k]}개`}
                aria-label={`${b.bar}번째 8카운트로 가기, 어긋난 팔 ${offs[k]}개`}
              >
                <i style={{ height: `${(offs[k] / maxOff) * 100}%` }} />
                {sheet.parts[String(b.bar)] && <span className={s.stripSplit} />}
              </button>
            ))}
            <span className={s.playhead} style={{ left: `${playX}%` }} />
          </div>
          <div className={s.stripFoot}>
            <span>막대 하나가 8카운트 하나, 높을수록 {who ? `${who}번의 ` : ''}어긋난 팔이 많아요. 밑줄은 파트가 나뉘는 곳.</span>
            {worst && offs[worst.k] > 0 && (
              <button type="button" className={s.textLink} onClick={() => goBar(worst.b)}>
                가장 많은 곳: {worst.b.bar}번째 8카운트
              </button>
            )}
          </div>
        </div>

        <aside aria-live="polite">
          <div className={s.counter}>
            <div className={s.counterCell}>
              <span className={s.counterLabel}>8카운트</span>
              <span className={s.counterNum}>{bar.bar}</span>
            </div>
            <div className={s.counterCell}>
              <span className={s.counterLabel}>카운트</span>
              <span className={s.counterNum}>{cur.count}</span>
            </div>
            <div className={s.counterNav}>
              <button type="button" className={s.navBtn} onClick={() => goBar(bars[bi - 1])} disabled={bi === 0} aria-label="이전 8카운트">
                ‹
              </button>
              <button type="button" className={s.navBtn} onClick={() => goBar(bars[bi + 1])} disabled={bi === bars.length - 1} aria-label="다음 8카운트">
                ›
              </button>
            </div>
          </div>
          <p className={s.lead}>{barLead(sheet, bar.bar)}</p>
          <p className={s.label}>{who ? `${who}번이 고칠 곳` : '고칠 곳'}</p>
          {fixes.length === 0 ? (
            <p className={s.allClear}>이 8카운트는 {who ? `${who}번이` : '모두'} 자기 파트와 맞았어요.</p>
          ) : (
            <ol className={s.fixes}>
              {fixes.slice(0, shown).map((f) => {
                const c = sheet.counts[f.from].cells[f.member];
                const tone = { L: f.side === 'L' ? toneOf(c, 'L') : 'plain', R: f.side === 'R' ? toneOf(c, 'R') : 'plain' } as const;
                return (
                  <li key={`${f.member}${f.side}${f.from}`} className={s.fix}>
                    <span className={s.fixNum}>{f.member}</span>
                    <div>
                      <button type="button" className={s.fixWhen} onClick={() => seek(sheet.counts[f.from].t)}>
                        {sheet.counts[f.from].count}
                        {f.to > f.from ? `–${sheet.counts[f.to].count}` : ''}카운트, {sideKo(f.side)}
                      </button>
                      <p className={s.fixText}>
                        <b>{shapeKo(f.ref)}</b>여야 하는데 <b>{shapeKo(f.mine)}</b>
                        {f.near ? ', 한 칸 차이' : ''}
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
          {fixes.length > shown && <p className={s.more}>나머지 {fixes.length - shown}곳은 아래 악보에 빨갛게 표시했어요.</p>}
          {nextOff && (
            <button type="button" className={s.jump} onClick={() => goBar(nextOff)}>
              {who ? `${who}번이 ` : ''}다음에 어긋난 곳으로 ({nextOff.bar}번째 8카운트)
            </button>
          )}
        </aside>
      </div>

      {/* the count sheet */}
      <section className={s.section}>
        <div className={s.sectionHead}>
          <h2 className={s.h2}>
            <span className={s.num}>{bar.bar}</span>번째 8카운트 악보
          </h2>
          <span className={s.aside}>파트마다 첫 줄이 기준 동작. 같으면 흐리게, 다른 팔만 빨갛게. 칸을 누르면 그 카운트로 가요.</span>
        </div>
        <div className={s.paper}>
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
            다른 팔(점선은 해야 할 위치)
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

      {/* frozen */}
      <section className={s.section}>
        <div className={s.sectionHead}>
          <h2 className={s.h2}>
            <span className={s.num}>{cur.count}</span>카운트 정지 화면
          </h2>
          <span className={s.aside}>무대 왼쪽부터. 빨간 테두리는 자기 파트와 다른 사람이에요.</span>
        </div>
        <FreezeLineup sheet={sheet} src={src} countIndex={ci} order={order} mine={who} />
      </section>

      <p className={s.foot}>
        팔 모양은 영상에서 추정한 3D 자세를 응원 기본 동작으로 읽은 결과라 틀릴 수 있어요. 기준은 각 파트에서 가장 많은 사람이 한 동작이고
        {sheet.refMember ? `, 표가 갈리면 ${sheet.refMember}번을 따라요.` : '요.'}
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
            return (
              <td key={i} className={s.cell} data-now={i === ci}>
                <button
                  type="button"
                  onClick={() => onPick(i)}
                  className={`${s.cellBtn} ${mark === 'unsure' ? s.unsure : ''}`}
                  aria-label={mark === 'unseen' ? `${m}번 ${sheet.counts[i].count}카운트: 화면에서 안 보임` : `${m}번 ${sheet.counts[i].count}카운트: 왼팔 ${shapeKo(c?.L)}, 오른팔 ${shapeKo(c?.R)}`}
                >
                  {mark === 'unseen' ? (
                    <span className={s.unseen}>안 보임</span>
                  ) : (
                    <ArmFigure L={c?.L ?? null} R={c?.R ?? null} tone={{ L: toneOf(c, 'L'), R: toneOf(c, 'R') }} should={{ L: c?.refL, R: c?.refR }} quiet={mark === 'ok' || mark === 'unsure'} />
                  )}
                </button>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
