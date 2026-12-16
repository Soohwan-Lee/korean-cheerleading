'use client';

/**
 * State, persistence, and decision-action hook for `/create/library`.
 *
 * Loads the uncurated motion library alongside `motion-curation.json`, maintains a
 * 200-step undo history, and flushes whole-document updates via a debounced single-flight
 * PUT (including on `pagehide` so quick tab closes do not lose recent reviews).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  curationProgress,
  emptyCuration,
  snippetVerdict,
  type MotionCuration,
  type MotionLibrary,
  type MotionSnippet,
  type RoutinePose,
} from '@kc/shared-domain';
import {
  nextFocusAfterDecision,
  summarizeProgress,
  withExcludeMemberRule,
  withSnippetEntry,
  withoutRuleAt,
  type ReviewFilter,
  type SaveState,
} from '@/lib/create/review';

export type ReviewLoadState =
  | { status: 'loading' }
  | { status: 'ready'; library: MotionLibrary }
  | { status: 'missing'; message: string; command: string }
  | { status: 'error'; message: string };

/** Manages motion-library curation data, filtering, focus, undo stack, and auto-save. */
export function useLibraryCuration() {
  const [load, setLoad] = useState<ReviewLoadState>({ status: 'loading' });
  const [curation, setCuration] = useState<MotionCuration>(emptyCuration());
  const [moveId, setMoveId] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>('pending');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState('');

  const curRef = useRef(curation);
  const history = useRef<MotionCuration[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  const dirty = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [libRes, curRes] = await Promise.all([
          fetch('/api/motion-library?curated=0', { cache: 'no-store' }),
          fetch('/api/motion-curation', { cache: 'no-store' }),
        ]);
        const lib = (await libRes.json()) as {
          library?: MotionLibrary;
          error?: string;
          command?: string;
          status?: string;
          reason?: string;
        };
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
        setLoad({ status: 'ready', library: lib.library });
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

  // Debounced whole-document PUT: one request in flight at a time, re-flushing if edits arrive mid-request.
  const flush = useCallback(async () => {
    if (inFlight.current) {
      dirty.current = true;
      return;
    }
    inFlight.current = true;
    dirty.current = false;
    setSave('saving');
    try {
      const res = await fetch('/api/motion-curation', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ curation: curRef.current }),
        keepalive: true,
      });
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
  const moveList = useMemo(() => (library ? library.moves.filter((m) => m.snippets.length > 0) : []), [library]);
  const progress = useMemo(
    () => (library ? new Map(curationProgress(library, curation).map((p) => [p.moveId, p])) : new Map()),
    [library, curation],
  );
  const visible = useMemo(() => {
    if (!move) return [] as MotionSnippet[];
    return move.snippets.filter((s) => filter === 'all' || snippetVerdict(curation, s) === filter);
  }, [move, filter, curation]);
  const overall = useMemo(() => summarizeProgress(progress.values()), [progress]);

  // Keep focus anchored to a currently visible card whenever the filter or move changes.
  useEffect(() => {
    if (visible.length === 0) {
      if (focusId !== null) setFocusId(null);
    } else if (!focusId || !visible.some((s) => s.id === focusId)) {
      setFocusId(visible[0].id);
    }
  }, [visible, focusId]);

  const setEntry = useCallback(
    (id: string, entry: MotionCuration['snippets'][string] | null) => {
      commit((c) => withSnippetEntry(c, id, entry));
    },
    [commit],
  );

  const advance = useCallback(
    (fromId: string) => {
      const next = nextFocusAfterDecision(visible, curRef.current, fromId);
      if (next) setFocusId(next);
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
      commit((c) => withExcludeMemberRule(c, s));
      advance(s.id);
    },
    [commit, advance],
  );

  const removeRule = useCallback((index: number) => commit((c) => withoutRuleAt(c, index)), [commit]);

  const selectMove = useCallback((id: string) => {
    setMoveId(id);
    setFocusId(null);
  }, []);

  return {
    load,
    curation,
    moveId,
    move,
    moveList,
    filter,
    setFilter,
    focusId,
    setFocusId,
    save,
    saveError,
    progress,
    visible,
    overall,
    approve,
    reject,
    clear,
    relabelTo,
    bulk,
    removeRule,
    undo,
    selectMove,
  };
}
