'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IdsV1 } from '@kc/shared-domain';
import { fetchBundle } from '@/lib/analysis/load-client';
import { describeIssue, worstMoments } from '@/lib/analysis/drill';
import { computeHud, teamPracticePoints } from '@/lib/analysis/hud';
import { memberName, nextMemberId, withExclude, withMerge, withRename, withSplit } from '@/lib/analysis/ids';
import { roleExemptMembers, withRoleDecision, type RoleDecision } from '@/lib/analysis/role-exempt';
import { barRange, buildModel, neighbourCountTime, windowAt, type AnalysisModel } from '@/lib/analysis/model';
import { buildScene } from '@/lib/analysis/scene';
import { formatTime } from '@/lib/analysis/format';
import { GRADE_LABELS_KO, gradeInk } from '@/lib/overlay/grades';
import { IdEditor } from './IdEditor';
import { InfoPopover } from './InfoPopover';
import { FormationCard } from './Minimap';
import { MetricCards } from './MetricCards';
import { MemberDrawer, PracticePoints } from './MemberPanels';
import { ResultCard } from './ResultCard';
import { floorProblem, initialDraft, orderCorners, type Pt } from '@/lib/analysis/floor-calib';
import { withSpanExcluded, withSpanRestored } from '@/lib/analysis/id-exclude';
import type { IdSpanRow } from '@/lib/analysis/id-uncertain';
import { FloorCalibLayer } from './FloorCalibLayer';
import { FloorCalibPanel } from './FloorCalibPanel';
import { IdUncertainCard } from './IdUncertainCard';
import { RoleExemptCards } from './RoleExemptCards';
import { useReapply } from './useReapply';
import { Stage, type PickInfo } from './Stage';
import { ComparePill, TeamCard } from './TeamCard';
import { ReferenceCard } from './ReferenceCard';
import { useReference } from './useReference';
import { Timeline } from './Timeline';
import { KeyHints, Transport, type ToggleState } from './Transport';
import { ToolsMenu, type ViewState } from './ToolsMenu';
import { IdNotice, IdReviewSheet } from './ReviewSheet';
import { useMetronome } from './useMetronome';
import { useTransport } from './useTransport';

interface Loaded {
  model: AnalysisModel;
  ids: IdsV1;
  hasVideo: boolean;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

async function fetchLoaded(clipId: string): Promise<Loaded> {
  const { analysis, ids, hasVideo } = await fetchBundle(clipId);
  return { model: buildModel(analysis), ids, hasVideo };
}

export function PlayerClient({ clipId }: { clipId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The player is a dark review room (DESIGN.md, round 3): switch the page tokens while it is mounted.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('theme-dark');
    return () => root.classList.remove('theme-dark');
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchLoaded(clipId).then(
      (l) => {
        if (!cancelled) setLoaded(l);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [clipId]);

  // After `kc-analyze reapply` the analysis changed on disk: swap the model in place (the playhead and view state stay).
  const reload = useCallback(async () => {
    setLoaded(await fetchLoaded(clipId));
  }, [clipId]);

  if (error) {
    return (
      <div className="mx-auto grid max-w-md place-items-center gap-4 px-6 py-32 text-center">
        <div className="text-[18px] font-bold">영상을 열 수 없습니다</div>
        <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-muted">{error}</p>
        <Link href="/" className="btn">라이브러리로 돌아가기</Link>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div className="grid h-[calc(100dvh-48px)] place-items-center">
        <div className="flex items-center gap-3 text-[13px] text-muted">
          <span className="size-4 animate-spin rounded-full border-2 border-line2 border-t-accent" />
          분석 결과를 불러오는 중…
        </div>
      </div>
    );
  }
  return <Player key={clipId} clipId={clipId} initial={loaded} onReload={reload} />;
}

/** `/analyze/<clip>/member/<id>`; while a reference clip is on, its id, shift and mirror travel along so the card uses it too */
function practiceHrefOf(clipId: string, memberId: string, ref: { source: { id: string } | null; manual: number; mirror: boolean } | null): string {
  const base = `/analyze/${encodeURIComponent(clipId)}/member/${encodeURIComponent(memberId)}`;
  if (!ref?.source) return base;
  const q = new URLSearchParams({ ref: ref.source.id, refShift: String(ref.manual) });
  if (ref.mirror) q.set('refMirror', '1');
  return `${base}?${q.toString()}`;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

function Player({ clipId, initial, onReload }: { clipId: string; initial: Loaded; onReload: () => Promise<void> }) {
  const baseModel = initial.model;
  // Reference comparison (kc-eval): while it is on, the whole player shows the reference-mode judgements instead.
  const reference = useReference(baseModel.analysis, clipId);
  const refModel = useMemo(() => (reference.comparison ? buildModel(reference.comparison.analysis) : null), [reference.comparison]);
  const model = reference.active && refModel ? refModel : baseModel;
  const refDiff = useMemo(() => {
    if (!reference.active || !reference.comparison) return null;
    return Uint8Array.from(reference.comparison.windows, (w) => (w.skipped ? 2 : w.differs ? 1 : 0));
  }, [reference.active, reference.comparison]);
  const a = model.analysis;
  const duration = a.source.duration;
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageWrapRef = useRef<HTMLDivElement>(null);

  const [hasVideo, setHasVideo] = useState(initial.hasVideo);
  const [ids, setIds] = useState<IdsV1>(initial.ids);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [view, setView] = useState<ViewState>({ detail: false, big: false });
  const [sheet, setSheet] = useState(false);
  const [toggles, setToggles] = useState<ToggleState>({ skeleton: true, labels: true, fx: true, memberColor: false, slow: false, loop: false, metronome: false, editor: false });
  const [focusId, setFocusId] = useState<string | null>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [pick, setPick] = useState<PickInfo | null>(null);
  const [resultDismissed, setResultDismissed] = useState(false);
  const [loopBar, setLoopBar] = useState<number | null>(null);

  const transportCore = useTransport({ videoRef, hasVideo, duration, loop: null });
  // The loop range depends on the current bar; keep it fresh via a second hook parameter.
  const { timeRef, time, playing, rate, ended, play, pause, toggle, seek, setRate } = transportCore;

  // Deep links for QA / sharing: ?t=12.4&mode=coach&open=m2&focus=m2&editor=1
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = Number(q.get('t'));
    if (q.get('t') !== null && Number.isFinite(t)) seek(t);
    if (q.get('mode') === 'coach') setView((v) => ({ ...v, big: true }));
    if (q.get('mode') === 'detail') setView((v) => ({ ...v, detail: true }));
    if (q.get('review') === '1') setSheet(true);
    const open = q.get('open');
    if (open && model.memberById.has(open)) setDrawerId(open);
    const focus = q.get('focus');
    if (focus && model.memberById.has(focus)) setFocusId(focus);
    if (q.get('editor') === '1') setToggles((p) => ({ ...p, editor: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Loop: lock onto the bar that is current when looping is switched on.
  const loopRange = useMemo(() => {
    if (!toggles.loop || loopBar === null) return null;
    const r = barRange(model, loopBar);
    return r ? { start: r.t0, end: r.t1 } : null;
  }, [toggles.loop, loopBar, model]);
  const loopRangeRef = useRef(loopRange);
  loopRangeRef.current = loopRange;
  useEffect(() => {
    if (!loopRange || !playing) return;
    const id = window.setInterval(() => {
      const r = loopRangeRef.current;
      if (r && timeRef.current >= r.end) seek(r.start);
    }, 30);
    return () => window.clearInterval(id);
  }, [loopRange, playing, seek, timeRef]);

  useMetronome({ enabled: toggles.metronome, playing, rate, beats: a.audio.beats, downbeats: a.audio.downbeats, timeRef });

  const wiRaw = windowAt(model, time);
  // After the last judged half-beat keep showing the final state instead of blanking the HUD.
  const lastWin = model.windows[model.windows.length - 1];
  const wi = wiRaw >= 0 ? wiRaw : lastWin && time >= lastWin.t1 ? model.windows.length - 1 : -1;
  const nameOf = useCallback(
    (id: string) => {
      const m = model.memberById.get(id);
      return m ? memberName(m, ids) : id;
    },
    [model, ids],
  );
  const hud = useMemo(() => computeHud(model, time, wi, nameOf), [model, time, wi, nameOf]);
  const scene = useMemo(() => buildScene(model, ids, time), [model, ids, time]);

  const tallies = useMemo(() => {
    const t = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
    for (let i = 0; i <= wi && i < model.windows.length; i++) {
      const g = model.windows[i].team.grade;
      if (g) t[g]++;
    }
    return t;
  }, [model, wi]);

  const teamPoints = useMemo(
    () =>
      teamPracticePoints(model, 3).map((p) => {
        const w = model.windows.find((x) => x.t0 === p.t);
        const mj = w && p.memberId ? w.members[p.memberId] : null;
        return { ...p, detail: mj ? describeIssue(model, mj) : undefined };
      }),
    [model],
  );
  const focusPoints = useMemo(
    () => (focusId ? worstMoments(model, focusId, 3).map((c) => ({ t: c.t, bar: c.bar, count: c.count, total: c.total, memberId: focusId, detail: c.detail })) : null),
    [model, focusId],
  );

  const toggleFlag = useCallback(
    <K extends keyof ToggleState>(key: K) => {
      setToggles((prev) => ({ ...prev, [key]: !prev[key] }));
      if (key === 'slow') setRate(toggles.slow ? 1 : 0.5);
      if (key === 'loop' && !toggles.loop) {
        const c = model.analysis.audio.counts;
        const idx = c.findLastIndex((x) => x.t <= timeRef.current + 0.01);
        setLoopBar(idx >= 0 ? c[idx].bar : (c[0]?.bar ?? 0));
      }
      if (key === 'editor') setPick(null);
    },
    [model, setRate, timeRef, toggles.loop, toggles.slow],
  );

  // Keep the loop on the bar the playhead is in only when the user hops bars manually.
  const seekAndRelock = useCallback(
    (t: number) => {
      seek(t);
      if (toggles.loop) {
        const c = model.analysis.audio.counts;
        const idx = c.findLastIndex((x) => x.t <= t + 0.01);
        if (idx >= 0) setLoopBar(c[idx].bar);
      }
    },
    [model, seek, toggles.loop],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const t = neighbourCountTime(model, timeRef.current, e.key === 'ArrowRight' ? 1 : -1);
        if (t !== null) {
          pause();
          seekAndRelock(t);
        }
      } else if (e.key === ',' || e.key === '.') {
        e.preventDefault();
        pause();
        seek(timeRef.current + (e.key === '.' ? 1 : -1) / a.source.analysisFps);
      } else if (e.key === 'Escape') {
        setPick(null);
        setDrawerId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [a.source.analysisFps, model, pause, seek, seekAndRelock, timeRef, toggle]);

  // ID persistence
  const saveTimer = useRef<number | null>(null);
  const [stale, setStale] = useState(false); // ids.json changed in the editor and the scores have not been recalculated yet
  const commitIds = useCallback(
    (next: IdsV1) => {
      setIds(next);
      setStale(true);
      setSaveState('saving');
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(async () => {
        try {
          const res = await fetch(`/api/library/${encodeURIComponent(clipId)}/ids`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
          setSaveState(res.ok ? 'saved' : 'error');
        } catch {
          setSaveState('error');
        }
      }, 350);
    },
    [clipId],
  );

  // Role-exempt decisions are saved at once (no debounce), then the judgements are recomputed on the server.
  const reapply = useReapply(clipId, async () => {
    await onReload();
    setStale(false);
  });
  const commitIdsNow = useCallback(
    async (next: IdsV1): Promise<boolean> => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      setIds(next);
      setSaveState('saving');
      try {
        const res = await fetch(`/api/library/${encodeURIComponent(clipId)}/ids`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
        setSaveState(res.ok ? 'saved' : 'error');
        return res.ok;
      } catch {
        setSaveState('error');
        return false;
      }
    },
    [clipId],
  );
  const decideRole = useCallback(
    async (member: string, decision: RoleDecision) => {
      const ok = await commitIdsNow(withRoleDecision(ids, member, decision));
      if (decision !== 'reset') setFocusId((f) => (f === member ? null : f)); // the preview highlight has done its job
      if (ok) reapply.request();
      else reapply.fail('선택을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    },
    [commitIdsNow, ids, reapply],
  );
  const excludeSpan = useCallback(
    async (row: IdSpanRow) => {
      const ok = await commitIdsNow(withSpanExcluded(ids, row.memberId, row.t0, row.t1));
      if (ok) reapply.request();
      else reapply.fail('선택을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    },
    [commitIdsNow, ids, reapply],
  );
  const restoreSpan = useCallback(
    async (parkedId: string) => {
      const ok = await commitIdsNow(withSpanRestored(ids, parkedId));
      if (ok) reapply.request();
      else reapply.fail('선택을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    },
    [commitIdsNow, ids, reapply],
  );
  // --- 무대 바닥 맞추기: 4 clicked floor points + real size -> `reapply` with the floor
  const [calib, setCalib] = useState<{ points: Pt[]; wText: string; dText: string } | null>(null);
  const [calibApplying, setCalibApplying] = useState(false);
  const startCalib = useCallback(() => {
    pause();
    const d = initialDraft(a.floor);
    setCalib({ points: d.points, wText: String(d.stageW), dText: String(d.stageD) });
    setCalibApplying(false);
    setToggles((p) => ({ ...p, editor: false }));
    setPick(null);
  }, [a.floor, pause]);
  const calibSize = calib ? { w: Number(calib.wText.replace(',', '.')), d: Number(calib.dText.replace(',', '.')) } : null;
  const applyCalib = useCallback(() => {
    if (!calib || !calibSize) return;
    const ordered = orderCorners(calib.points);
    if (!ordered || floorProblem({ points: calib.points, stageW: calibSize.w, stageD: calibSize.d })) return;
    setCalibApplying(true);
    reapply.requestFloor({ points: ordered, stageW: calibSize.w, stageD: calibSize.d });
  }, [calib, calibSize, reapply]);
  const autoFloor = useCallback(() => {
    setCalibApplying(true);
    reapply.requestFloor('auto');
  }, [reapply]);
  // close the mode when the recalculation that applied the floor has finished without an error
  useEffect(() => {
    if (!calibApplying || reapply.state.running) return;
    setCalibApplying(false);
    if (!reapply.state.error) setCalib(null);
  }, [calibApplying, reapply.state.running, reapply.state.error]);
  const exempt = useMemo(() => roleExemptMembers(a.events.roleExempt, ids), [a, ids]);

  const bounds = (() => {
    const r = stageWrapRef.current?.getBoundingClientRect();
    return { w: r?.width ?? 800, h: r?.height ?? 500 };
  })();

  const practiceRef = reference.active && reference.source?.kind === 'clip' ? reference : null;
  const big = view.big;
  const detail = view.detail;
  const showResult = ended && !playing && !resultDismissed;
  useEffect(() => {
    if (playing) setResultDismissed(false);
  }, [playing]);

  const title = a.source.title ?? clipId;
  const flags = useMemo(
    () => ({ skeleton: toggles.skeleton, labels: toggles.labels, fx: toggles.fx, colorMode: toggles.memberColor ? ('member' as const) : ('grade' as const), focusId, editor: toggles.editor, selectedId: pick?.person.id ?? null }),
    [toggles, focusId, pick],
  );
  const points = focusPoints ?? teamPoints;
  const marks = useMemo(() => points.map((p, i) => ({ t: p.t, n: i + 1 })), [points]);
  const focusName = focusId ? nameOf(focusId) : null;
  const showReference = detail || reference.active || !!reference.source;
  const openSheet = useCallback(() => {
    setDrawerId(null);
    setSheet(true);
  }, []);
  const openDrawer = useCallback((id: string) => {
    setSheet(false);
    setDrawerId(id);
  }, []);
  const closeSheet = useCallback(() => setSheet(false), []);

  const { main: titleMain, sub: titleSub } = splitTitle(title);
  return (
    <div className={`relative flex flex-col bg-bg text-fg lg:grid lg:h-[calc(100dvh-48px)] lg:grid-rows-[auto_minmax(0,1fr)_auto_auto] lg:overflow-hidden ${big ? 'lg:grid-cols-[minmax(0,1fr)_420px]' : 'lg:grid-cols-[minmax(0,1fr)_348px]'}`}>
      {/* Header: what this is, then the two quiet menus */}
      <header className="flex min-h-14 items-center gap-2 border-b border-line px-2 py-2 sm:px-3 lg:col-start-1 lg:row-start-1">
        <Link href="/" className="grid size-8 shrink-0 place-items-center rounded-md text-muted transition-colors duration-100 hover:bg-subtle hover:text-fg" aria-label="라이브러리로">
          <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M10 3.5 5.5 8l4.5 4.5" />
          </svg>
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[15px] font-[600] leading-snug tracking-[-0.01em]">{titleMain}</h1>
          <div className="flex min-w-0 items-center gap-1.5 text-[12px] tabular-nums text-muted">
            {titleSub && <span className="hidden min-w-0 truncate sm:inline">{titleSub}</span>}
            {titleSub && <span className="hidden text-faint sm:inline">·</span>}
            <span className="shrink-0">{a.members.length}명</span>
            <span className="text-faint">·</span>
            <span className="shrink-0">{formatTime(duration, 0)}</span>
            <span className="text-faint">·</span>
            <span className="shrink-0">{a.audio.bpm.toFixed(0)} BPM</span>
            {!hasVideo && (
              <>
                <span className="text-faint">·</span>
                <span className="shrink-0 text-faint" title="영상 파일이 없어 분석한 관절로 만든 무대를 보여줘요">영상 없음</span>
              </>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center">
          {detail && (
            <span className="hidden xl:inline-flex">
              <ComparePill hud={hud} />
            </span>
          )}
          <InfoPopover model={model} />
          <ToolsMenu toggles={toggles} view={view} onToggle={toggleFlag} onView={setView} onCalibrate={hasVideo ? startCalib : undefined} />
        </div>
      </header>

      {/* Video, edge to edge */}
      <div ref={stageWrapRef} className="relative aspect-video w-full flex-none overflow-hidden bg-stage lg:col-start-1 lg:row-start-2 lg:aspect-auto lg:min-h-[220px]">
        <Stage
          model={model}
          ids={ids}
          timeRef={timeRef}
          videoRef={videoRef}
          videoSrc={hasVideo ? `/api/library/${encodeURIComponent(clipId)}/video` : null}
          flags={flags}
          onPick={setPick}
          onVideoError={() => setHasVideo(false)}
          onTogglePlay={toggle}
        >
          {calib && hasVideo && (
            <FloorCalibLayer
              videoRef={videoRef}
              sourceSize={{ width: a.source.width, height: a.source.height }}
              points={calib.points}
              stageW={calibSize?.w ?? Number.NaN}
              stageD={calibSize?.d ?? Number.NaN}
              onPoints={(points) => setCalib((c) => (c ? { ...c, points } : c))}
              onCancel={() => !reapply.state.running && setCalib(null)}
            />
          )}
          {toggles.editor && (
            <div data-stage-ui className="absolute left-3 top-3 z-10 flex max-w-[calc(100%-24px)] items-center gap-3 rounded-md bg-raised py-1.5 pl-3 pr-1.5 text-[12.5px] text-fg shadow-[var(--shadow-pop)]">
              <span className="min-w-0">
                사람 번호 고치기
                <span className="hidden text-muted sm:inline"> · 영상 속 사람을 눌러 멤버를 연결하거나 빼요</span>
              </span>
              <button type="button" className="btn-quiet !h-7 shrink-0 !text-[12px]" onClick={() => toggleFlag('editor')}>
                끝내기
              </button>
            </div>
          )}
          {(stale || toggles.editor) && saveState !== 'idle' && (
            <div data-stage-ui className="absolute bottom-3 left-3 z-10 max-w-[70%] rounded-md bg-raised px-3 py-2 text-[12px] leading-snug text-muted shadow-[var(--shadow-pop)]">
              {saveState === 'saving' ? '저장 중…' : saveState === 'error' ? '저장하지 못했습니다' : '저장됨'}
              {stale && saveState !== 'saving' && (
                <span className="ml-2 font-[550] text-warn">
                  {reapply.state.running ? '점수를 다시 계산하는 중…' : '점수에는 아직 반영 전이에요'}
                  {!reapply.state.running && (
                    <button type="button" className="ml-2 underline" onClick={reapply.request} data-testid="stale-apply">지금 반영하기</button>
                  )}
                </span>
              )}
            </div>
          )}
          {pick && toggles.editor && (
            <IdEditor
              model={model}
              ids={ids}
              person={pick.person}
              x={pick.x}
              y={pick.y}
              bounds={bounds}
              onClose={() => setPick(null)}
              onMerge={(raw, to) => {
                commitIds(withMerge(ids, raw, to));
                setPick(null);
              }}
              onRename={(id, name) => commitIds(withRename(ids, id, name))}
              onExclude={(raw, ex) => {
                commitIds(withExclude(ids, raw, ex));
                setPick(null);
              }}
              onSplit={(id) => {
                commitIds(withSplit(ids, id, timeRef.current, nextMemberId([...model.members.map((m) => m.id), ...ids.split.map((s) => s.newId)])));
                setPick(null);
              }}
            />
          )}
          {showResult && (
            <ResultCard
              model={model}
              ids={ids}
              onClose={() => setResultDismissed(true)}
              onReplay={() => {
                setResultDismissed(true);
                seek(0);
                play();
              }}
              onBest={
                model.bestBar !== null
                  ? () => {
                      const r = barRange(model, model.bestBar as number);
                      setResultDismissed(true);
                      if (r) {
                        seek(r.t0);
                        play();
                      }
                    }
                  : null
              }
            />
          )}
        </Stage>
      </div>

      <div className="border-b border-line lg:col-start-1 lg:row-start-3 lg:border-t">
        <Transport playing={playing} time={time} duration={duration} count={hud.count} toggles={toggles} onToggle={toggleFlag} onPlay={toggle} />
      </div>

      {/* Timeline: team score + one lane per member */}
      <section className="px-3 pb-3 pt-3 sm:px-4 lg:col-start-1 lg:row-start-4" data-testid="timeline-panel">
        <Timeline
          model={model}
          ids={ids}
          timeRef={timeRef}
          duration={duration}
          onSeek={seekAndRelock}
          refDiff={refDiff}
          detail={detail}
          marks={marks}
          focusId={focusId}
          exempt={exempt}
          onOpenMember={openDrawer}
        />
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-faint" data-testid="timeline-legend">
          {(['PERFECT', 'GREAT', 'GOOD', 'MISS'] as const).map((g) => (
            <span key={g} className="flex items-center gap-1.5">
              <span className="size-1.5 rounded-full" style={{ background: gradeInk(g) }} />
              {GRADE_LABELS_KO[g]}
              {detail && <span className="tabular-nums text-muted">{tallies[g]}</span>}
            </span>
          ))}
          <span className="hidden sm:inline">한 줄이 멤버 한 명, 한 칸이 반 박 · 이름을 누르면 멤버 카드</span>
          {detail && <KeyHints className="ml-auto hidden lg:flex" />}
        </div>
      </section>

      {/* Rail: the result and what to practise; one scroll, hairlines between sections */}
      <aside className="side-stack flex min-h-0 flex-col border-t border-line bg-surface lg:col-start-2 lg:row-span-4 lg:row-start-1 lg:overflow-y-auto lg:border-l lg:border-t-0 [&>*]:shrink-0">
        {calib && calibSize && (
          <FloorCalibPanel
            floor={a.floor}
            points={calib.points}
            stageW={calibSize.w}
            stageD={calibSize.d}
            wText={calib.wText}
            dText={calib.dText}
            running={reapply.state.running}
            startedAt={reapply.state.startedAt}
            onSize={(field, text) => setCalib((c) => (c ? { ...c, [field === 'w' ? 'wText' : 'dText']: text } : c))}
            onUndoPoint={() => setCalib((c) => (c ? { ...c, points: c.points.slice(0, -1) } : c))}
            onClear={() => setCalib((c) => (c ? { ...c, points: [] } : c))}
            onApply={applyCalib}
            onCancel={() => setCalib(null)}
            onAuto={autoFloor}
          />
        )}
        <TeamCard hud={hud} summary={a.summary} big={big} detail={detail} />

        <RoleExemptCards
          model={model}
          ids={ids}
          reapply={reapply.state}
          focusId={focusId}
          onFocus={setFocusId}
          onSeek={seekAndRelock}
          onDecide={(m, d) => void decideRole(m, d)}
          onRetry={reapply.request}
          onDismissError={reapply.clearError}
        />

        <PracticePoints
          model={model}
          ids={ids}
          points={points}
          onSeek={seekAndRelock}
          big={big}
          title={focusName ? `${focusName} · 연습할 곳` : '연습할 곳'}
          sub={focusName ? `${focusName}의 점수가 가장 낮았던 순간이에요.` : undefined}
          onReset={focusName ? () => setFocusId(null) : undefined}
        />

        <IdNotice model={model} ids={ids} time={time} onOpen={openSheet} />

        {detail && (
          <section className="side-section" data-testid="now-section">
            <div className="flex items-center justify-between">
              <span className="rail-label cursor-help underline decoration-line2 decoration-dotted underline-offset-4" title="분석기가 곡을 소리 크기가 비슷한 8카운트끼리 묶어 A, B, C로 이름 붙였어요. 같은 글자는 비슷한 부분이에요.">
                지금 구간
              </span>
              {hud.section && <div className="text-[12px] tabular-nums text-faint">{hud.section.index + 1} / {hud.section.count}</div>}
            </div>
            <div className="mt-2 flex items-center gap-3">
              <div className="text-[15px] font-[600] tracking-[-0.01em]">{hud.section?.label ?? '구간 정보 없음'}</div>
              {hud.section && (
                <div className="h-px flex-1 bg-line2">
                  <div className="h-px bg-fg transition-[width] duration-150" style={{ width: `${hud.section.progress * 100}%` }} />
                </div>
              )}
            </div>
            <div className="mt-2 text-[12.5px] text-muted">
              다음 · {hud.next ? `${hud.next.label} · ${Math.max(1, Math.round(hud.next.inSec))}초 후` : '이 패턴이 끝까지 이어집니다'}
            </div>
          </section>
        )}
        {detail && (
          <>
            <MetricCards hud={hud} model={model} people={scene.people} />
            <FormationCard floor={a.floor} people={scene.people} targets={scene.targets} hud={hud} focusId={focusId} onCalibrate={hasVideo ? startCalib : undefined} />
          </>
        )}
        {showReference && <ReferenceCard reference={reference} base={baseModel.analysis} clipId={clipId} onSeek={seekAndRelock} />}
        <div className="px-3 py-2">
          <button
            type="button"
            className="flex w-full items-center justify-between rounded-md px-2 py-2.5 text-left text-[12.5px] text-muted transition-colors duration-100 hover:bg-subtle hover:text-fg"
            onClick={() => setView((v) => ({ ...v, detail: !v.detail }))}
            data-testid="show-detail"
          >
            {detail ? '간단히 보기' : '팔·다리·박자, 대형, 기준 안무 비교'}
            <span className="text-faint">{detail ? '‹' : '›'}</span>
          </button>
        </div>
      </aside>

      {sheet && (
        <IdReviewSheet
          model={model}
          ids={ids}
          onClose={closeSheet}
          onEditor={() => {
            if (!toggles.editor) toggleFlag('editor');
            setSheet(false);
          }}
        >
          <IdUncertainCard inSheet model={model} ids={ids} time={time} busy={reapply.state.running} onSeek={seekAndRelock} onExclude={(r) => void excludeSpan(r)} onRestore={(id) => void restoreSpan(id)} />
        </IdReviewSheet>
      )}

      {drawerId && (
        <MemberDrawer
          model={model}
          ids={ids}
          exempt={exempt}
          memberId={drawerId}
          time={time}
          focusId={focusId}
          onFocus={setFocusId}
          onSeek={seekAndRelock}
          onClose={() => setDrawerId(null)}
          practiceHref={practiceHrefOf(clipId, drawerId, practiceRef)}
        />
      )}
    </div>
  );
}

/** "[club] event - song" -> the song as the title, the rest as the subtitle (falls back to the whole string). */
function splitTitle(title: string): { main: string; sub: string | null } {
  const dash = title.lastIndexOf(' - ');
  if (dash > 0 && dash < title.length - 3) return { main: title.slice(dash + 3).trim(), sub: title.slice(0, dash).trim() };
  return { main: title, sub: null };
}
