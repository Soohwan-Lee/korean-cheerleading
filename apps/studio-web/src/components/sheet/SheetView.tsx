'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { barScore } from '@/lib/sheet/grade';
import { barLead, barPhase, barsOf, countAt, fixesInBar, stageOrder, stagePositions, type Bar } from '@/lib/sheet/shapes';
import { waveSummary } from '@/lib/sheet/wave';
import { parseCropsManifest, type CropsManifest } from '@/lib/sheet/overlay';
import { firstFullBar } from '@/lib/sheet/photos';
import { BarStrip } from './BarStrip';
import { FixList } from './FixList';
import { FormationCard } from './FormationCard';
import type { FloorView } from '@/lib/sheet/formation';
import { MemberFeedback } from './MemberFeedback';
import { MemberPicker } from './MemberPicker';
import { MemberReport } from './MemberReport';
import { PhotoScore } from './PhotoScore';
import { PoseOverlay } from './PoseOverlay';
import { StageMap } from './StageMap';
import { TeamFeedback } from './TeamFeedback';
import f from './feedback.module.css';
import s from './sheet.module.css';

/** "[date] club event - song" (or "...-song") -> the song as the title, the rest (without the date tag) as the subtitle. */
export function splitTitle(title: string): { main: string; sub: string | null } {
  const t = title.replace(/^\s*\[[^\]]*\]\s*/, '').trim();
  const m = t.match(/^(.*\S)\s*[-–|]\s*([^-–|]+)$/);
  if (m && m[2].trim().length >= 1 && m[1].length >= 2) return { main: m[2].trim(), sub: m[1].trim() };
  return { main: t || title, sub: null };
}

const duration = (sec: number) => (sec >= 60 ? `${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초` : `${Math.round(sec)}초`);

/**
 * The analysis screen, feedback first (docs/rebuild/PLAN-feedback.md). Top to bottom:
 *   1. who is this for: the team or one member, picked by photo (MemberPicker);
 *   2. the video with practice tools and the song as a strip of graded 8-counts (BarStrip), next to the feedback:
 *      for the team at most three moments to re-drill (TeamFeedback), for a member their habits with a photo
 *      comparison (MemberFeedback); every item has one button that loops that moment slowly;
 *   3. folded under "자세히 보기": the per-8-count checks (FixList, FormationCard), the floor map, the member report
 *      and the photo count sheet, for whoever wants to dig.
 * The squad's joints are drawn on the video (PoseOverlay), arms coloured by whether they match the part.
 * This file only holds the shared state: the video time, who is picked, loop / speed / mirror.
 */
export function SheetView({ clipId, sheet, title }: { clipId: string; sheet: KcSheetV1; title: string | null }) {
  const src = `/api/library/${encodeURIComponent(clipId)}/video`;
  const video = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(() => {
    const b = firstFullBar(barsOf(sheet));
    return b ? sheet.counts[b.idx[0]].t + 0.01 : (sheet.counts[0]?.t ?? 0);
  });
  const [crops, setCrops] = useState<CropsManifest | null>(null);
  const [pose, setPose] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setCrops(null);
    fetch(`/api/library/${encodeURIComponent(clipId)}/crops`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled) setCrops(j ? parseCropsManifest(j) : null);
      })
      .catch(() => {
        if (!cancelled) setCrops(null);
      });
    return () => {
      cancelled = true;
    };
  }, [clipId]);
  const [playing, setPlaying] = useState(false);
  const [who, setWhoState] = useState<string | null>(null);
  // whose left and right the formation is told in; remembered on this computer
  const [view, setViewState] = useState<FloorView>('audience');
  useEffect(() => {
    if (window.localStorage.getItem('kc.floorView') === 'dancer') setViewState('dancer');
  }, []);
  const setView = useCallback((v: FloorView) => {
    setViewState(v);
    window.localStorage.setItem('kc.floorView', v);
  }, []);
  const [loopNo, setLoopNo] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const [mirror, setMirror] = useState(false);
  const loopRange = useRef<[number, number] | null>(null);
  // a practice span from the feedback ("2카운트 전부터 천천히 반복"); wins over the 8-count loop
  const [spanLoop, setSpanLoop] = useState<[number, number] | null>(null);
  // another person's feedback: the previous person's practice loop no longer applies
  const setWho = useCallback((m: string | null) => {
    setWhoState(m);
    setSpanLoop((x) => {
      if (x) {
        loopRange.current = null;
        setRate(1);
      }
      return null;
    });
  }, []);

  const bars = useMemo(() => barsOf(sheet), [sheet]);
  const order = useMemo(() => stageOrder(sheet), [sheet]);
  const spots = useMemo(() => stagePositions(sheet), [sheet]);
  const ci = countAt(sheet, t);
  const cur = sheet.counts[ci];
  const bi = Math.max(0, bars.findIndex((b) => b.bar === cur?.bar));
  const bar = bars[bi];
  const fixes = useMemo(() => (bar ? fixesInBar(sheet, bar).filter((f) => !who || f.member === who) : []), [sheet, bar, who]);
  const offs = useMemo(() => bars.map((b) => barScore(sheet, b, who).off), [bars, sheet, who]);
  const teamAvg = useMemo(() => {
    const v = Object.entries(sheet.summary)
      .filter(([m, x]) => !isRoleExemptMember(sheet, m) && x.judged > 0)
      .map(([, x]) => x);
    return v.length ? v.reduce((a, x) => a + x.matchOrNear, 0) / v.length : null;
  }, [sheet]);
  const nextOff = useMemo(() => {
    for (let k = 1; k < bars.length; k++) {
      const j = (bi + k) % bars.length;
      if (offs[j] > 0) return bars[j];
    }
    return undefined;
  }, [bars, bi, offs]);

  // follow the video smoothly while it plays; jump back at the end of a looped 8-count
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const v = video.current;
      if (v) {
        const r = loopRange.current;
        if (r && v.currentTime >= Math.min(r[1], (v.duration || Infinity) - 0.05)) v.currentTime = r[0] + 0.01;
        setT(v.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const seek = useCallback((sec: number) => {
    // jumping somewhere else ends a practice loop that does not cover it
    const r = loopRange.current;
    if (r && (sec < r[0] - 0.05 || sec > r[1])) {
      setSpanLoop(null);
      setLoopNo(null);
      loopRange.current = null;
    }
    const v = video.current;
    if (v) {
      v.pause();
      v.currentTime = sec + 0.01;
    }
    setT(sec + 0.01);
  }, []);
  const seekCount = useCallback((i: number) => seek(sheet.counts[i].t), [seek, sheet]);
  const goBar = useCallback((b: Bar | undefined) => b && seek(sheet.counts[b.idx[0]].t), [seek, sheet]);
  const togglePlay = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  }, []);
  const toVideo = useCallback(() => {
    const top = video.current?.getBoundingClientRect().top ?? 0;
    if (top < 0 || top > window.innerHeight * 0.5) window.scrollTo({ top: top + window.scrollY - 80, behavior: 'smooth' });
  }, []);
  /** jump to an 8-count and loop it at 0.75x: "practise this one" */
  const practise = useCallback(
    (b: Bar) => {
      goBar(b);
      setSpanLoop(null);
      setLoopNo(b.bar);
      setRate(0.75);
      toVideo();
    },
    [goBar, toVideo],
  );
  /** loop a stretch of the song at half speed and play it: the feedback's "천천히 반복" */
  const practiseSpan = useCallback(
    (span: [number, number]) => {
      setLoopNo(null);
      setSpanLoop(span);
      loopRange.current = span;
      setRate(0.5);
      const v = video.current;
      if (v) {
        v.currentTime = span[0] + 0.01;
        v.playbackRate = 0.5;
        void v.play();
      }
      setT(span[0]);
      toVideo();
    },
    [toVideo],
  );

  // space plays/pauses, arrow keys step by count, shift+arrow by 8-count
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.target instanceof HTMLElement && (e.target.getAttribute('role') === 'radio' || e.target instanceof HTMLVideoElement)) return;
      if (e.key === ' ' && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLVideoElement)) {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      if (e.shiftKey) goBar(bars[bi + step]);
      else if (sheet.counts[ci + step]) seekCount(ci + step);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bars, bi, ci, goBar, seekCount, sheet, togglePlay]);

  useEffect(() => {
    if (video.current) video.current.playbackRate = rate;
  }, [rate]);

  // the video can finish loading before this component hydrates and miss onLoadedMetadata: seek once on mount
  useEffect(() => {
    const v = video.current;
    if (v && v.readyState >= 1 && Math.abs(v.currentTime - t) > 0.05) v.currentTime = t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // loop the 8-count that was current when looping was switched on (it does not drift to the next one)
  useEffect(() => {
    if (spanLoop) {
      loopRange.current = spanLoop;
      return;
    }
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
  }, [bars, loopNo, sheet, spanLoop]);

  if (!cur || !bar) return null;
  const curWave = waveSummary(sheet, bar.bar, who);
  const { main, sub } = splitTitle(title ?? clipId);
  const span = sheet.counts[sheet.counts.length - 1].t - sheet.counts[0].t;
  const playX = ((bi + (ci - bar.idx[0] + 0.5) / bar.idx.length) / bars.length) * 100;

  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1 className={s.title}>{main}</h1>
        <p className={s.meta}>
          {sub ? `${sub} · ` : ''}
          {sheet.members.length}명 · 분석한 구간 {duration(span)}
        </p>
      </header>

      <MemberPicker clipId={clipId} sheet={sheet} order={order} who={who} onWho={setWho} />

      <div className={f.layout}>
        <div className={f.stage}>
          <div className={s.videoBox}>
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
            onSeeked={() => {
              const v = video.current;
              if (!v) return;
              setT(v.currentTime);
              const r = loopRange.current;
              if (spanLoop && r && (v.currentTime < r[0] - 0.05 || v.currentTime > r[1] + 0.05)) {
                setSpanLoop(null);
                loopRange.current = null;
              }
            }}
            onEnded={() => {
              const v = video.current;
              const r = loopRange.current;
              if (v && r) {
                v.currentTime = r[0] + 0.01;
                void v.play();
              }
            }}
            onRateChange={() => video.current && setRate(video.current.playbackRate)}
            onLoadedMetadata={() => {
              if (video.current) {
                video.current.currentTime = t;
                video.current.playbackRate = rate;
              }
            }}
          />
          {pose && <PoseOverlay video={video} clipId={clipId} sheet={sheet} countIndex={ci} who={who} mirror={mirror} />}
          </div>
          <div className={s.tools} role="group" aria-label="연습 도구">
            <button type="button" className={`${s.tool} ${s.play}`} onClick={togglePlay} aria-label={playing ? '멈춤 (스페이스)' : '재생 (스페이스)'}>
              {playing ? '멈춤' : '재생'}
            </button>
            {spanLoop ? (
              <button type="button" className={s.tool} aria-pressed onClick={() => setSpanLoop(null)}>
                고른 장면 반복 중 · 끄기
              </button>
            ) : (
              <button type="button" className={s.tool} aria-pressed={loopNo !== null} onClick={() => setLoopNo((x) => (x === null ? bar.bar : null))}>
                {loopNo !== null ? `${loopNo}번째 8카운트 반복 중` : '이 8카운트 반복'}
              </button>
            )}
            <span className={s.toolGroup} role="radiogroup" aria-label="재생 속도">
              {[0.5, 0.75, 1].map((r) => (
                <button key={r} type="button" role="radio" aria-checked={rate === r} className={s.tool} onClick={() => setRate(r)}>
                  {r === 1 ? '보통 속도' : `${r}배`}
                </button>
              ))}
            </span>
            <button type="button" className={s.tool} aria-pressed={mirror} onClick={() => setMirror((x) => !x)} title="거울 보듯 좌우를 뒤집어요">
              거울 모드
            </button>
            <button type="button" className={s.tool} aria-pressed={pose} onClick={() => setPose((x) => !x)} title="영상 위에 관절 선과 번호를 그려요">
              관절 선
            </button>
          </div>
          <p className={f.nowLine} aria-live={playing ? 'off' : 'polite'}>
            지금 <b>{bar.bar}번째 8카운트</b>의 <b>{cur.count}카운트</b>
          </p>
          {curWave && (
            <div className={s.waveBanner} data-place="stage" data-tone={curWave.tone} aria-live={playing ? 'off' : 'polite'}>
              <p className={s.waveBannerText}>{curWave.barText}</p>
              {curWave.timingLine && <p className={s.waveBannerTiming}>{curWave.timingLine}</p>}
            </div>
          )}
          <BarStrip sheet={sheet} bars={bars} bi={bi} playX={playX} who={who} onBar={goBar} />
        </div>

        <aside className={f.side}>
          {who ? (
            <MemberFeedback key={who} clipId={clipId} sheet={sheet} member={who} onPractise={practiseSpan} />
          ) : (
            <TeamFeedback clipId={clipId} sheet={sheet} teamAvg={teamAvg} onPractise={practiseSpan} onWho={setWho} />
          )}
        </aside>
      </div>

      <details className={f.details}>
        <summary>
          자세히 보기<span>8카운트마다 확인할 동작, 대형, 사진 악보</span>
        </summary>
        <div className={s.main}>
          <div>
            <StageMap sheet={sheet} order={order} spots={spots} who={who} onWho={setWho} teamAvg={teamAvg} />
          </div>
          <aside aria-live={playing ? 'off' : 'polite'}>
            <div className={s.counter}>
              <p className={s.counterLine}>
                <span className={s.counterNum}>{bar.bar}</span>번째 8카운트
                <span className={s.counterNum}>{cur.count}</span>카운트
              </p>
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
            <p className={s.label}>{who ? `${who}번이 확인할 동작` : '확인할 동작'}</p>
            <FixList clipId={clipId} crops={crops} sheet={sheet} fixes={fixes} who={who} shown={who ? 4 : 3} barNum={bar.bar} phase={barPhase(sheet, bar.bar)} onSeek={seekCount} />
            {nextOff && (
              <button type="button" className={s.jump} onClick={() => goBar(nextOff)}>
                {who ? `${who}번이 ` : ''}다음에 어긋난 곳으로 ({nextOff.bar}번째 8카운트)
              </button>
            )}
            <FormationCard sheet={sheet} bar={bar.bar} who={who} view={view} onView={setView} />
          </aside>
        </div>

        {who && <MemberReport clipId={clipId} crops={crops} sheet={sheet} member={who} onSeek={seekCount} onPractise={practise} view={view} />}

        <PhotoScore clipId={clipId} sheet={sheet} crops={crops} bar={bar} ci={ci} who={who} onPick={seekCount} />
      </details>

      <footer className={s.foot}>
        <p>
          팔 모양은 영상에서 추정한 3D 자세를 응원 기본 동작으로 읽은 결과라 틀릴 수 있어요. 대표 동작은 각 파트에서 가장 많은 사람이 한 동작이고
          {sheet.refMember ? `, 표가 갈리면 ${sheet.refMember}번을 따라요.` : '요.'} 일부러 다르게 하는 안무(캐논, 파트)도 어긋남으로 잡힐 수 있으니 영상으로 꼭
          확인하세요.
          {sheet.formation ? ' 대형 자리는 영상에서 바닥을 추정해 잰 거라 수십 cm는 틀릴 수 있어요.' : ''}
        </p>
        <Link href={`/analyze/${encodeURIComponent(clipId)}?view=classic`} className={s.textLink}>
          예전 분석 화면 보기
        </Link>
      </footer>
    </div>
  );
}
