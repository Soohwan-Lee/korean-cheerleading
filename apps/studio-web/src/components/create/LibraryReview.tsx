'use client';

import { BuildMotionLibrary } from './BuildMotionLibrary';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ROUTINE_POSES,
  baseSnippetId,
  curatedLabel,
  curationProgress,
  emptyCuration,
  snippetVerdict,
  type CurationRule,
  type MotionCuration,
  type MotionLibrary,
  type MotionMove,
  type MotionSnippet,
  type RoutinePose,
  type SnippetVerdict,
} from '@kc/shared-domain';
import { ROUTINE_POSE_LABELS } from '@kc/gen';
import { clock } from './labels';
import { PoseGlyph } from './PoseGlyph';
import { SnippetFigure } from './SnippetFigure';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; library: MotionLibrary; provisional: boolean }
  | { status: 'missing'; message: string; command: string }
  | { status: 'error'; message: string };

type Filter = 'all' | 'pending' | 'approved' | 'rejected';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'pending', label: '대기' },
  { id: 'all', label: '전체' },
  { id: 'approved', label: '승인' },
  { id: 'rejected', label: '제외' },
];

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** The video still and the silhouette show the same instant: just after the snap has landed. */
const viewFraction = (s: MotionSnippet) => Math.min(0.9, Math.max(0.4, (s.snapAt ?? 0.25) + 0.1));
const arrivalTime = (s: MotionSnippet) => s.t0 + viewFraction(s) * (s.t1 - s.t0);
const stillUrl = (s: MotionSnippet) => `/api/motion-library/frame?clip=${encodeURIComponent(s.clipId)}&member=${encodeURIComponent(s.member)}&t=${arrivalTime(s).toFixed(3)}`;

const VERDICT_STYLE: Record<SnippetVerdict, string> = {
  approved: 'border-right/60 bg-surface',
  rejected: 'border-line2 bg-surface opacity-50',
  pending: 'border-line2 bg-surface',
};

/** `1`..`9`, then `1`+`0..7`: pose numbers are typed like phone extensions; returns what to do with the next digit. */
function nextDigit(buffer: string, digit: string): { buffer: string; commit: number | null } {
  let buf = buffer + digit;
  let n = Number(buf);
  if (n === 0) return { buffer: '', commit: null };
  if (n > ROUTINE_POSES.length) {
    buf = digit;
    n = Number(digit);
    if (n === 0 || n > ROUTINE_POSES.length) return { buffer: '', commit: null };
  }
  // 2..9 cannot continue to a valid two-digit number, 1 may be followed by 0..7
  if (n * 10 > ROUTINE_POSES.length || buf.length === 2) return { buffer: '', commit: n };
  return { buffer: buf, commit: null };
}

function StillImage({ snippet }: { snippet: MotionSnippet }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="grid aspect-square min-w-0 max-w-[176px] flex-1 place-items-center overflow-hidden rounded-[4px] bg-subtle">
      {failed ? (
        <span className="px-4 text-center text-[12px] leading-snug text-faint" title="원본 영상이 이 컴퓨터에 없거나 그 순간을 잘라내지 못했어요. 오른쪽 실루엣으로 판단해 주세요.">
          원본 장면 없음
          <span className="mt-0.5 block text-[11px]">실루엣으로 판단해 주세요</span>
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={stillUrl(snippet)} alt="" width={176} height={176} loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} />
      )}
    </div>
  );
}

interface CardProps {
  snippet: MotionSnippet;
  move: MotionMove;
  curation: MotionCuration;
  focused: boolean;
  onFocus: (id: string) => void;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onClear: (id: string) => void;
  onRelabel: (id: string, pose: RoutinePose) => void;
  onBulk: (s: MotionSnippet) => void;
}

function Card({ snippet, move, curation, focused, onFocus, onApprove, onReject, onClear, onRelabel, onBulk }: CardProps) {
  const verdict = snippetVerdict(curation, snippet);
  const own = curation.snippets[baseSnippetId(snippet.id)];
  const byRule = !own && verdict === 'rejected';
  const relabelled = curatedLabel(curation, snippet.id);
  const shown = relabelled ?? move.pose ?? 'neutral';
  return (
    <div
      data-sid={snippet.id}
      data-focus={focused}
      onClick={() => onFocus(snippet.id)}
      className={`rounded-[4px] border p-3 transition-colors ${VERDICT_STYLE[verdict]} ${focused ? 'outline-2 outline-offset-2 outline-fg' : ''}`}
    >
      <div className="flex gap-2">
        <StillImage snippet={snippet} />
        <div className="grid aspect-square min-w-0 max-w-[176px] flex-1 place-items-center overflow-hidden rounded-[4px] bg-[#eaecf0]">
          <SnippetFigure snippet={snippet} frame={viewFraction(snippet) * (snippet.kp.length - 1)} />
        </div>
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 text-[12px]">
        <span className="font-mono text-muted">{snippet.clipId.slice(0, 11)}</span>
        <span className="font-medium text-fg">{snippet.member}</span>
        <span className="tabular-nums text-muted">{clock(arrivalTime(snippet))}</span>
        <span className="ml-auto text-faint" title="라이브러리를 만들 때 계산한 품질(0~100)이에요.">품질 {Math.round(snippet.quality * 100)}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <select
          value={shown}
          onChange={(e) => onRelabel(snippet.id, e.target.value as RoutinePose)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="field !h-8 min-w-0 flex-1 !rounded-[4px] !px-2 !text-[12.5px]"
          title="이 조각이 실제로 보여주는 동작으로 바꿔요"
        >
          {ROUTINE_POSES.map((p, i) => (
            <option key={p} value={p}>
              {i + 1}. {ROUTINE_POSE_LABELS[p]}
              {p === move.pose ? ' (자동)' : ''}
            </option>
          ))}
        </select>
        <button type="button" className="btn !h-8 !rounded-[4px] !px-2.5 !text-[12.5px] !text-right hover:!bg-subtle" onClick={(e) => (e.stopPropagation(), onApprove(snippet.id))} title="승인 (A)">
          승인
        </button>
        <button type="button" className="btn !h-8 !rounded-[4px] !px-2.5 !text-[12.5px] !text-off hover:!bg-subtle" onClick={(e) => (e.stopPropagation(), onReject(snippet.id))} title="제외 (X)">
          제외
        </button>
      </div>
      <div className="mt-2 flex min-h-5 items-center gap-2 text-[12px]">
        {verdict === 'approved' && !relabelled && <span className="font-medium text-perfect">✓ 승인됨</span>}
        {verdict === 'approved' && relabelled && <span className="font-medium text-perfect">→ {ROUTINE_POSE_LABELS[relabelled]}로 바꿈</span>}
        {verdict === 'rejected' && <span className="font-medium text-miss">{byRule ? '규칙으로 제외됨' : '제외됨'}</span>}
        {verdict === 'pending' && <span className="text-faint">검수 전</span>}
        <button type="button" className="ml-auto text-faint underline-offset-2 hover:text-fg hover:underline" onClick={(e) => (e.stopPropagation(), onBulk(snippet))} title="이 클립의 이 멤버 조각을 모든 동작에서 제외 (B)">
          이 멤버 전부 제외
        </button>
        {own && (
          <button type="button" className="text-faint underline-offset-2 hover:text-fg hover:underline" onClick={(e) => (e.stopPropagation(), onClear(snippet.id))} title="결정 취소 (U)">
            취소
          </button>
        )}
      </div>
    </div>
  );
}

export function LibraryReview() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [curation, setCuration] = useState<MotionCuration>(emptyCuration());
  const [moveId, setMoveId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('pending');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [relabel, setRelabel] = useState<{ buffer: string } | null>(null);
  const [save, setSave] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState('');
  const curRef = useRef(curation);
  const history = useRef<MotionCuration[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const dirty = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [libRes, curRes] = await Promise.all([fetch('/api/motion-library?curated=0', { cache: 'no-store' }), fetch('/api/motion-curation', { cache: 'no-store' })]);
        const lib = (await libRes.json()) as { library?: MotionLibrary; provisional?: boolean; error?: string; command?: string; status?: string; reason?: string };
        if (cancelled) return;
        if (libRes.ok && lib.status === 'missing') {
          setLoad({ status: 'missing', message: lib.reason ?? '모션 라이브러리가 아직 없어요.', command: lib.command ?? '' });
          return;
        }
        if (!libRes.ok || !lib.library) {
          setLoad({ status: 'error', message: lib.error ?? '모션 라이브러리를 읽지 못했어요.' });
          return;
        }
        const cur = (await curRes.json()) as { curation?: MotionCuration; error?: string };
        if (!curRes.ok || !cur.curation) {
          setLoad({ status: 'error', message: cur.error ?? '검수 파일을 읽지 못했어요.' });
          return;
        }
        curRef.current = cur.curation;
        setCuration(cur.curation);
        setLoad({ status: 'ready', library: lib.library, provisional: lib.provisional === true });
        const first = lib.library.moves.find((m) => m.snippets.length > 0);
        setMoveId(first?.id ?? null);
      } catch {
        if (!cancelled) setLoad({ status: 'error', message: '서버에 연결하지 못했어요.' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- saving: debounced whole-document PUT, one request at a time, always the latest state ----
  const flush = useCallback(async () => {
    if (inFlight.current) {
      dirty.current = true;
      return;
    }
    inFlight.current = true;
    dirty.current = false;
    setSave('saving');
    try {
      const res = await fetch('/api/motion-curation', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ curation: curRef.current }), keepalive: true });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? '저장하지 못했어요.');
      }
      setSave('saved');
      setSaveError('');
    } catch (error) {
      setSave('error');
      setSaveError(error instanceof Error ? error.message : '저장하지 못했어요.');
    } finally {
      inFlight.current = false;
      if (dirty.current) void flush();
    }
  }, []);
  const scheduleSave = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 300);
  }, [flush]);
  useEffect(() => {
    const onHide = () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        void flush();
      }
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [flush]);

  const commit = useCallback(
    (mutate: (c: MotionCuration) => MotionCuration) => {
      const prev = curRef.current;
      const next = mutate(prev);
      if (next === prev) return;
      history.current.push(prev);
      if (history.current.length > 200) history.current.shift();
      curRef.current = next;
      setCuration(next);
      scheduleSave();
    },
    [scheduleSave],
  );
  const undo = useCallback(() => {
    const prev = history.current.pop();
    if (!prev) return;
    curRef.current = prev;
    setCuration(prev);
    scheduleSave();
  }, [scheduleSave]);

  const library = load.status === 'ready' ? load.library : null;
  const move = useMemo(() => library?.moves.find((m) => m.id === moveId) ?? null, [library, moveId]);
  const progress = useMemo(() => (library ? new Map(curationProgress(library, curation).map((p) => [p.moveId, p])) : new Map()), [library, curation]);
  const visible = useMemo(() => {
    if (!move) return [] as MotionSnippet[];
    return move.snippets.filter((s) => filter === 'all' || snippetVerdict(curation, s) === filter);
  }, [move, filter, curation]);
  const overall = useMemo(() => {
    let total = 0;
    let approved = 0;
    let rejected = 0;
    for (const p of progress.values()) {
      total += p.total;
      approved += p.approved;
      rejected += p.rejected;
    }
    return { total, approved, rejected };
  }, [progress]);

  // keep the focus on a card that exists
  useEffect(() => {
    if (visible.length === 0) {
      if (focusId !== null) setFocusId(null);
    } else if (!focusId || !visible.some((s) => s.id === focusId)) {
      setFocusId(visible[0].id);
    }
  }, [visible, focusId]);
  useEffect(() => {
    if (!focusId) return;
    gridRef.current?.querySelector<HTMLElement>(`[data-sid="${CSS.escape(focusId)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focusId]);

  // ---- decisions ----
  const setEntry = useCallback(
    (id: string, entry: MotionCuration['snippets'][string] | null) => {
      commit((c) => {
        const key = baseSnippetId(id);
        const snippets = { ...c.snippets };
        if (entry === null) {
          if (!(key in snippets)) return c;
          delete snippets[key];
        } else snippets[key] = entry;
        return { ...c, snippets };
      });
    },
    [commit],
  );

  /** After a decision, go to the next card that still needs a look (else just the next card). */
  const advance = useCallback(
    (fromId: string) => {
      const i = visible.findIndex((s) => s.id === fromId);
      if (i < 0) return;
      const pending = visible.slice(i + 1).find((s) => snippetVerdict(curRef.current, s) === 'pending' && s.id !== fromId);
      const next = pending ?? visible[i + 1];
      if (next) setFocusId(next.id);
    },
    [visible],
  );

  const approve = useCallback((id: string) => (setEntry(id, { status: 'approved' }), advance(id)), [setEntry, advance]);
  const reject = useCallback((id: string) => (setEntry(id, { status: 'rejected' }), advance(id)), [setEntry, advance]);
  const clear = useCallback((id: string) => setEntry(id, null), [setEntry]);
  const relabelTo = useCallback(
    (id: string, pose: RoutinePose) => {
      const own = move?.snippets.find((s) => s.id === id);
      const same = own && move?.pose === pose;
      setEntry(id, same ? { status: 'approved' } : { status: 'approved', label: pose });
      advance(id);
    },
    [move, setEntry, advance],
  );
  const bulk = useCallback(
    (s: MotionSnippet) => {
      commit((c) => {
        if (c.rules.some((r) => r.clipId === s.clipId && (r.type === 'exclude-clip' || r.member === s.member))) return c;
        const rule: CurationRule = { type: 'exclude-member', clipId: s.clipId, member: s.member };
        return { ...c, rules: [...c.rules, rule] };
      });
      advance(s.id);
    },
    [commit, advance],
  );
  const removeRule = useCallback((index: number) => commit((c) => ({ ...c, rules: c.rules.filter((_, i) => i !== index) })), [commit]);

  const selectMove = useCallback(
    (id: string) => {
      setMoveId(id);
      setFocusId(null);
    },
    [],
  );
  const moveList = useMemo(() => (library ? library.moves.filter((m) => m.snippets.length > 0) : []), [library]);

  // ---- keyboard ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (relabel) {
        e.preventDefault();
        if (e.key === 'Escape') setRelabel(null);
        else if (e.key === 'Enter') {
          const n = Number(relabel.buffer);
          if (n >= 1 && n <= ROUTINE_POSES.length && focusId) relabelTo(focusId, ROUTINE_POSES[n - 1]);
          setRelabel(null);
        } else if (e.key === 'Backspace') setRelabel({ buffer: relabel.buffer.slice(0, -1) });
        else if (/^[0-9]$/.test(e.key)) {
          const r = nextDigit(relabel.buffer, e.key);
          if (r.commit !== null && focusId) {
            relabelTo(focusId, ROUTINE_POSES[r.commit - 1]);
            setRelabel(null);
          } else setRelabel({ buffer: r.buffer });
        }
        return;
      }
      const i = focusId ? visible.findIndex((s) => s.id === focusId) : -1;
      const go = (j: number) => {
        const s = visible[Math.min(visible.length - 1, Math.max(0, j))];
        if (s) setFocusId(s.id);
      };
      const key = e.key;
      if (key === 'ArrowRight') (e.preventDefault(), go(i + 1));
      else if (key === 'ArrowLeft') (e.preventDefault(), go(i - 1));
      else if (key === 'ArrowDown' || key === 'ArrowUp') {
        e.preventDefault();
        const cards = [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-sid]') ?? [])];
        const cur = cards.find((c) => c.dataset.sid === focusId);
        if (!cur) return go(0);
        const r = cur.getBoundingClientRect();
        const dir = key === 'ArrowDown' ? 1 : -1;
        const best = cards
          .map((c) => ({ c, r: c.getBoundingClientRect() }))
          .filter(({ r: o }) => (dir > 0 ? o.top > r.top + 8 : o.top < r.top - 8))
          .sort((a, b) => Math.abs(a.r.top - r.top) - Math.abs(b.r.top - r.top) || Math.abs(a.r.left - r.left) - Math.abs(b.r.left - r.left))[0];
        if (best?.c.dataset.sid) setFocusId(best.c.dataset.sid);
      } else if (!focusId) return;
      else if (key === 'a' || key === 'A' || key === 'ㅁ') approve(focusId);
      else if (key === 'x' || key === 'X' || key === 'ㅌ') reject(focusId);
      else if (key === 'u' || key === 'U' || key === 'Backspace' || key === 'ㅕ') clear(focusId);
      else if (key === 'z' || key === 'Z' || key === 'ㅋ') undo();
      else if (key === 'b' || key === 'B' || key === 'ㅠ') {
        const s = visible[i];
        if (s) bulk(s);
      } else if (key === 'r' || key === 'R' || key === 'ㄱ') setRelabel({ buffer: '' });
      else if (/^[1-9]$/.test(key)) {
        const r = nextDigit('', key);
        if (r.commit !== null) relabelTo(focusId, ROUTINE_POSES[r.commit - 1]);
        else setRelabel({ buffer: r.buffer });
      }
      else if (key === '[' || key === ']') {
        const at = moveList.findIndex((m) => m.id === moveId);
        const next = moveList[at + (key === ']' ? 1 : -1)];
        if (next) selectMove(next.id);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [relabel, focusId, visible, approve, reject, clear, undo, bulk, relabelTo, moveList, moveId, selectMove]);

  if (load.status === 'loading') return <div className="mx-auto max-w-[1100px] px-5 py-16 text-muted">동작 조각을 불러오는 중…</div>;
  if (load.status === 'missing') {
    return (
      <div className="mx-auto max-w-[760px] px-5 py-16">
        <h1 className="text-[22px] font-bold tracking-[-0.02em]">동작 조각 검수</h1>
        <p className="mt-3 text-muted">{load.message}</p>
        <div className="mt-4">
          <BuildMotionLibrary command={load.command} onDone={() => window.location.reload()} />
        </div>
        <Link href="/create" className="mt-4 inline-block text-accent underline">안무 만들기로 돌아가기</Link>
      </div>
    );
  }
  if (load.status === 'error') {
    return (
      <div className="mx-auto max-w-[760px] px-5 py-16">
        <h1 className="text-[22px] font-bold tracking-[-0.02em]">동작 조각 검수</h1>
        <p className="mt-3 text-miss">{load.message}</p>
        <Link href="/create" className="mt-4 inline-block text-accent underline">안무 만들기로 돌아가기</Link>
      </div>
    );
  }

  const pose = move?.pose ?? null;
  const mp = move ? progress.get(move.id) : undefined;
  const reviewedPct = overall.total ? Math.round(((overall.approved + overall.rejected) / overall.total) * 100) : 0;
  return (
    <div className="mx-auto max-w-[1680px] px-4 pb-10 pt-6 sm:px-5 lg:pb-24">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <Link href="/create" className="mb-2 inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-fg">
            <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m10 3.5-4.5 4.5 4.5 4.5" />
            </svg>
            안무 만들기
          </Link>
          <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em]">동작 조각 검수</h1>
          <p className="mt-1.5 max-w-[760px] text-[14px] leading-relaxed text-muted">
            안무 만들기에 쓰는 실제 동작이 이름과 맞는지 확인해요. 맞으면 <b className="font-semibold text-perfect">승인</b>, 아니면 <b className="font-semibold text-miss">제외</b>하거나 맞는 동작으로 바꿔 주세요.
          </p>
          <p className="mt-1 text-[12.5px] text-faint">
            결과는 이 컴퓨터의 <code className="font-mono">motion-curation.json</code>에만 저장되고, 동작 라이브러리를 다시 만들 때 반영돼요.
          </p>
        </div>
        <div className="w-full sm:w-64" data-testid="review-progress">
          <div className="flex items-baseline justify-between text-[12.5px]">
            <span className="font-medium text-fg">검수 {reviewedPct}%</span>
            <span className={save === 'error' ? 'text-miss' : 'text-faint'} role="status">
              {save === 'saving' && '저장 중…'}
              {save === 'saved' && '저장됨'}
              {save === 'error' && `저장 실패: ${saveError}`}
              {save === 'idle' && '자동 저장'}
            </span>
          </div>
          <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-hover" aria-hidden>
            <div className="h-full bg-perfect" style={{ width: `${overall.total ? (overall.approved / overall.total) * 100 : 0}%` }} />
            <div className="h-full bg-miss/50" style={{ width: `${overall.total ? (overall.rejected / overall.total) * 100 : 0}%` }} />
          </div>
          <div className="mt-1.5 text-[12px] tabular-nums text-muted">
            {overall.total}개 중 승인 {overall.approved} · 제외 {overall.rejected}
          </div>
        </div>
      </header>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-6">
        <aside className="w-full shrink-0 space-y-3 lg:sticky lg:top-16 lg:w-[230px]">
          <nav className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:block lg:max-h-[calc(100dvh-220px)] lg:overflow-y-auto lg:px-0 lg:pb-0" aria-label="동작 목록">
            {moveList.map((m) => {
              const p = progress.get(m.id);
              const on = m.id === moveId;
              const done = p ? p.approved + p.rejected : 0;
              return (
                <button
                  key={m.id}
                  type="button"
                  data-on={on}
                  onClick={() => selectMove(m.id)}
                  className="flex shrink-0 items-center gap-2.5 rounded-[4px] px-2 py-1.5 text-left transition-colors hover:bg-subtle data-[on=true]:bg-subtle lg:w-full"
                >
                  {m.pose && <PoseGlyph pose={m.pose} size={28} color={on ? 'var(--color-fg)' : 'var(--color-faint)'} />}
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[13px] font-medium ${on ? 'text-fg' : 'text-muted'}`}>{m.pose ? ROUTINE_POSE_LABELS[m.pose] : m.label}</span>
                    <span className="block text-[11.5px] tabular-nums text-faint">
                      {done}/{p?.total ?? m.snippets.length} 검수
                    </span>
                  </span>
                  {p && p.total > 0 && done === p.total && <span className="text-[12px] text-perfect">✓</span>}
                </button>
              );
            })}
          </nav>
          {curation.rules.length > 0 && (
            <div className="border-t border-line px-2 pt-3">
              <div className="label mb-1.5">제외 규칙</div>
              <ul className="space-y-1">
                {curation.rules.map((r, i) => (
                  <li key={`${r.clipId}:${r.type === 'exclude-member' ? r.member : '*'}`} className="flex items-center gap-1.5 text-[11.5px] text-muted">
                    <span className="min-w-0 flex-1 truncate font-mono">
                      {r.clipId.slice(0, 11)} · {r.type === 'exclude-member' ? r.member : '전체'}
                    </span>
                    <button type="button" className="text-faint underline-offset-2 hover:text-fg hover:underline" onClick={() => removeRule(i)}>
                      해제
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>

        <section className="min-w-0 flex-1">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-[16px] font-semibold">{pose ? ROUTINE_POSE_LABELS[pose] : move?.label}</h2>
            {mp && (
              <span className="text-[12.5px] text-muted">
                승인 {mp.approved} · 제외 {mp.rejected} · 남음 {mp.total - mp.approved - mp.rejected} / {mp.total}
              </span>
            )}
            <div className="seg ml-auto" role="group" aria-label="보기">
              {FILTERS.map((f) => (
                <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          {visible.length === 0 ? (
            <div className="rounded-[4px] border border-dashed border-line2 bg-surface p-10 text-center text-muted">{filter === 'pending' ? '이 동작은 모두 검수했어요. 다른 동작을 골라 주세요.' : '해당하는 조각이 없어요.'}</div>
          ) : (
            <div ref={gridRef} className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(400px, 100%), 1fr))' }}>
              {move &&
                visible.map((s) => (
                  <Card
                    key={s.id}
                    snippet={s}
                    move={move}
                    curation={curation}
                    focused={s.id === focusId}
                    onFocus={setFocusId}
                    onApprove={approve}
                    onReject={reject}
                    onClear={clear}
                    onRelabel={relabelTo}
                    onBulk={bulk}
                  />
                ))}
            </div>
          )}
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 hidden border-t border-line bg-surface lg:block">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center gap-x-5 gap-y-1 px-5 py-2.5 text-[12px] text-muted">
          <span><kbd className="kbd">←</kbd> <kbd className="kbd">→</kbd> <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> 이동</span>
          <span><kbd className="kbd">A</kbd> 승인</span>
          <span><kbd className="kbd">X</kbd> 제외</span>
          <span><kbd className="kbd">1</kbd>~<kbd className="kbd">9</kbd> / <kbd className="kbd">R</kbd> 다른 동작으로 바꾸기</span>
          <span><kbd className="kbd">B</kbd> 이 멤버 전부 제외</span>
          <span><kbd className="kbd">U</kbd> 결정 취소</span>
          <span><kbd className="kbd">Z</kbd> 되돌리기</span>
          <span><kbd className="kbd">[</kbd> <kbd className="kbd">]</kbd> 이전/다음 동작</span>
        </div>
      </div>

      {relabel && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-fg/40" onClick={() => setRelabel(null)}>
          <div className="panel-raised w-[min(720px,92vw)] !rounded-[4px] !border-line2 p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-baseline gap-2">
              <h3 className="text-[15px] font-semibold">이 조각은 어떤 동작인가요?</h3>
              <span className="text-[12px] text-muted">번호를 누르세요 (10 이상은 두 자리, 또는 Enter) · Esc 닫기</span>
              <span className="ml-auto font-mono text-[15px] font-semibold text-fg">{relabel.buffer || '_'}</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
              {ROUTINE_POSES.map((p, i) => (
                <button
                  key={p}
                  type="button"
                  className="flex items-center gap-2 rounded-[4px] border border-line2 bg-surface px-2 py-1.5 text-left hover:bg-subtle data-[hit=true]:bg-tape-soft"
                  data-hit={relabel.buffer !== '' && String(i + 1).startsWith(relabel.buffer)}
                  style={relabel.buffer !== '' && String(i + 1).startsWith(relabel.buffer) ? { borderColor: 'var(--color-fg)' } : undefined}
                  onClick={() => {
                    if (focusId) relabelTo(focusId, p);
                    setRelabel(null);
                  }}
                >
                  <PoseGlyph pose={p} size={30} color="var(--color-muted)" />
                  <span className="min-w-0">
                    <span className="block font-mono text-[11px] text-faint">{i + 1}</span>
                    <span className="block truncate text-[12.5px] font-medium">{ROUTINE_POSE_LABELS[p]}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
