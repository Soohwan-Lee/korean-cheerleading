'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STAGES, STAGE_LABEL, type StageId, type StageState } from '@/lib/analysis/job-progress';
import { visibleJobs } from '@/lib/analysis/job-list';
import type { AnalysisJobView, CorpusFile } from '@/lib/analysis/job-types';

const ACCEPT = '.mp4,.m4v,.mov,.webm,.mkv,video/*';
const MAX_GB = 4;

function fmtDur(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  return `${m}분 ${String(s % 60).padStart(2, '0')}초`;
}
function fmtBytes(b: number): string {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(1)}GB`;
  if (b >= 1024 ** 2) return `${Math.round(b / 1024 ** 2)}MB`;
  return `${Math.max(1, Math.round(b / 1024))}KB`;
}

interface Upload {
  name: string;
  loaded: number;
  total: number;
  xhr: XMLHttpRequest;
}

/** "영상 분석하기": upload (or pick) a video, queue `kc-analyze video`, watch the stages, open the player. */
export function AnalyzeLauncher({ initialOpen = false }: { initialOpen?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(initialOpen);
  const [jobs, setJobs] = useState<AnalysisJobView[]>([]);
  const [corpus, setCorpus] = useState<CorpusFile[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pick, setPick] = useState('');
  const [title, setTitle] = useState('');
  const [members, setMembers] = useState('');
  const [clipId, setClipId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [drag, setDrag] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [, tick] = useState(0);
  const seenDone = useRef<Set<string>>(new Set());
  const loaded = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/analysis/jobs', { cache: 'no-store' });
      if (!response.ok) return;
      const data = (await response.json()) as { jobs: AnalysisJobView[] };
      setJobs(data.jobs);
      // the first load only records what already finished; later transitions refresh the library grid
      let fresh = false;
      for (const j of data.jobs) {
        if (j.state === 'done' && !seenDone.current.has(j.id)) {
          seenDone.current.add(j.id);
          if (loaded.current) fresh = true;
        }
      }
      loaded.current = true;
      if (fresh) router.refresh();
    } catch {
      /* server restarting: try again on the next tick */
    }
  }, [router]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const active = jobs.some((j) => j.state === 'running' || j.state === 'queued') || upload !== null;
  useEffect(() => {
    if (jobs.some((j) => j.state === 'running' || j.state === 'queued')) setOpen(true);
  }, [jobs]);
  useEffect(() => {
    if (!active) return;
    const poll = window.setInterval(() => void refresh(), 1500);
    const clock = window.setInterval(() => tick((n) => n + 1), 500);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  }, [active, refresh]);

  useEffect(() => {
    if (!open || corpus !== null) return;
    void (async () => {
      try {
        const response = await fetch('/api/analysis/corpus', { cache: 'no-store' });
        const data = (await response.json()) as { files: CorpusFile[] };
        setCorpus(data.files);
      } catch {
        setCorpus([]);
      }
    })();
  }, [open, corpus]);

  const choose = (f: File | null) => {
    setError(null);
    if (f && f.size > MAX_GB * 1024 ** 3) {
      setError(`파일이 너무 커요 (최대 ${MAX_GB}GB).`);
      return;
    }
    setFile(f);
    if (f) setPick('');
  };

  const canStart = (file !== null || pick !== '') && upload === null;

  const readMembers = (): number | null | 'bad' => {
    if (!members.trim()) return null;
    const n = Number(members);
    return Number.isInteger(n) && n >= 1 && n <= 40 ? n : 'bad';
  };

  const start = async () => {
    setError(null);
    const m = readMembers();
    if (m === 'bad') {
      setError('멤버 수는 1~40 사이의 숫자로 적어 주세요. 모르면 비워 두세요.');
      return;
    }
    const id = clipId.trim();
    if (id && !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/.test(id)) {
      setError('저장 이름에는 영문, 숫자, - _ . 만 쓸 수 있어요.');
      return;
    }
    if (pick) {
      const response = await fetch('/api/analysis/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ file: pick, clipId: id || undefined, title: title.trim() || undefined, members: m }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) return setError(data.error ?? '분석을 시작하지 못했어요.');
      reset();
      void refresh();
      return;
    }
    if (!file) return;
    const params = new URLSearchParams();
    if (id) params.set('clipId', id);
    if (title.trim()) params.set('title', title.trim());
    if (m !== null) params.set('members', String(m));
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/analysis/upload?${params}`);
    xhr.setRequestHeader('x-kc-filename', encodeURIComponent(file.name));
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => setUpload((u) => (u ? { ...u, loaded: e.loaded, total: e.lengthComputable ? e.total : file.size } : u));
    xhr.onload = () => {
      setUpload(null);
      let body: { error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText) as { error?: string };
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        reset();
        void refresh();
      } else setError(body.error ?? `업로드하지 못했어요 (${xhr.status}).`);
    };
    xhr.onerror = () => {
      setUpload(null);
      setError('업로드 중 연결이 끊겼어요. 다시 시도해 주세요.');
    };
    xhr.onabort = () => setUpload(null);
    setUpload({ name: file.name, loaded: 0, total: file.size, xhr });
    xhr.send(file);
  };

  const reset = () => {
    setFile(null);
    setPick('');
    setTitle('');
    setMembers('');
    setClipId('');
    if (input.current) input.current.value = '';
  };

  const cancel = async (id: string) => {
    await fetch(`/api/analysis/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' });
    void refresh();
  };

  const shown = visibleJobs(jobs.filter((j) => !dismissed.has(j.id)), Date.now());
  const pickedFile = corpus?.find((c) => c.file === pick) ?? null;

  return (
    <section className="mb-8" data-testid="analyze-launcher">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary !h-10 !px-5 !text-[14px]" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="analyze-toggle">
          {open ? '닫기' : '영상 분석하기'}
        </button>
        {!open && <span className="text-[12.5px] text-faint">연습 영상을 올리면 이 컴퓨터에서 분석해 라이브러리에 추가해요.</span>}
        {active && !open && <span className="chip !h-6 text-[11.5px]">분석 진행 중</span>}
      </div>

      {open && (
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)]">
          <div className="panel flex flex-col gap-4 p-5" data-testid="analyze-form">
            <div>
              <div className="eyebrow mb-1.5">새 영상</div>
              <h2 className="text-[17px] font-bold tracking-tight">분석할 영상을 고르세요</h2>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() => input.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                choose(e.dataTransfer.files[0] ?? null);
              }}
              className={`grid cursor-pointer place-items-center rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${drag ? 'border-accent bg-accent-soft' : 'border-line2 bg-white/[0.02] hover:bg-white/[0.05]'}`}
              data-testid="analyze-drop"
            >
              <input ref={input} type="file" accept={ACCEPT} className="hidden" data-testid="analyze-file" onChange={(e) => choose(e.target.files?.[0] ?? null)} />
              {file ? (
                <div>
                  <div className="text-[14px] font-semibold text-fg">{file.name}</div>
                  <div className="mt-1 text-[12px] text-muted">{fmtBytes(file.size)} · 다른 파일을 끌어다 놓아 바꿀 수 있어요</div>
                </div>
              ) : (
                <div>
                  <div className="text-[14px] font-semibold text-fg">영상 파일을 여기에 끌어다 놓거나 눌러서 고르세요</div>
                  <div className="mt-1 text-[12px] text-muted">mp4, mov, webm · 최대 {MAX_GB}GB · 삼각대, 무대 촬영본, 유튜브 클립 모두 가능</div>
                </div>
              )}
            </div>

            {corpus !== null && corpus.length > 0 && (
              <label className="flex flex-col gap-1.5 text-[12.5px] text-muted">
                이 컴퓨터에 이미 있는 영상에서 고르기
                <select
                  className="h-9 rounded-lg border border-line2 bg-bg px-2 text-[13px] text-fg"
                  value={pick}
                  data-testid="analyze-corpus"
                  onChange={(e) => {
                    setPick(e.target.value);
                    if (e.target.value) {
                      setFile(null);
                      if (input.current) input.current.value = '';
                      const c = corpus?.find((x) => x.file === e.target.value);
                      if (c && !title) setTitle(c.title ?? '');
                    }
                  }}
                >
                  <option value="">선택 안 함</option>
                  {corpus.map((c) => (
                    <option key={c.file} value={c.file}>
                      {c.file} ({fmtBytes(c.bytes)}){c.analysed ? ' · 분석됨' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {pickedFile?.analysed && <p className="-mt-2 text-[12px] text-good">이 영상은 이미 분석돼 있어요. 다시 분석하려면 아래 "고급"에서 저장 이름을 새로 적어 주세요.</p>}

            <div className="grid grid-cols-[1fr_96px] gap-3">
              <label className="flex flex-col gap-1.5 text-[12.5px] text-muted">
                제목 (선택)
                <input className="h-9 rounded-lg border border-line2 bg-bg px-3 text-[13px] text-fg placeholder:text-faint" placeholder="예: 정모션 21세기의 어떤 날" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="analyze-title" />
              </label>
              <label className="flex flex-col gap-1.5 text-[12.5px] text-muted">
                멤버 수
                <input className="h-9 rounded-lg border border-line2 bg-bg px-3 text-[13px] text-fg placeholder:text-faint" inputMode="numeric" placeholder="자동" value={members} onChange={(e) => setMembers(e.target.value)} data-testid="analyze-members" />
              </label>
            </div>
            <details className="text-[12.5px] text-muted" open={clipId !== ''}>
              <summary className="cursor-pointer font-semibold">고급 (저장 이름 정하기)</summary>
              <label className="mt-2 flex flex-col gap-1.5">
                저장 이름 (영문·숫자·-만, 비우면 파일 이름으로 만들어요)
                <input className="h-9 rounded-lg border border-line2 bg-bg px-3 font-mono text-[12.5px] text-fg placeholder:text-faint" placeholder="예: rehearsal-1213" value={clipId} onChange={(e) => setClipId(e.target.value)} data-testid="analyze-clipid" />
              </label>
            </details>

            {error && (
              <div className="rounded-lg border border-miss/40 bg-miss/10 px-3 py-2 text-[13px] text-miss" role="alert" data-testid="analyze-error">
                {error}
              </div>
            )}
            {upload && (
              <div className="flex flex-col gap-1.5" data-testid="analyze-upload">
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${upload.total ? Math.min(100, (upload.loaded / upload.total) * 100) : 0}%` }} />
                </div>
                <div className="flex justify-between text-[12px] text-muted">
                  <span>올리는 중 · {fmtBytes(upload.loaded)} / {fmtBytes(upload.total)}</span>
                  <button type="button" className="text-faint hover:text-fg" onClick={() => upload.xhr.abort()}>
                    취소
                  </button>
                </div>
              </div>
            )}
            <div className="flex items-center gap-3">
              <button type="button" className="btn btn-primary disabled:cursor-not-allowed disabled:border-line2 disabled:bg-white/6 disabled:text-faint disabled:shadow-none" disabled={!canStart} onClick={() => void start()} data-testid="analyze-start">
                분석 시작
              </button>
              <span className="text-[12px] text-faint">{canStart ? '분석은 한 번에 하나씩, 순서대로 진행돼요.' : upload ? '' : '먼저 위에서 영상을 고르세요.'}</span>
            </div>
          </div>

          <div className="flex flex-col gap-4" data-testid="analyze-jobs">
            {shown.length === 0 && (
              <div className="panel p-5 text-[13px] leading-relaxed text-muted">
                <div className="eyebrow mb-1.5">진행 상황</div>
                분석을 시작하면 여기에 단계별 진행 상황이 나타나요. 페이지를 새로고침하거나 다른 화면으로 갔다 와도 분석은 계속돼요.
                <p className="mt-2 text-faint">걸리는 시간은 이 컴퓨터에서 이전에 분석한 속도를 바탕으로 한 추정이에요. 보통 영상 길이의 2~4배 정도 걸려요.</p>
              </div>
            )}
            {shown.map((job) => (
              <JobCard key={job.id} job={job} onCancel={() => void cancel(job.id)} onDismiss={() => setDismissed((d) => new Set(d).add(job.id))} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

const STATE_DOT: Record<StageState, string> = {
  pending: 'border-line2 bg-transparent text-faint',
  running: 'border-accent bg-accent-soft text-[#d6d9ff]',
  done: 'border-perfect/60 bg-perfect/15 text-perfect',
  skipped: 'border-line2 bg-white/5 text-faint',
};

function stageDetail(job: AnalysisJobView, stage: StageId): string | null {
  if (stage === 'pose' && job.progress.stages.pose === 'running' && job.progress.poseTotal) {
    const pct = Math.round((job.progress.poseDone / job.progress.poseTotal) * 100);
    return `${job.progress.poseDone}/${job.progress.poseTotal} 프레임 (${pct}%)`;
  }
  if (job.progress.stages[stage] === 'skipped') return '저장된 결과 사용';
  return null;
}

function JobCard({ job, onCancel, onDismiss }: { job: AnalysisJobView; onCancel: () => void; onDismiss: () => void }) {
  const running = job.state === 'running';
  const queued = job.state === 'queued';
  const live = running ? Math.max(job.elapsedMs, job.startedAt ? Date.now() - job.startedAt : 0) : job.elapsedMs;
  const est = job.estimate;
  const fraction = job.state === 'done' ? 1 : est ? Math.min(0.99, (live / 1000) / Math.max(1, est.totalSec)) : 0;
  const [copied, setCopied] = useState(false);
  // the analyzer's own status lines start with `[stage]`; library warnings (onnxruntime, numpy) are noise here
  const reapply = job.kind === 'reapply';
  const errorLines = job.tail.filter((line) => !/^[\^~\s]*$/.test(line)).slice(-6);
  const headline =
    job.state === 'done'
      ? '분석이 끝났어요'
      : job.state === 'failed'
        ? '분석하지 못했어요'
        : job.state === 'interrupted'
          ? '분석이 중단됐어요'
          : job.state === 'cancelled'
            ? '분석을 취소했어요'
            : queued
              ? `대기 중 · 앞에 ${job.queuePosition}개`
              : '분석하는 중';
  return (
    <div className="panel flex flex-col gap-4 p-5" data-testid="analyze-job" data-state={job.state} data-clip={job.clipId}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="eyebrow mb-1">{headline}</div>
          <div className="truncate text-[16px] font-bold tracking-tight">{reapply ? `판정 다시 계산 · ${job.clipId}` : job.title}</div>
          <div className="mt-0.5 truncate text-[12px] text-faint">
            {reapply ? '이미 분석된 영상의 점수만 다시 계산해요' : `${job.fileName}${job.durationSec ? ` · ${fmtDur(job.durationSec)}` : ''}`}
          </div>
        </div>
        {(running || queued) && (
          <button type="button" className="btn !h-8 shrink-0 !px-3 !text-[12.5px]" onClick={onCancel} data-testid="analyze-cancel">
            {running ? '분석 중단' : '대기 취소'}
          </button>
        )}
        {(job.state === 'failed' || job.state === 'cancelled' || job.state === 'interrupted') && (
          <button type="button" className="btn !h-8 shrink-0 !px-3 !text-[12.5px]" onClick={onDismiss} data-testid="analyze-dismiss">
            지우기
          </button>
        )}
        {job.state === 'done' && (
          <Link href={`/analyze/${encodeURIComponent(job.clipId)}`} className="btn btn-primary !h-9 shrink-0" data-testid="analyze-open">
            플레이어에서 열기
          </Link>
        )}
      </div>

      {reapply && running && <div className="text-[12.5px] text-muted">ids.json을 반영해 판정을 다시 계산하는 중이에요 ({fmtDur(live / 1000)} 경과). 영상은 다시 분석하지 않아요.</div>}

      {!reapply && (running || job.state === 'done') && (
        <>
          <ol className="grid grid-cols-7 gap-1.5" data-testid="analyze-stages">
            {STAGES.map((stage, i) => {
              const state = job.progress.stages[stage];
              const detail = stageDetail(job, stage);
              return (
                <li key={stage} className="flex min-w-0 flex-col items-center gap-1 text-center" data-stage={stage} data-stage-state={state}>
                  <span className={`grid size-6 place-items-center rounded-full border text-[11px] font-bold ${STATE_DOT[state]}`}>{state === 'done' ? '✓' : i + 1}</span>
                  <span className={`text-[11.5px] leading-tight ${state === 'running' ? 'font-semibold text-fg' : state === 'pending' ? 'text-faint' : 'text-muted'}`}>{STAGE_LABEL[stage]}</span>
                  {detail && <span className="text-[10.5px] leading-tight text-faint">{detail}</span>}
                </li>
              );
            })}
          </ol>
          <div className="flex flex-col gap-1.5">
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={Math.round(fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${fraction * 100}%` }} />
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-[12.5px]">
              <span className="font-semibold text-fg">{fmtDur(live / 1000)} 경과</span>
              {running && est && (
                <span className="text-faint" data-testid="analyze-estimate">
                  {est.basis === 'measured-speed' ? '지금 속도 기준' : '이전 분석 속도 기준 추정'} · 남은 시간 약 {fmtDur(est.remainingSec)}
                </span>
              )}
            </div>
          </div>
        </>
      )}

      {job.state === 'done' && !reapply && (
        <p className="text-[12.5px] leading-relaxed text-muted" data-testid="analyze-next">
          다음 순서: 열어서 재생해 보고, 번호가 바뀐 사람이 있으면 고쳐 주세요. 그다음 멤버 이름을 눌러 <b className="text-fg">연습 카드</b>를 열어요.
        </p>
      )}

      {queued && est && <div className="text-[12.5px] text-faint">시작하면 약 {fmtDur(est.totalSec)} 걸릴 것으로 예상해요 (이전 분석 속도 기준 추정).</div>}

      {(job.state === 'failed' || job.state === 'interrupted') && (
        <div className="flex flex-col gap-3" data-testid="analyze-failed">
          <div className="rounded-xl border border-miss/40 bg-miss/10 p-4 text-[13.5px] leading-relaxed">
            <div className="font-bold text-miss">{job.state === 'interrupted' ? '중단됨' : '오류'}</div>
            <div className="mt-1 text-muted">{job.error}</div>
            {errorLines.length > 0 && <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-[11.5px] text-faint">{errorLines.join('\n')}</pre>}
          </div>
          <details className="rounded-xl border border-line2 bg-black/40 p-4">
            <summary className="mb-2 cursor-pointer text-[12px] font-semibold text-muted">개발자용: 터미널에서 직접 실행하기</summary>
            <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold text-faint">
              <span>저장소 폴더에서 실행해요</span>
              <button
                type="button"
                className="rounded-md px-2 py-0.5 text-muted hover:bg-white/8 hover:text-fg"
                onClick={() =>
                  void navigator.clipboard?.writeText(job.command).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  })
                }
              >
                {copied ? '복사했어요' : '복사'}
              </button>
            </div>
            <code className="block whitespace-pre-wrap break-all font-mono text-[12.5px] leading-relaxed text-[#cfd3ff]">{job.command}</code>
          </details>
        </div>
      )}

    </div>
  );
}
