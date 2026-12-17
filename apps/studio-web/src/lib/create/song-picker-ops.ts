export interface SongChoice {
  songId: string;
  title: string;
  hasBeats: boolean;
}

export interface FindingState {
  songId: string;
  title: string;
  startedAt: number;
}

export interface SongPickerOp {
  readonly token: number;
  /** True only while mounted and no newer pick or operation has started. */
  isCurrent: () => boolean;
  /** Clears the current selection before analysis and returns the previous songId to restore on failure. */
  clearForAnalysis: () => string;
  /** Calls `onPick(songId)` only if this operation is still current. */
  commitPick: (songId: string) => boolean;
  /**
   * Restores `previousSongId` on failure only if this operation is still current
   * and the selection has not been changed to another song in the meantime.
   */
  restoreOnFailure: (previousSongId: string) => boolean;
  /** Marks this operation finished (no-op if superseded). */
  finish: () => void;
}

export interface SongPickerGuard {
  mount: () => void;
  unmount: () => void;
  setOnPick: (fn: (songId: string) => void) => void;
  syncSongId: (songId: string) => void;
  currentSongId: () => string;
  /** True while the latest operation is still in flight on a mounted picker. */
  isBusy: () => boolean;
  /** Manual song selection: invalidates any in-flight operation and notifies the parent. */
  pick: (songId: string) => boolean;
  /** Starts a new operation token, superseding any earlier in-flight operation. */
  start: () => SongPickerOp | null;
}

/**
 * Pure generation-token guard for `SongPicker` async flows (upload, reload, beat analysis).
 * Ensures at most one active operation may mutate parent selection, checks liveness after every
 * await, and never restores an old choice after unmount or a newer selection.
 */
export function createSongPickerGuard(initialOnPick: (songId: string) => void, initialSongId = ''): SongPickerGuard {
  let gen = 0;
  let activeToken: number | null = null;
  let mounted = true;
  let selectedSongId = initialSongId;
  let onPick = initialOnPick;

  const isTokenCurrent = (token: number) => mounted && token === gen;

  return {
    mount() {
      mounted = true;
    },
    unmount() {
      mounted = false;
      gen++;
      activeToken = null;
    },
    setOnPick(fn) {
      onPick = fn;
    },
    syncSongId(songId) {
      selectedSongId = songId;
    },
    currentSongId() {
      return selectedSongId;
    },
    isBusy() {
      return mounted && activeToken !== null && activeToken === gen;
    },
    pick(songId) {
      if (!mounted) return false;
      gen++;
      activeToken = null;
      selectedSongId = songId;
      onPick(songId);
      return true;
    },
    start() {
      if (!mounted) return null;
      const token = ++gen;
      activeToken = token;
      return {
        token,
        isCurrent: () => isTokenCurrent(token),
        clearForAnalysis() {
          if (!isTokenCurrent(token)) return '';
          const before = selectedSongId;
          selectedSongId = '';
          onPick('');
          return before;
        },
        commitPick(songId) {
          if (!isTokenCurrent(token)) return false;
          selectedSongId = songId;
          onPick(songId);
          return true;
        },
        restoreOnFailure(previousSongId) {
          if (!isTokenCurrent(token)) return false;
          if (selectedSongId !== '') return false;
          if (!previousSongId) return false;
          selectedSongId = previousSongId;
          onPick(previousSongId);
          return true;
        },
        finish() {
          if (activeToken === token) activeToken = null;
        },
      };
    },
  };
}

export interface SongPickerFlowDeps {
  guard: SongPickerGuard;
  reload: () => Promise<SongChoice[] | null>;
  setUploading: (busy: boolean) => void;
  setFinding: (state: FindingState | null) => void;
  setError: (message: string | null) => void;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxPolls?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function runFindBeats(song: SongChoice, deps: SongPickerFlowDeps, existingOp?: SongPickerOp): Promise<void> {
  const op = existingOp ?? deps.guard.start();
  if (!op || !op.isCurrent()) return;

  const fetchFn = deps.fetchFn ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const maxPolls = deps.maxPolls ?? 600;

  let settled = false;
  try {
    deps.setError(null);
    deps.setFinding({ songId: song.songId, title: song.title, startedAt: now() });
    const before = op.clearForAnalysis();
    const url = `/api/songs/${encodeURIComponent(song.songId)}/analyze`;

    const fail = (message: string) => {
      if (!op.isCurrent()) return;
      settled = true;
      deps.setFinding(null);
      deps.setError(message);
      op.restoreOnFailure(before);
    };

    const started = await fetchFn(url, { method: 'POST' }).catch(() => null);
    if (!op.isCurrent()) return;
    if (!started?.ok) {
      const body = (await started?.json().catch(() => null)) as { error?: string } | null;
      if (!op.isCurrent()) return;
      return fail(body?.error ?? '박자 분석을 시작하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    }

    for (let i = 0; i < maxPolls && op.isCurrent(); i++) {
      await sleep(i < 10 ? 700 : 1500);
      if (!op.isCurrent()) return;
      const r = await fetchFn(url, { cache: 'no-store' }).catch(() => null);
      if (!op.isCurrent()) return;
      if (!r?.ok) continue;
      const job = (await r.json().catch(() => null)) as { state: string; hasBeats: boolean; error: string | null } | null;
      if (!op.isCurrent()) return;
      if (!job) continue;
      if (job.hasBeats) {
        await deps.reload().catch(() => null);
        if (!op.isCurrent()) return;
        settled = true;
        deps.setFinding(null);
        op.commitPick(song.songId);
        return;
      }
      if (job.state === 'failed') {
        return fail('박자를 찾지 못했어요. 박자가 또렷한 노래 파일인지 확인하고 다시 올려 주세요.');
      }
    }

    if (!op.isCurrent()) return;
    fail('박자 분석이 너무 오래 걸려요. 잠시 뒤 다시 눌러 주세요.');
  } finally {
    if (!settled && op.isCurrent()) deps.setFinding(null);
    op.finish();
  }
}

export async function runUpload(file: File | Blob, deps: SongPickerFlowDeps): Promise<void> {
  const op = deps.guard.start();
  if (!op || !op.isCurrent()) return;

  const fetchFn = deps.fetchFn ?? fetch;
  let handedOff = false;

  try {
    deps.setError(null);
    deps.setUploading(true);
    const form = new FormData();
    form.append('file', file);

    const r = await fetchFn('/api/songs', { method: 'POST', body: form }).catch(() => null);
    if (!op.isCurrent()) return;
    const body = (await r?.json().catch(() => null)) as { song?: SongChoice; error?: string } | null;
    if (!op.isCurrent()) return;

    if (!r?.ok || !body?.song) {
      deps.setUploading(false);
      deps.setError(body?.error ?? '파일을 올리지 못했어요.');
      return;
    }

    await deps.reload().catch(() => null);
    if (!op.isCurrent()) return;

    if (body.song.hasBeats) {
      deps.setUploading(false);
      op.commitPick(body.song.songId);
      return;
    }

    // Hand off under the same operation token without clearing `busy` in between.
    handedOff = true;
    const promise = runFindBeats(body.song, deps, op);
    deps.setUploading(false);
    await promise;
  } finally {
    if (!handedOff) {
      if (op.isCurrent()) deps.setUploading(false);
      op.finish();
    }
  }
}
