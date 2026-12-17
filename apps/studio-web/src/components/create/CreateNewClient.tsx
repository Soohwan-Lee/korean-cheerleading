'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { parseGenRoutineV1, type GenRoutineV1 } from '@kc/shared-domain';
import {
  GEN_BARS_MAX,
  GEN_BARS_MIN,
  GEN_MEMBERS_MAX,
  GEN_MEMBERS_MIN,
  GEN_SEED_DEFAULT,
  GEN_START_BAR_DEFAULT,
  GEN_START_BAR_MAX,
  GEN_START_BAR_MIN,
  type CreateGenJobView,
} from '@/lib/create/gen-params';

interface SongOption {
  songId: string;
  title: string;
  hasBeats: boolean;
}

interface RefOption {
  spec: string;
  window: string;
  member: number | null;
  style: string | null;
}

/** Bare functional test page wired to `/api/create/jobs` and `/api/create/results/[jobId]/*`. */
export function CreateNewClient() {
  const [songs, setSongs] = useState<SongOption[]>([]);
  const [refs, setRefs] = useState<RefOption[]>([]);
  const [defaultRef, setDefaultRef] = useState<string | null>(null);
  const [recentJobs, setRecentJobs] = useState<CreateGenJobView[]>([]);

  const [songId, setSongId] = useState('');
  const [startBar, setStartBar] = useState(GEN_START_BAR_DEFAULT);
  const [bars, setBars] = useState(4);
  const [members, setMembers] = useState(4);
  const [seed, setSeed] = useState(GEN_SEED_DEFAULT);
  const [ref, setRef] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<CreateGenJobView | null>(null);

  const [routine, setRoutine] = useState<GenRoutineV1 | null>(null);
  const [sheetText, setSheetText] = useState<string | null>(null);
  const [resultError, setResultError] = useState<string | null>(null);

  const refreshLists = useCallback(async () => {
    const [songsRes, jobsRes] = await Promise.all([
      fetch('/api/songs', { cache: 'no-store' }),
      fetch('/api/create/jobs', { cache: 'no-store' }),
    ]);
    if (songsRes.ok) {
      const data = (await songsRes.json()) as { songs: SongOption[] };
      setSongs(data.songs);
      setSongId((cur) => {
        if (cur && data.songs.some((s) => s.songId === cur)) return cur;
        return data.songs.find((s) => s.hasBeats)?.songId ?? data.songs[0]?.songId ?? '';
      });
    }
    if (jobsRes.ok) {
      const data = (await jobsRes.json()) as {
        jobs: CreateGenJobView[];
        defaultRef: string | null;
        refs: RefOption[];
      };
      setRecentJobs(data.jobs);
      setDefaultRef(data.defaultRef);
      setRefs(data.refs);
    }
  }, []);

  useEffect(() => {
    void refreshLists();
    const q = new URLSearchParams(window.location.search).get('job');
    if (q) setJobId(q);
  }, [refreshLists]);

  const fetchJob = useCallback(async (id: string) => {
    const res = await fetch(`/api/create/jobs/${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as CreateGenJobView;
    setJob(data);
    return data;
  }, []);

  useEffect(() => {
    if (!jobId) {
      setJob(null);
      return;
    }
    let cancelled = false;
    void fetchJob(jobId);
    const timer = window.setInterval(async () => {
      const latest = await fetchJob(jobId);
      if (cancelled || !latest) return;
      if (latest.state !== 'queued' && latest.state !== 'running') {
        window.clearInterval(timer);
        void refreshLists();
      }
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [jobId, fetchJob, refreshLists]);

  useEffect(() => {
    if (!job || job.state !== 'done' || !job.results) {
      setRoutine(null);
      setSheetText(null);
      setResultError(null);
      return;
    }
    let cancelled = false;
    const { routineUrl, sheetUrl } = job.results;
    (async () => {
      setResultError(null);
      try {
        const [rRes, sRes] = await Promise.all([
          fetch(routineUrl, { cache: 'no-store' }),
          fetch(sheetUrl, { cache: 'no-store' }),
        ]);
        if (!rRes.ok) throw new Error(`routine.json 불러오기 실패 (${rRes.status})`);
        const parsed = parseGenRoutineV1(await rRes.json());
        const sheet = sRes.ok ? await sRes.text() : null;
        if (!cancelled) {
          setRoutine(parsed);
          setSheetText(sheet);
        }
      } catch (e) {
        if (!cancelled) setResultError(e instanceof Error ? e.message : '결과를 불러오지 못했어요.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [job?.jobId, job?.state, job?.results]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    setRoutine(null);
    setSheetText(null);
    setResultError(null);
    try {
      const payload: Record<string, unknown> = {
        songId,
        startBar,
        bars,
        members,
        seed,
      };
      if (ref.trim()) payload.ref = ref.trim();
      const res = await fetch('/api/create/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { jobId?: string; job?: CreateGenJobView; error?: string };
      if (!res.ok || !data.jobId) {
        setSubmitError(data.error ?? `요청 실패 (${res.status})`);
        return;
      }
      setJobId(data.jobId);
      if (data.job) setJob(data.job);
      void refreshLists();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '요청에 실패했어요.');
    } finally {
      setSubmitting(false);
    }
  }

  async function onCancel(id: string) {
    await fetch(`/api/create/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await fetchJob(id);
    void refreshLists();
  }

  return (
    <main style={{ maxWidth: 960, margin: '0 auto', padding: 16 }}>
      <h1>안무 생성 (Learned · 테스트 페이지)</h1>
      <p>posebench generate4.py (--writer learned) 백엔드 연결 확인용 기본 페이지입니다.</p>

      <section style={{ marginTop: 16, padding: 12, border: '1px solid #ccc' }}>
        <h2>생성 요청</h2>
        <form onSubmit={(e) => void onSubmit(e)} style={{ display: 'grid', gap: 8, maxWidth: 520 }}>
          <label>
            노래:{' '}
            <select value={songId} onChange={(e) => setSongId(e.target.value)} required>
              {songs.length === 0 && <option value="">노래 없음</option>}
              {songs.map((s) => (
                <option key={s.songId} value={s.songId}>
                  {s.title} {s.hasBeats ? '(박자 분석됨)' : '(박자 없음)'}
                </option>
              ))}
            </select>
          </label>

          <label>
            시작 마디 (startBar):{' '}
            <input
              type="number"
              min={GEN_START_BAR_MIN}
              max={GEN_START_BAR_MAX}
              value={startBar}
              onChange={(e) => setStartBar(Number(e.target.value))}
              required
            />
          </label>

          <label>
            마디 수 (bars, {GEN_BARS_MIN}..{GEN_BARS_MAX}):{' '}
            <input
              type="number"
              min={GEN_BARS_MIN}
              max={GEN_BARS_MAX}
              value={bars}
              onChange={(e) => setBars(Number(e.target.value))}
              required
            />
          </label>

          <label>
            인원 (members, {GEN_MEMBERS_MIN}..{GEN_MEMBERS_MAX}):{' '}
            <input
              type="number"
              min={GEN_MEMBERS_MIN}
              max={GEN_MEMBERS_MAX}
              value={members}
              onChange={(e) => setMembers(Number(e.target.value))}
              required
            />
          </label>

          <label>
            시드 (seed):{' '}
            <input
              type="number"
              min={0}
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
              required
            />
          </label>

          <label>
            레퍼런스 (선택, 기본값: {defaultRef ?? '없음'}):{' '}
            <select value={ref} onChange={(e) => setRef(e.target.value)}>
              <option value="">기본값 사용 ({defaultRef ?? '자동'})</option>
              {refs.map((r) => (
                <option key={r.spec} value={r.spec}>
                  {r.spec} {r.style ? `[${r.style}]` : ''}
                </option>
              ))}
            </select>
          </label>

          <div>
            <button type="submit" disabled={submitting || !songId}>
              {submitting ? '요청 중…' : '안무 생성 시작'}
            </button>
          </div>
          {submitError && <p style={{ color: 'crimson' }}>오류: {submitError}</p>}
        </form>
      </section>

      {job && (
        <section style={{ marginTop: 16, padding: 12, border: '1px solid #ccc' }}>
          <h2>작업 상태</h2>
          <p>
            <strong>jobId:</strong> {job.jobId} | <strong>상태:</strong> {job.state} ({job.stageLabel}) |{' '}
            <strong>진행률:</strong> {Math.round(job.progress * 100)}% | <strong>경과:</strong>{' '}
            {(job.elapsedMs / 1000).toFixed(1)}초
            {job.state === 'queued' ? ` | 대기 순서: ${job.queuePosition}` : ''}
          </p>
          {job.detail && <p>최근 단계: {job.detail}</p>}
          {(job.state === 'queued' || job.state === 'running') && (
            <button type="button" onClick={() => void onCancel(job.jobId)}>
              작업 취소
            </button>
          )}
          {job.error && <p style={{ color: 'crimson' }}>실패 사유: {job.error}</p>}
          {job.tail.length > 0 && (
            <details open={job.state === 'failed' || job.state === 'running'}>
              <summary>로그 ({job.tail.length}줄)</summary>
              <pre style={{ maxHeight: 220, overflow: 'auto', fontSize: 12 }}>{job.tail.join('\n')}</pre>
            </details>
          )}
        </section>
      )}

      {job?.state === 'done' && job.results && (
        <section style={{ marginTop: 16, padding: 12, border: '1px solid #ccc' }}>
          <h2>생성 결과</h2>
          <p>
            <a href={job.results.previewUrl} target="_blank" rel="noreferrer">
              preview.mp4
            </a>{' '}
            |{' '}
            <a href={job.results.routineUrl} target="_blank" rel="noreferrer">
              routine.json
            </a>{' '}
            |{' '}
            <a href={job.results.sheetUrl} target="_blank" rel="noreferrer">
              sheet.txt
            </a>
          </p>

          <video
            key={job.results.previewUrl}
            controls
            playsInline
            src={job.results.previewUrl}
            style={{ width: '100%', maxWidth: 720, background: '#000' }}
          />

          {resultError && <p style={{ color: 'crimson' }}>결과 파싱 오류: {resultError}</p>}

          {routine && (
            <div style={{ marginTop: 16 }}>
              <h3>
                파싱된 루틴 ({routine.schema}) · 마디 {routine.bars.join(', ')} · 인원 {routine.members}명 · seed{' '}
                {routine.seed}
              </h3>
              {routine.formation && (
                <p>
                  시작 대형: <strong>{routine.formation.start_formation}</strong> · 이동 이벤트{' '}
                  {routine.formation.events.length}건 · 이동 카운트 {routine.formation.travel_counts.length}개
                  {routine.formation.per_count_coords
                    ? ` · 카운트별 좌표 있음 (${routine.formation.per_count_coords.length})`
                    : ' · 카운트별 바닥 좌표 미포함 (start_coords / events만 제공)'}
                </p>
              )}

              {routine.notation.map((barCounts, bi) => (
                <div key={routine.bars[bi]} style={{ marginTop: 12 }}>
                  <h4>Bar {routine.bars[bi]}</h4>
                  <ol>
                    {barCounts.map((c, ci) => (
                      <li key={ci}>
                        <strong>#{ci + 1}</strong> L: {c.pair[0]} / R: {c.pair[1]} ({c.move})
                        {c.leg ? ` | legs: ${c.leg}${c.leg_side ? ` (${c.leg_side})` : ''}${c.jump ? ' + jump' : ''}` : ''}
                        {c.formation ? ` | ${c.formation}${c.travel ? ' [TRAVEL]' : ''}` : ''}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          )}

          {sheetText && (
            <details style={{ marginTop: 12 }}>
              <summary>원본 sheet.txt</summary>
              <pre style={{ fontSize: 12, overflow: 'auto' }}>{sheetText}</pre>
            </details>
          )}
        </section>
      )}

      {recentJobs.length > 0 && (
        <section style={{ marginTop: 16, padding: 12, border: '1px solid #ccc' }}>
          <h2>최근 작업</h2>
          <ul>
            {recentJobs.map((j) => (
              <li key={j.jobId}>
                <button type="button" onClick={() => setJobId(j.jobId)}>
                  {j.jobId}
                </button>{' '}
                — {j.params.songTitle} (bar {j.params.startBar}, {j.params.bars}마디, {j.params.members}명, seed{' '}
                {j.params.seed}) [{j.state}]
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
