import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AnalysisAudio } from '@kc/shared-domain';
import {
  createSongPickerGuard,
  runFindBeats,
  runUpload,
  type FindingState,
  type SongChoice,
} from '../src/lib/create/song-picker-ops.ts';
import { audioDir, beatsPath, isValidSongId, readBeats, saveUpload, writeBeats } from '../src/lib/server/songs.ts';

const SAMPLE_BEATS: AnalysisAudio = {
  bpm: 120,
  beats: [0.5, 1.0, 1.5, 2.0],
  downbeats: [0.5],
  countOffset: 0,
  counts: [
    { t: 0.5, bar: 1, count: 1 },
    { t: 1.0, bar: 1, count: 2 },
    { t: 1.5, bar: 1, count: 3 },
    { t: 2.0, bar: 1, count: 4 },
  ],
};

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function withTempMediaRoot(fn: (root: string) => Promise<void>) {
  const prev = process.env.KC_MEDIA_ROOT;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kc-songs-test-'));
  process.env.KC_MEDIA_ROOT = dir;
  try {
    await fn(dir);
  } finally {
    if (prev === undefined) delete process.env.KC_MEDIA_ROOT;
    else process.env.KC_MEDIA_ROOT = prev;
    await rm(dir, { recursive: true, force: true });
  }
}

test('saveUpload: never overwrites different bytes with same name; reuses identical bytes', async () => {
  await withTempMediaRoot(async () => {
    const bytesA = new Uint8Array([1, 2, 3, 4]);
    const bytesB = new Uint8Array([9, 8, 7, 6, 5]);
    const bytesC = new Uint8Array([42, 43, 44]);
    const bytesD = new Uint8Array([77, 78]);

    const s1 = await saveUpload('Cheer Song.mp3', bytesA);
    assert.equal(s1.songId, 'cheer-song');
    assert.equal(s1.title, 'Cheer Song');
    assert.equal(s1.hasBeats, false);
    await writeBeats(s1.songId, SAMPLE_BEATS);

    // Identical bytes reuse the existing song and its beats.
    const same = await saveUpload('Cheer Song.mp3', bytesA);
    assert.equal(same.songId, 'cheer-song');
    assert.equal(same.hasBeats, true);

    // Different bytes with the same name get a unique id, keep the stem title, and never inherit old beats.
    const s2 = await saveUpload('Cheer Song.mp3', bytesB);
    assert.equal(s2.songId, 'cheer-song-2');
    assert.equal(s2.title, 'Cheer Song');
    assert.equal(s2.hasBeats, false);
    assert.deepEqual(await readFile(path.join(audioDir(), s1.file)), Buffer.from(bytesA));
    assert.deepEqual(await readFile(path.join(audioDir(), s2.file)), Buffer.from(bytesB));
    assert.ok((await readBeats(s1.songId)) !== null);
    assert.equal(await readBeats(s2.songId), null);

    // Re-uploading bytes B reuses cheer-song-2.
    const sameB = await saveUpload('Cheer Song.mp3', bytesB);
    assert.equal(sameB.songId, 'cheer-song-2');

    // A third distinct upload gets -3, and a different extension with the same stem gets -4.
    const s3 = await saveUpload('Cheer Song.mp3', bytesC);
    assert.equal(s3.songId, 'cheer-song-3');
    assert.equal(s3.title, 'Cheer Song');
    const s4 = await saveUpload('Cheer Song.wav', bytesD);
    assert.equal(s4.songId, 'cheer-song-4');
    assert.equal(s4.title, 'Cheer Song');
    assert.equal(s4.file, 'cheer-song-4.wav');
    assert.equal(s4.hasBeats, false);
  });
});

test('saveUpload: skips orphaned beats.json, bounds long ids, and serializes concurrent uploads', async () => {
  await withTempMediaRoot(async () => {
    // Orphan beats.json with no audio file must not be inherited by a new upload.
    const orphanBeats = beatsPath('orphan');
    await mkdir(path.dirname(orphanBeats), { recursive: true });
    await writeFile(orphanBeats, JSON.stringify(SAMPLE_BEATS));
    const uploaded = await saveUpload('orphan.mp3', new Uint8Array([1, 1, 1]));
    assert.equal(uploaded.songId, 'orphan-2');
    assert.equal(uploaded.title, 'orphan');
    assert.equal(uploaded.hasBeats, false);

    // Long file stem (> 80 chars) stays valid on both first and colliding uploads.
    const longStem = 'a'.repeat(95);
    const l1 = await saveUpload(`${longStem}.mp3`, new Uint8Array([10, 20]));
    const l2 = await saveUpload(`${longStem}.mp3`, new Uint8Array([30, 40]));
    assert.equal(isValidSongId(l1.songId), true);
    assert.equal(isValidSongId(l2.songId), true);
    assert.notEqual(l1.songId, l2.songId);
    assert.ok(l2.songId.endsWith('-2'));

    // Concurrent uploads with the same filename and different bytes do not overwrite each other.
    const [r1, r2] = await Promise.all([
      saveUpload('race.mp3', new Uint8Array([5, 6, 7])),
      saveUpload('race.mp3', new Uint8Array([8, 9, 10])),
    ]);
    assert.deepEqual([r1.songId, r2.songId].sort(), ['race', 'race-2']);
  });
});

test('SongPicker ops: uploading stays true during reload and manual pick cancels late findBeats', async () => {
  const picks: string[] = [];
  const guard = createSongPickerGuard((id) => picks.push(id), 'initial');
  let uploading = false;
  let finding: FindingState | null = null;
  let error: string | null = null;
  const analyzePosts: string[] = [];
  const reloadGate = deferred<SongChoice[] | null>();

  const fetchFn: typeof fetch = async (input) => {
    const url = String(input);
    if (url === '/api/songs') {
      return jsonResponse({ song: { songId: 'new-song', title: 'New', hasBeats: false } }, 201);
    }
    if (url.endsWith('/analyze')) {
      analyzePosts.push(url);
      return jsonResponse({ state: 'running', hasBeats: false, error: null }, 202);
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const uploadTask = runUpload(new Blob([new Uint8Array([1, 2, 3])]), {
    guard,
    reload: () => reloadGate.promise,
    setUploading: (b) => {
      uploading = b;
    },
    setFinding: (f) => {
      finding = f;
    },
    setError: (e) => {
      error = e;
    },
    fetchFn,
    sleep: async () => undefined,
  });

  // Wait for /api/songs to finish and enter reload().
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(uploading, true, 'uploading must remain true while reload() is pending');
  assert.equal(guard.isBusy(), true);

  // User picks another song while reload() is pending.
  guard.pick('other-song');
  assert.deepEqual(picks, ['other-song']);

  reloadGate.resolve([{ songId: 'new-song', title: 'New', hasBeats: false }]);
  await uploadTask;

  // Late upload must NOT clear the user's choice or POST /analyze.
  assert.deepEqual(picks, ['other-song']);
  assert.deepEqual(analyzePosts, []);
  assert.equal(finding, null);
  assert.equal(error, null);
});

test('SongPicker ops: out-of-order analyses only let the latest operation call onPick', async () => {
  const picks: string[] = [];
  const guard = createSongPickerGuard((id) => picks.push(id), 'orig');
  let finding: FindingState | null = null;
  const gate1 = deferred<void>();
  const gate2 = deferred<void>();

  const makeDeps = (gate: ReturnType<typeof deferred<void>>) => ({
    guard,
    reload: async () => [],
    setUploading: () => undefined,
    setFinding: (f: FindingState | null) => {
      finding = f;
    },
    setError: () => undefined,
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') return jsonResponse({ state: 'running', hasBeats: false, error: null }, 202);
      return jsonResponse({ state: 'done', hasBeats: true, error: null, url });
    }) as typeof fetch,
    sleep: async () => {
      await gate.promise;
    },
  });

  const op1 = runFindBeats({ songId: 'song-1', title: 'One', hasBeats: false }, makeDeps(gate1));
  await new Promise((r) => setTimeout(r, 5));
  const op2 = runFindBeats({ songId: 'song-2', title: 'Two', hasBeats: false }, makeDeps(gate2));
  await new Promise((r) => setTimeout(r, 5));

  // Newer operation finishes FIRST.
  gate2.resolve();
  await op2;
  assert.equal(picks.at(-1), 'song-2');
  assert.equal(finding, null);

  // Older operation finishes SECOND — must NOT select song-1 or touch state.
  gate1.resolve();
  await op1;
  assert.equal(picks.at(-1), 'song-2');
  assert.equal(picks.includes('song-1'), false);
});

test('SongPicker ops: restoreOnFailure restores earlier choice only if still current and unchanged', async () => {
  // Case 1: normal failure restores the earlier song.
  const picks1: string[] = [];
  const guard1 = createSongPickerGuard((id) => picks1.push(id), 'prev-song');
  let err1: string | null = null;
  await runFindBeats(
    { songId: 'bad', title: 'Bad', hasBeats: false },
    {
      guard: guard1,
      reload: async () => [],
      setUploading: () => undefined,
      setFinding: () => undefined,
      setError: (e) => {
        err1 = e;
      },
      fetchFn: (async () => jsonResponse({ error: 'boom' }, 500)) as typeof fetch,
      sleep: async () => undefined,
    },
  );
  assert.deepEqual(picks1, ['', 'prev-song']);
  assert.equal(err1, 'boom');

  // Case 2: failure after parent externally selected another song must NOT clobber it.
  const picks2: string[] = [];
  const guard2 = createSongPickerGuard((id) => picks2.push(id), 'prev-song');
  const postGate = deferred<Response>();
  const task2 = runFindBeats(
    { songId: 'bad', title: 'Bad', hasBeats: false },
    {
      guard: guard2,
      reload: async () => [],
      setUploading: () => undefined,
      setFinding: () => undefined,
      setError: () => undefined,
      fetchFn: (async () => postGate.promise) as typeof fetch,
      sleep: async () => undefined,
    },
  );
  await new Promise((r) => setTimeout(r, 5));
  guard2.syncSongId('external-song');
  postGate.resolve(jsonResponse({ error: 'boom' }, 500));
  await task2;
  assert.deepEqual(picks2, ['']);
  assert.equal(guard2.currentSongId(), 'external-song');
});

test('SongPicker ops: unmount during reload or polling never mutates parent song or POSTs analyze', async () => {
  // 3a. Unmount during upload reload() (both hasBeats=false and hasBeats=true).
  for (const hasBeats of [false, true]) {
    const picks: string[] = [];
    const guard = createSongPickerGuard((id) => picks.push(id), 'orig');
    const reloadGate = deferred<SongChoice[] | null>();
    const fetchCalls: string[] = [];

    const task = runUpload(new Blob([new Uint8Array([1, 2])]), {
      guard,
      reload: () => reloadGate.promise,
      setUploading: () => undefined,
      setFinding: () => undefined,
      setError: () => undefined,
      fetchFn: (async (input) => {
        const url = String(input);
        fetchCalls.push(url);
        return jsonResponse({ song: { songId: 'up', title: 'Up', hasBeats } }, 201);
      }) as typeof fetch,
      sleep: async () => undefined,
    });

    await new Promise((r) => setTimeout(r, 10));
    guard.unmount();
    reloadGate.resolve([]);
    await task;

    assert.deepEqual(picks, [], `unmount during reload (hasBeats=${hasBeats}) must not call onPick`);
    assert.deepEqual(fetchCalls, ['/api/songs'], `unmount during reload (hasBeats=${hasBeats}) must not POST analyze`);
  }

  // 3b. Unmount during findBeats poll sleep must not perform another GET or call onPick.
  const picks: string[] = [];
  const guard = createSongPickerGuard((id) => picks.push(id), 'orig');
  const sleepGate = deferred<void>();
  const fetchCalls: string[] = [];

  const task = runFindBeats(
    { songId: 'up', title: 'Up', hasBeats: false },
    {
      guard,
      reload: async () => [],
      setUploading: () => undefined,
      setFinding: () => undefined,
      setError: () => undefined,
      fetchFn: (async (input, init) => {
        fetchCalls.push(`${init?.method ?? 'GET'} ${String(input)}`);
        return jsonResponse({ state: 'running', hasBeats: false, error: null }, 202);
      }) as typeof fetch,
      sleep: async () => {
        await sleepGate.promise;
      },
    },
  );

  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(picks, ['']);
  guard.unmount();
  // Even after a StrictMode remount, the pre-unmount operation must stay cancelled.
  guard.mount();
  sleepGate.resolve();
  await task;

  assert.deepEqual(fetchCalls, ['POST /api/songs/up/analyze']);
  assert.deepEqual(picks, ['']);
});
