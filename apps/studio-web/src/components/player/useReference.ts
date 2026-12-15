'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseAnalysisV3, type AnalysisV3 } from '@kc/shared-domain';
import { withMemberPalette } from '@/lib/overlay/grades';
import {
  alignByCounts,
  compareToReference,
  flagAgreement,
  withManual,
  type FlagAgreement,
  type ReferenceAlignment,
  type ReferenceComparison,
} from '@kc/eval/reference';

export interface RefSource {
  kind: 'clip' | 'file';
  id: string;
  title: string;
}

export interface LibraryClip {
  clipId: string;
  title: string;
  song: string | null;
  demo?: boolean;
}

export type RefMode = 'group' | 'ref';

export interface ReferenceState {
  source: RefSource | null;
  mode: RefMode;
  manual: number;
  mirror: boolean;
  loading: boolean;
  computing: boolean;
  error: string | null;
  auto: ReferenceAlignment | null;
  comparison: ReferenceComparison | null;
  agreement: FlagAgreement | null;
  library: LibraryClip[] | null;
}

export interface ReferenceApi extends ReferenceState {
  /** the analysis the player shows: the reference-mode one while that mode is on and computed */
  active: boolean;
  chooseClip: (clipId: string) => void;
  chooseFile: (file: File) => void;
  setManual: (n: number) => void;
  setMirror: (b: boolean) => void;
  setMode: (m: RefMode) => void;
  clear: () => void;
  loadLibrary: () => void;
}

/**
 * Reference comparison state of the player: which reference (another analysed clip or an exported generated routine),
 * its beat-grid alignment with the open clip (automatic + manual counts), the reference-mode result and how well it
 * agrees with the group-mode flags. The maths lives in `@kc/eval/reference`; this hook only loads and schedules it.
 */
export function useReference(base: AnalysisV3, clipId: string): ReferenceApi {
  const [source, setSource] = useState<RefSource | null>(null);
  const [refAnalysis, setRefAnalysis] = useState<AnalysisV3 | null>(null);
  const [mode, setMode] = useState<RefMode>('group');
  const [manual, setManual] = useState(0);
  const [mirror, setMirror] = useState(false);
  const [loading, setLoading] = useState(false);
  const [computing, setComputing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState<ReferenceAlignment | null>(null);
  const [comparison, setComparison] = useState<ReferenceComparison | null>(null);
  const [library, setLibrary] = useState<LibraryClip[] | null>(null);
  const loadMode = useRef<RefMode>('ref');
  const loadShift = useRef(0);

  const loadLibrary = useCallback(() => {
    fetch('/api/library', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: LibraryClip[]) => setLibrary(Array.isArray(rows) ? rows : []))
      .catch(() => setLibrary([]));
  }, []);

  const chooseClip = useCallback(
    (id: string) => {
      // read the deep-link hints now: a second call (React StrictMode runs effects twice in dev) must see the same values
      const shift = loadShift.current;
      const startMode = loadMode.current;
      setError(null);
      setLoading(true);
      fetch(`/api/library/${encodeURIComponent(id)}/analysis`, { cache: 'no-store' })
        .then((r) => {
          if (!r.ok) throw new Error(`기준 영상을 불러오지 못했습니다 (${r.status})`);
          return r.json();
        })
        .then((j) => {
          const a = withMemberPalette(parseAnalysisV3(j));
          setComparison(null);
          setAuto(null);
          setRefAnalysis(a);
          setSource({ kind: 'clip', id, title: a.source.title ?? id });
          setManual(shift);
          loadShift.current = 0;
          setMode(startMode);
          loadMode.current = 'ref';
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
        .finally(() => setLoading(false));
    },
    [],
  );

  const chooseFile = useCallback((file: File) => {
    setError(null);
    setLoading(true);
    file
      .text()
      .then((t) => {
        const a = withMemberPalette(parseAnalysisV3(JSON.parse(t)));
        setComparison(null);
        setAuto(null);
        setRefAnalysis(a);
        setSource({ kind: 'file', id: file.name, title: a.source.title ?? file.name });
        setManual(0);
        setMode('ref');
      })
      .catch((e: unknown) => setError(`기준 안무 파일을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => setLoading(false));
  }, []);

  const clear = useCallback(() => {
    setSource(null);
    setRefAnalysis(null);
    setAuto(null);
    setComparison(null);
    setMode('group');
    setManual(0);
    setError(null);
  }, []);

  // 1) automatic alignment once per (clip, reference); 2) the comparison again for every manual shift / mirror change
  useEffect(() => {
    if (!refAnalysis) return;
    setComputing(true);
    const id = window.setTimeout(() => {
      try {
        setAuto(alignByCounts(base, refAnalysis, 0));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 20);
    return () => window.clearTimeout(id);
  }, [base, refAnalysis]);

  useEffect(() => {
    if (!refAnalysis || !auto) return;
    setComputing(true);
    const id = window.setTimeout(() => {
      try {
        setComparison(compareToReference(base, refAnalysis, { alignment: withManual(auto, manual), mirror }));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setComputing(false);
      }
    }, 20);
    return () => window.clearTimeout(id);
  }, [base, refAnalysis, auto, manual, mirror]);

  const agreement = useMemo(() => (comparison ? flagAgreement(base, comparison) : null), [base, comparison]);

  // Deep link for QA / sharing: ?ref=<clipId>&refShift=<counts>&refMode=group
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const ref = q.get('ref');
    if (ref && ref !== clipId) {
      // 'refMode=group' keeps the group view and only loads the reference
      if (q.get('refMode') === 'group') loadMode.current = 'group';
      const shift = Number(q.get('refShift'));
      if (q.get('refShift') !== null && Number.isFinite(shift)) loadShift.current = Math.round(shift);
      chooseClip(ref);
      if (q.get('refMirror') === '1') setMirror(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keep the comparison in the address bar: a reload, a bookmark or a link to a friend opens the same comparison
  const hadClip = useRef(false);
  useEffect(() => {
    const clip = source?.kind === 'clip' ? source.id : null;
    if (!clip && !hadClip.current) return; // nothing chosen yet: leave a deep link alone until it has been read
    if (clip) hadClip.current = true;
    const url = new URL(window.location.href);
    for (const k of ['ref', 'refShift', 'refMirror', 'refMode']) url.searchParams.delete(k);
    if (clip) {
      url.searchParams.set('ref', clip);
      if (manual !== 0) url.searchParams.set('refShift', String(manual));
      if (mirror) url.searchParams.set('refMirror', '1');
      if (mode === 'group') url.searchParams.set('refMode', 'group');
    } else {
      hadClip.current = false;
    }
    window.history.replaceState(window.history.state, '', url);
  }, [source, manual, mirror, mode]);

  return {
    source,
    mode,
    manual,
    mirror,
    loading,
    computing,
    error,
    auto,
    comparison,
    agreement,
    library,
    active: mode === 'ref' && comparison !== null,
    chooseClip,
    chooseFile,
    setManual,
    setMirror,
    setMode,
    clear,
    loadLibrary,
  };
}
