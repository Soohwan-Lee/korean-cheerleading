'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { parseGenRoutineV1, type GenRoutineV1 } from '@kc/shared-domain';
import { GEN_WORK_STAGES, type CreateGenJobView, type GenStyle, type GenWorkStageId } from '@/lib/create/gen-params';
import {
  armsKo,
  clock,
  contiguousBarSpan,
  countAtTime,
  flatCounts,
  formationAt,
  formationKo,
  fractionalCountAtTime,
  fullBars,
  legsKo,
  nextPollDelayMs,
  timeOfCount,
} from '@/lib/create/routine-view';
import { FloorMap } from './FloorMap';
import { GenSheet } from './GenSheet';
import { SongPicker, type SongChoice } from './SongPicker';
import s from './create.module.css';

type Song = SongChoice;
interface Beats {
  counts: { t: number; bar: number; count: number }[];
  sections?: { start: number; end: number; label: string }[];
}

const LENGTHS = [2, 4, 8, 16];
const MEMBERS = [4, 5, 6, 7, 8, 9, 10, 11, 12];
const STYLES: { id: GenStyle; label: string; hint: string }[] = [
  { id: 'classic', label: '기본', hint: '카운트마다 동작을 골라 깔끔하게 맞춰요.' },
  {
    id: 'phrase',
    label: '실제 동작 기반 (시험 중)',
    hint: '응원단 영상 속 4카운트 동작을 통째로 가져와요. 몸통과 다리를 더 많이 쓰지만, 아직 사람이 확인하지 않았어요.',
  },
];
/** Short note for job summaries; empty for the default style. */
function styleNote(style: GenStyle | undefined): string {
  return style === 'phrase' ? ' · 실제 동작 기반' : '';
}
const STAGE_KO: Record<GenWorkStageId, string> = {
  prepare: '곡 박자 읽기',
  write: '팔 동작 짜기',
  library: '다리 동작과 이동 고르기',
  fit: '3D 몸에 동작 입히기',
  render: '영상 만들기',
};

export function CreateStudio() {
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [songId, setSongId] = useState('');
  const [beats, setBeats] = useState<Beats | null>(null);
  const [start, setStart] = useState<number | null>(null);
  const [length, setLength] = useState(4);
  const [members, setMembers] = useState(8);
  const [seed, setSeed] = useState(1);
  const [style, setStyle] = useState<GenStyle>('classic');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const posting = useRef(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<CreateGenJobView | null>(null);
  const [pollKey, setPollKey] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  const [pollError, setPollError] = useState<string | null>(null);
  const [recent, setRecent] = useState<CreateGenJobView[]>([]);

  const loadLists = useCallback(async (): Promise<Song[] | null> => {
    const [sr, jr] = await Promise.all([
      fetch('/api/songs', { cache: 'no-store' }).catch(() => null),
      fetch('/api/create/jobs', { cache: 'no-store' }).catch(() => null),
    ]);
    let list: Song[] | null = null;
    if (sr?.ok) {
      list = ((await sr.json()) as { songs: Song[] }).songs;
      setSongs(list);
      setSongId((cur) => cur || list?.find((x) => x.hasBeats)?.songId || '');
    }
    if (jr?.ok) setRecent(((await jr.json()) as { jobs: CreateGenJobView[] }).jobs.filter((j) => j.state === 'done'));
    return list;
  }, []);

  useEffect(() => {
    void loadLists();
    const q = new URLSearchParams(window.location.search).get('job');
    if (q) setJobId(q);
  }, [loadLists]);

  // the chosen song's 8-counts
  useEffect(() => {
    setBeats(null);
    if (!songId) return;
    let off = false;
    fetch(`/api/songs/${encodeURIComponent(songId)}/beats`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { audio?: Beats } | null) => {
        if (!off) setBeats(d?.audio ?? null);
      })
      .catch(() => !off && setBeats(null));
    return () => {
      off = true;
    };
  }, [songId]);

  const bars = useMemo(() => (beats ? fullBars(beats.counts) : []), [beats]);
  useEffect(() => {
    if (bars.length && (start === null || !bars.some((b) => b.bar === start))) setStart(bars[Math.min(1, bars.length - 1)].bar);
  }, [bars, start]);

  // follow a job
  useEffect(() => {
    if (!jobId) {
      setReconnecting(false);
      setPollError(null);
      return;
    }
    let off = false;
    let timer = 0;
    let failures = 0;
    setReconnecting(false);
    setPollError(null);
    const tick = async () => {
      const r = await fetch(`/api/create/jobs/${encodeURIComponent(jobId)}`, { cache: 'no-store' }).catch(() => null);
      if (off) return;
      if (r?.ok) {
        let j: CreateGenJobView | null = null;
        try {
          j = (await r.json()) as CreateGenJobView;
        } catch {
          j = null;
        }
        if (off) return;
        if (j) {
          failures = 0;
          setReconnecting(false);
          setPollError(null);
          setJob(j);
          if (j.state === 'queued' || j.state === 'running') timer = window.setTimeout(tick, nextPollDelayMs(0));
          else void loadLists();
          return;
        }
      }
      if (r && (r.status === 400 || r.status === 404)) {
        setReconnecting(false);
        setPollError('작업을 찾지 못했어요.');
        return;
      }
      failures++;
      if (failures >= 3) setReconnecting(true);
      timer = window.setTimeout(tick, nextPollDelayMs(failures));
    };
    void tick();
    return () => {
      off = true;
      window.clearTimeout(timer);
    };
  }, [jobId, pollKey, loadLists]);

  const showJob = useCallback(
    (id: string | null) => {
      if (id !== null && id === jobId) {
        if (!job) setPollKey((k) => k + 1);
        return;
      }
      setJobId(id);
      setJob(null);
      const url = new URL(window.location.href);
      if (id) url.searchParams.set('job', id);
      else url.searchParams.delete('job');
      window.history.replaceState(null, '', url);
    },
    [jobId, job],
  );

  async function post(p: { songId: string; startBar: number; bars: number; members: number; seed: number; style: GenStyle }) {
    if (posting.current) return;
    posting.current = true;
    setBusy(true);
    setSubmitError(null);
    try {
      const body = { songId: p.songId, startBar: p.startBar, bars: p.bars, members: p.members, seed: p.seed, style: p.style };
      const r = await fetch('/api/create/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const d = (await r.json()) as { jobId?: string; error?: string };
      if (!r.ok || !d.jobId) throw new Error(d.error ?? `요청이 거절됐어요 (${r.status}).`);
      setSeed(p.seed);
      showJob(d.jobId);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : '요청을 보내지 못했어요.');
      showJob(null);
    } finally {
      posting.current = false;
      setBusy(false);
    }
  }

  const span = useMemo(() => {
    if (start === null || !beats) return null;
    const run = contiguousBarSpan(bars, start, length);
    if (!run) return null;
    const sel = run.bars;
    const end = beats.counts.find((c) => c.bar === run.last + 1)?.t ?? sel[sel.length - 1].t;
    return { first: run.first, last: run.last, n: run.n, stoppedAtGap: run.stoppedAtGap, t0: sel[0].t, t1: end };
  }, [start, length, bars, beats]);

  const running = job && (job.state === 'queued' || job.state === 'running');

  return (
    <main className={s.page}>
      <h1 className={s.title}>안무 만들기</h1>
      <p className={s.intro}>
        곡에서 구간을 고르면 실제 응원단 영상에서 모은 동작으로 안무를 짜서 3D로 보여 줘요. 팔은 응원 기본 동작으로, 다리와
        이동은 실제 단원의 스텝으로 만들어요.
      </p>

      {!jobId && (
        <div className={s.steps}>
          <section className={s.step} data-done={songId ? 'true' : undefined} aria-labelledby="st-song">
            <span className={s.stepNo}>1</span>
            <h2 id="st-song" className={s.stepHead}>
              곡
            </h2>
            <div className={s.stepBody}>
              <SongPicker songs={songs} songId={songId} onPick={setSongId} reload={loadLists} />
            </div>
          </section>

          <section className={s.step} data-done={span ? 'true' : undefined} aria-labelledby="st-span">
            <span className={s.stepNo}>2</span>
            <h2 id="st-span" className={s.stepHead}>
              구간
            </h2>
            <div className={s.stepBody}>
              {!beats ? (
                <p className={s.hint}>{songId ? '곡의 박자를 불러오는 중…' : '먼저 곡을 골라 주세요.'}</p>
              ) : (
                <>
                  <p className={s.hint}>칸 하나가 8카운트예요. 같은 글자는 같은 음악이 다시 나오는 곳이에요. 시작할 칸을 누르고 길이를 고르세요.</p>
                  <SongRibbon bars={bars} sections={beats.sections ?? []} start={start} length={length} onPick={setStart} />
                  <div className={s.spanLine}>
                    <div className={s.chips} role="group" aria-label="길이">
                      {LENGTHS.map((n) => (
                        <button key={n} type="button" className={s.chip} aria-pressed={length === n} onClick={() => setLength(n)}>
                          {n}개
                        </button>
                      ))}
                    </div>
                    {span && (
                      <span className={s.spanText}>
                        <b>
                          {span.first === span.last ? `${span.first}번째 8카운트 (${span.n}개)` : `${span.first}~${span.last}번째 8카운트`}
                        </b>{' '}
                        · {clock(span.t0)}–{clock(span.t1)} ({Math.round(span.t1 - span.t0)}초)
                        {span.n < length && (span.stoppedAtGap ? ` · 연속 ${span.n}개까지만` : ` · ${span.n}개 (곡 끝까지만)`)}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          </section>

          <section className={s.step} data-done="true" aria-labelledby="st-members">
            <span className={s.stepNo}>3</span>
            <h2 id="st-members" className={s.stepHead}>
              인원
            </h2>
            <div className={s.stepBody}>
              <div className={s.chips} role="group" aria-label="인원">
                {MEMBERS.map((n) => (
                  <button key={n} type="button" className={s.chip} aria-pressed={members === n} onClick={() => setMembers(n)}>
                    {n}명
                  </button>
                ))}
              </div>
              <p className={s.hint}>무대 왼쪽부터 1번이에요. 1번과 {members}번처럼 좌우 짝은 거울처럼 같은 동작을 해요.</p>
            </div>
          </section>

          <section className={s.step} data-done="true" aria-labelledby="st-style">
            <span className={s.stepNo}>4</span>
            <h2 id="st-style" className={s.stepHead}>
              만드는 방식
            </h2>
            <div className={s.stepBody}>
              <div className={s.chips} role="group" aria-label="만드는 방식">
                {STYLES.map((o) => (
                  <button key={o.id} type="button" className={s.chip} aria-pressed={style === o.id} onClick={() => setStyle(o.id)}>
                    {o.label}
                  </button>
                ))}
              </div>
              <p className={s.hint}>{STYLES.find((o) => o.id === style)?.hint}</p>
            </div>
          </section>

          <div className={s.go}>
            <button
              type="button"
              className={s.primary}
              disabled={busy || !span}
              onClick={() => span && void post({ songId, startBar: span.first, bars: span.n, members, seed, style })}
            >
              안무 만들기
            </button>
            <span className={s.hint}>보통 3분쯤 걸려요. 그동안 다른 화면을 봐도 돼요.</span>
          </div>
          {submitError && <p className={s.error}>{submitError}</p>}
        </div>
      )}

      {jobId && !job && !pollError && <p className={s.hint}>불러오는 중…</p>}
      {jobId && !job && reconnecting && (
        <p className={s.hint} role="status">
          연결을 다시 시도하는 중
        </p>
      )}
      {jobId && !job && pollError && (
        <div className={s.work}>
          <p className={s.workWhat}>{pollError}</p>
          <div className={s.go}>
            <button type="button" className={s.primary} onClick={() => showJob(null)}>
              설정으로 돌아가기
            </button>
          </div>
        </div>
      )}
      {job && running && (
        <Working
          job={job}
          reconnecting={reconnecting}
          onCancel={() => void fetch(`/api/create/jobs/${encodeURIComponent(job.jobId)}`, { method: 'DELETE' })}
        />
      )}
      {job && (job.state === 'failed' || job.state === 'cancelled' || job.state === 'interrupted') && (
        <div className={s.work}>
          <p className={s.workTitle}>{job.state === 'failed' ? '만들다가 멈췄어요' : '만들기를 멈췄어요'}</p>
          {job.error && <p className={s.workWhat}>{job.error}</p>}
          <div className={s.go}>
            <button type="button" className={s.primary} onClick={() => showJob(null)}>
              설정으로 돌아가기
            </button>
          </div>
          {job.tail.length > 0 && <Log lines={job.tail} />}
        </div>
      )}
      {job?.state === 'done' && job.results && (
        <Result
          job={job}
          busy={busy}
          onAgain={() => {
            if (busy) return;
            setSongId(job.params.songId);
            setStart(job.params.startBar);
            setLength(job.params.bars);
            setMembers(job.params.members);
            setStyle(job.params.style ?? 'classic');
            void post({ ...job.params, style: job.params.style ?? 'classic', seed: job.params.seed + 1 });
          }}
          onBack={() => {
            setSongId(job.params.songId);
            setStart(job.params.startBar);
            setLength(job.params.bars);
            setMembers(job.params.members);
            setStyle(job.params.style ?? 'classic');
            showJob(null);
          }}
        />
      )}

      {!running && recent.length > 0 && (
        <section className={s.recent} aria-labelledby="recent-title">
          <h2 id="recent-title" className={s.recentTitle}>
            최근에 만든 안무
          </h2>
          <div className={s.recentList}>
            {recent.slice(0, 8).map((j) => (
              <button key={j.jobId} type="button" onClick={() => showJob(j.jobId)}>
                {j.params.songTitle} · {j.params.startBar}번째 8카운트부터 {j.params.bars}개 · {j.params.members}명 · {j.params.seed}번째 버전{styleNote(j.params.style)}
              </button>
            ))}
          </div>
        </section>
      )}
      <p className={s.foot}>
        <Link href="/create/classic">예전 만들기 화면</Link>
      </p>
    </main>
  );
}

function SongRibbon({
  bars,
  sections,
  start,
  length,
  onPick,
}: {
  bars: { bar: number; t: number }[];
  sections: { start: number; end: number; label: string }[];
  start: number | null;
  length: number;
  onPick: (bar: number) => void;
}) {
  // group consecutive bars by the song section they start in
  const groups: { key: number; label: string; bars: { bar: number; t: number }[] }[] = [];
  for (const b of bars) {
    const key = sections.findIndex((x) => b.t >= x.start - 0.05 && b.t < x.end);
    const g = groups.at(-1);
    if (g && g.key === key) g.bars.push(b);
    else groups.push({ key, label: key >= 0 ? sections[key].label.replace(/^구간\s*/, '') : '', bars: [b] });
  }
  const run = contiguousBarSpan(bars, start, length);
  const on = new Set(run ? run.bars.map((b) => b.bar) : []);
  return (
    <div className={s.ribbon} role="group" aria-label="곡 전체 8카운트">
      {groups.map((g, gi) => (
        <div key={gi} className={s.sectionGroup}>
          <span className={s.sectionLabel}>{g.label}</span>
          <div className={s.sectionTiles}>
            {g.bars.map((b) => (
              <button
                key={b.bar}
                type="button"
                className={s.tile}
                data-on={on.has(b.bar) ? 'true' : undefined}
                data-first={b.bar === start ? 'true' : undefined}
                aria-pressed={b.bar === start}
                aria-label={`${b.bar}번째 8카운트 (${clock(b.t)})에서 시작`}
                onClick={() => onPick(b.bar)}
              >
                {b.bar}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Working({ job, reconnecting, onCancel }: { job: CreateGenJobView; reconnecting: boolean; onCancel: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const elapsed = job.startedAt ? (Date.now() - job.startedAt) / 1000 : 0;
  return (
    <section className={s.work} aria-live="polite">
      <div className={s.workHead}>
        <p className={s.workTitle}>{job.state === 'queued' ? `앞에 ${job.queuePosition}개가 기다리고 있어요` : '안무를 만드는 중이에요'}</p>
        {job.state === 'running' && <span className={s.workClock}>{clock(elapsed)}</span>}
      </div>
      <p className={s.workWhat}>
        {job.params.songTitle} · {job.params.startBar}번째 8카운트부터 {job.params.bars}개 · {job.params.members}명
        {styleNote(job.params.style)}
      </p>
      <div
        className={s.bar}
        role="progressbar"
        aria-label="안무 만드는 진행률"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(job.progress * 100)}
      >
        <i style={{ width: `${Math.round(job.progress * 100)}%` }} />
      </div>
      <ol className={s.stages}>
        {GEN_WORK_STAGES.map((id) => (
          <li key={id} className={s.stage} data-state={job.stages[id]}>
            {STAGE_KO[id]}
          </li>
        ))}
      </ol>
      {reconnecting && (
        <p className={s.hint} role="status">
          연결을 다시 시도하는 중
        </p>
      )}
      <div className={s.go}>
        <button type="button" className={s.secondary} onClick={onCancel}>
          그만 만들기
        </button>
      </div>
    </section>
  );
}

function Log({ lines }: { lines: string[] }) {
  return (
    <details className={s.log}>
      <summary>기술 기록 보기</summary>
      <pre>{lines.join('\n')}</pre>
    </details>
  );
}

function Result({ job, busy, onAgain, onBack }: { job: CreateGenJobView; busy: boolean; onAgain: () => void; onBack: () => void }) {
  const [routine, setRoutine] = useState<GenRoutineV1 | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [at, setAt] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const results = job.results!;

  useEffect(() => {
    let off = false;
    setRoutine(null);
    setError(null);
    fetch(results.routineUrl, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`안무 파일을 읽지 못했어요 (${r.status}).`))))
      .then((d) => !off && setRoutine(parseGenRoutineV1(d)))
      .catch((e: unknown) => !off && setError(e instanceof Error ? e.message : '안무 파일을 읽지 못했어요.'));
    return () => {
      off = true;
    };
  }, [results.routineUrl]);

  const flat = useMemo(() => (routine ? flatCounts(routine) : []), [routine]);
  const total = flat.length;
  const countTimes = routine?.count_times;
  const countEndTime = routine?.count_end_time;

  // the count under the playhead, smooth for the floor map; rAF runs only while playing
  useEffect(() => {
    const v = video.current;
    if (!v || !total) return;
    let raf = 0;
    const sync = () => {
      const d = Number.isFinite(v.duration) ? v.duration : 0;
      if (d > 0 || countTimes?.length === total) {
        setNow(countAtTime(v.currentTime, d, total, countTimes));
        setAt(fractionalCountAtTime(v.currentTime, d, total, countTimes, countEndTime));
      }
    };
    const stop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const tick = () => {
      sync();
      if (!v.paused && !v.ended) {
        raf = requestAnimationFrame(tick);
      } else {
        raf = 0;
      }
    };
    const onPlay = () => {
      stop();
      raf = requestAnimationFrame(tick);
    };
    const onStop = () => {
      stop();
      sync();
    };
    sync();
    if (!v.paused && !v.ended) onPlay();
    v.addEventListener('play', onPlay);
    v.addEventListener('playing', onPlay);
    v.addEventListener('pause', onStop);
    v.addEventListener('ended', onStop);
    v.addEventListener('seeked', sync);
    v.addEventListener('loadedmetadata', sync);
    return () => {
      stop();
      v.removeEventListener('play', onPlay);
      v.removeEventListener('playing', onPlay);
      v.removeEventListener('pause', onStop);
      v.removeEventListener('ended', onStop);
      v.removeEventListener('seeked', sync);
      v.removeEventListener('loadedmetadata', sync);
    };
  }, [total, countTimes, countEndTime]);

  const seek = (idx: number) => {
    const v = video.current;
    const d = v && Number.isFinite(v.duration) ? v.duration : 0;
    if (!v || (!(d > 0) && countTimes?.length !== total)) return;
    const base = timeOfCount(idx, d, total, countTimes);
    const nextT = countTimes?.length === total ? (idx + 1 < total ? countTimes[idx + 1] : (countEndTime ?? d)) : d;
    const nudge = countTimes?.length === total ? 0.04 : 0.01;
    const target = nextT > base ? Math.min(base + nudge, nextT - 0.005) : base + nudge;
    v.currentTime = d > 0 ? Math.min(d, Math.max(0, target)) : Math.max(0, target);
    setNow(idx);
    setAt(idx);
    v.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const cur = flat[now];
  const arms = cur ? armsKo(cur.c.pair) : null;
  const legs = cur ? legsKo(cur.c) : '';

  return (
    <>
      <div className={s.resultHead}>
        <p className={s.resultMeta}>
          <b>{job.params.songTitle}</b> · {job.params.startBar}번째 8카운트부터 {job.params.bars}개 · {job.params.members}명 ·{' '}
          {job.params.seed}번째 버전{styleNote(job.params.style)}
        </p>
        <div className={s.resultActions}>
          <button type="button" className={s.secondary} onClick={onBack}>
            구간·인원 바꾸기
          </button>
          <button type="button" className={s.primary} disabled={busy} onClick={onAgain}>
            다른 버전 만들기
          </button>
        </div>
      </div>

      <div className={s.stageRow}>
        <video ref={video} className={s.video} src={results.previewUrl} controls playsInline preload="auto" />
        <aside className={s.now}>
          {cur && arms && (
            <>
              <p className={s.nowCount}>
                {cur.bar}번째 8카운트 <b>{cur.count}</b>
              </p>
              <dl className={s.nowRows}>
                <div>
                  <dt>팔</dt>
                  <dd>
                    {arms.text}
                    {cur.c.move === 'hold' ? ' (유지)' : ''}
                  </dd>
                </div>
                <div>
                  <dt>다리</dt>
                  <dd>{legs || '제자리'}</dd>
                </div>
                <div>
                  <dt>대형</dt>
                  <dd>{formationKo(formationAt(routine!, now))}</dd>
                </div>
              </dl>
            </>
          )}
          {routine && <FloorMap routine={routine} at={at} />}
        </aside>
      </div>

      {error && <p className={s.error}>{error}</p>}
      {routine && <GenSheet routine={routine} now={now} onPick={seek} />}
      <p className={s.note}>
        컴퓨터가 규칙과 실제 영상 동작을 이어 붙여 만든 안무예요. 회전과 발끝으로 뛰는 이동은 아직 없어요. 직접 따라 해 보고
        어색한 곳은 고쳐서 쓰세요.
      </p>
    </>
  );
}
