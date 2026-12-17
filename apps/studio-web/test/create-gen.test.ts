import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseGenRoutineV1 } from '../../../packages/shared-domain/src/gen-routine.ts';
import {
  GenParamError,
  applyGenLine,
  checkBeatsBarRange,
  computePreviewCountTimes,
  initialGenProgress,
  isValidGenJobId,
  isValidRefSpec,
  parseCreateJobParams,
  regulariseCounts,
} from '../src/lib/create/gen-params.ts';
import type { RunCallbacks } from '../src/lib/server/analysis-queue.ts';
import {
  CreateGenQueue,
  DuplicateCreateGenJobError,
  type CreateGenAttachInfo,
  type CreateGenInput,
  type CreateGenRunner,
  type PersistedCreateGenJob,
} from '../src/lib/server/create-gen-queue.ts';
import {
  buildGenerate4Spawn,
  commandMatchesGenJob,
  isQueueGenerate4Command,
  parseSourcesTsv,
  resolveGenOutputDir,
  resolveGenResultFile,
} from '../src/lib/server/create-gen-spawn.ts';
import {
  createCreateJobsPersister,
  createRecoveryAttach,
  readCreateJobsFile,
} from '../src/lib/server/create-gen-store.ts';
import { killTree, pidExists, pidIsOurs, spawnTree } from '../src/lib/server/proc.ts';

test('parseCreateJobParams: accepts valid params and applies defaults for omitted fields', () => {
  const full = parseCreateJobParams({
    songId: 'demo-song',
    startBar: 3,
    bars: 4,
    members: 6,
    seed: 42,
    ref: 'clip-54_002-094:2',
  });
  assert.deepEqual(full, {
    songId: 'demo-song',
    startBar: 3,
    bars: 4,
    members: 6,
    seed: 42,
    ref: 'clip-54_002-094:2',
    style: 'classic',
  });

  const defaults = parseCreateJobParams({ songId: '한글-노래-1' });
  assert.deepEqual(defaults, {
    songId: '한글-노래-1',
    startBar: 2,
    bars: 8,
    members: 5,
    seed: 1,
    ref: null,
    style: 'classic',
  });
});

test('parseCreateJobParams: style is classic by default, accepts phrase, rejects anything else', () => {
  assert.equal(parseCreateJobParams({ songId: 'demo', style: 'phrase' }).style, 'phrase');
  assert.equal(parseCreateJobParams({ songId: 'demo', style: null }).style, 'classic');
  for (const bad of ['Phrase', 'phrase-first', 1, true, '']) {
    assert.throws(() => parseCreateJobParams({ songId: 'demo', style: bad }), (e: unknown) => {
      return e instanceof GenParamError && e.field === 'style';
    });
  }
});

test('parseCreateJobParams: rejects out-of-range, non-integer, and traversal inputs', () => {
  const invalidPayloads: [unknown, string][] = [
    [null, ''],
    [[], ''],
    [{}, 'songId'],
    [{ songId: '' }, 'songId'],
    [{ songId: '../etc/passwd' }, 'songId'],
    [{ songId: 'song/sub' }, 'songId'],
    [{ songId: 'song\\sub' }, 'songId'],
    [{ songId: 'demo-song', bars: 0 }, 'bars'],
    [{ songId: 'demo-song', bars: 17 }, 'bars'],
    [{ songId: 'demo-song', bars: 2.5 }, 'bars'],
    [{ songId: 'demo-song', bars: '4' }, 'bars'],
    [{ songId: 'demo-song', bars: null }, 'bars'],
    [{ songId: 'demo-song', members: 1 }, 'members'],
    [{ songId: 'demo-song', members: 13 }, 'members'],
    [{ songId: 'demo-song', members: Number.NaN }, 'members'],
    [{ songId: 'demo-song', startBar: -1 }, 'startBar'],
    [{ songId: 'demo-song', startBar: 501 }, 'startBar'],
    [{ songId: 'demo-song', startBar: 1.2 }, 'startBar'],
    [{ songId: 'demo-song', seed: -1 }, 'seed'],
    [{ songId: 'demo-song', seed: 1.5 }, 'seed'],
    [{ songId: 'demo-song', ref: '../clip-54' }, 'ref'],
    [{ songId: 'demo-song', ref: '-flag-injection' }, 'ref'],
    [{ songId: 'demo-song', ref: 'clip-54:0' }, 'ref'],
    [{ songId: 'demo-song', ref: 'clip-54; rm -rf /' }, 'ref'],
    [{ songId: 'demo-song', ref: 123 }, 'ref'],
  ];

  for (const [payload, expectedField] of invalidPayloads) {
    assert.throws(
      () => parseCreateJobParams(payload),
      (e: unknown) => e instanceof GenParamError && e.field === expectedField && e.status === 400,
      `expected GenParamError(${expectedField}) for ${JSON.stringify(payload)}`,
    );
  }
});

test('jobId and output path containment reject path traversal', () => {
  assert.equal(isValidGenJobId('gen-m1234-1'), true);
  assert.equal(isValidGenJobId('gen75'), true);
  assert.equal(isValidGenJobId('../other'), false);
  assert.equal(isValidGenJobId('a/b'), false);
  assert.equal(isValidGenJobId('a\\b'), false);
  assert.equal(isValidGenJobId('.hidden'), false);
  assert.equal(isValidGenJobId('a..b'), false);
  assert.equal(isValidRefSpec('clip-54_002-094:4'), true);
  assert.equal(isValidRefSpec('clip-54_002-094'), true);
  assert.equal(isValidRefSpec('clip-54/sub'), false);

  const genRoot = path.resolve('tmp-media', 'posebench', 'gen');
  assert.equal(resolveGenOutputDir(genRoot, 'gen-abc-1'), path.join(genRoot, 'gen-abc-1'));
  assert.equal(resolveGenResultFile(genRoot, 'gen-abc-1', 'preview.mp4'), path.join(genRoot, 'gen-abc-1', 'preview.mp4'));
  assert.throws(() => resolveGenOutputDir(genRoot, '../escape'));
  assert.throws(() => resolveGenResultFile(genRoot, '..\\escape', 'routine.json'));
});

test('checkBeatsBarRange validates usable 8-count bars and reports first beat time', () => {
  const counts: { bar: number; count: number; t: number }[] = [];
  for (let bar = 0; bar <= 5; bar++) {
    for (let c = 1; c <= 8; c++) {
      counts.push({ bar, count: c, t: (bar * 8 + (c - 1)) * 0.4 });
    }
  }
  const ok = checkBeatsBarRange(counts, 2, 2);
  assert.deepEqual(ok.matchedBars, [2, 3]);
  assert.ok(Math.abs(ok.firstBeatSec - 6.4) < 1e-6);

  assert.throws(
    () => checkBeatsBarRange(counts, 10, 2),
    (e: unknown) => e instanceof GenParamError && e.field === 'startBar',
  );
});

test('parseSourcesTsv picks first base window with ref member and honours env override', () => {
  const tsv = [
    '# window\tmodel\taudio\tmembers\tstyle\tref',
    'clip-01_000-060\tsam3d\taudio1.json\t5\tother\t2',
    'clip-02_000-090\tsam3d\taudio2.json\t8\tbase\t',
    'clip-03_002-094\tsam3d\taudio3.json\t7\tbase\t4',
    'clip-04_010-080\tsam3d\taudio4.json\t9\tbase\t3',
  ].join('\n');

  const cfg = parseSourcesTsv(tsv);
  assert.equal(cfg.defaultRef, 'clip-03_002-094:4');
  assert.equal(cfg.refs.length, 4);

  const overridden = parseSourcesTsv(tsv, 'clip-04_010-080:3');
  assert.equal(overridden.defaultRef, 'clip-04_010-080:3');
});

test('buildGenerate4Spawn constructs safe args array and env with --out derived from jobId', () => {
  const posebenchDir = path.resolve('services', 'posebench');
  const mediaRootDir = path.resolve('private-data');
  const sam3dDir = path.join(mediaRootDir, 'third_party', 'sam-3d-body');
  const spec = buildGenerate4Spawn(
    {
      songId: 'demo-song',
      songTitle: 'Demo',
      audioJsonPath: path.join(mediaRootDir, 'songs', 'demo-song', 'beats.json'),
      audioFilePath: path.join(mediaRootDir, 'audio', 'demo-song.mp3'),
      startBar: 2,
      bars: 2,
      members: 4,
      seed: 1,
      ref: 'clip-54_002-094_f30:2',
    },
    'gen-test-1',
    {
      posebenchDir,
      mediaRootDir,
      sam3dDir,
      uvCmd: 'uv',
      baseEnv: { PATH: 'x', NODE_ENV: 'test' },
    },
  );

  assert.equal(spec.cmd, 'uv');
  assert.equal(spec.cwd, posebenchDir);
  assert.deepEqual(spec.args, [
    'run',
    '--project',
    posebenchDir,
    '--group',
    'sam3d',
    'python',
    path.join(posebenchDir, 'generate4.py'),
    path.join(mediaRootDir, 'songs', 'demo-song', 'beats.json'),
    '--writer',
    'learned',
    '--start-bar',
    '2',
    '--bars',
    '2',
    '--members',
    '4',
    '--seed',
    '1',
    '--ref=clip-54_002-094_f30:2',
    '--video',
    path.join(mediaRootDir, 'audio', 'demo-song.mp3'),
    '--out',
    'gen-test-1',
  ]);
  assert.equal(spec.env.KC_MEDIA_ROOT, mediaRootDir);
  assert.equal(spec.env.PYTHONPATH, sam3dDir);
  assert.equal(spec.env.PYTHONIOENCODING, 'utf-8');
  assert.equal(spec.env.PYTHONUNBUFFERED, '1');
  assert.equal(spec.env.KC_FPS, '30');

  const opts = { posebenchDir, mediaRootDir, sam3dDir, uvCmd: 'uv', baseEnv: { PATH: 'x', NODE_ENV: 'test' as const } };
  const base = {
    songId: 'demo-song',
    songTitle: 'Demo',
    audioJsonPath: path.join(mediaRootDir, 'songs', 'demo-song', 'beats.json'),
    audioFilePath: null,
    startBar: 2,
    bars: 2,
    members: 4,
    seed: 1,
    ref: null,
  };
  assert.ok(buildGenerate4Spawn({ ...base, style: 'phrase' }, 'gen-test-2', opts).args.includes('--phrase-first'));
  assert.ok(!buildGenerate4Spawn({ ...base, style: 'classic' }, 'gen-test-3', opts).args.includes('--phrase-first'));
  assert.ok(!buildGenerate4Spawn(base, 'gen-test-4', opts).args.includes('--phrase-first'));
});

test('applyGenLine parses generate4 stdout stages in order', () => {
  const p = initialGenProgress();
  assert.equal(p.stage, 'prepare');
  applyGenLine(p, 'shapes: 18 open pairs, 9 closed, 5 mixed');
  assert.equal(p.stages.prepare, 'done');
  assert.equal(p.stage, 'write');
  applyGenLine(p, 'learned writer: ok');
  assert.equal(p.stage, 'write');
  applyGenLine(p, 'formation track: ok');
  assert.equal(p.stages.write, 'done');
  assert.equal(p.stage, 'library');
  applyGenLine(p, 'lower-body library: 500 clean frontal clips (40 travelling) across 6 base windows');
  assert.equal(p.stages.library, 'done');
  assert.equal(p.stage, 'fit');
  applyGenLine(p, 'travel planted-foot slip: {"events": 0}');
  assert.equal(p.stages.fit, 'done');
  assert.equal(p.stage, 'render');
  applyGenLine(p, 'bar 2  (learned / second half: -)');
  assert.equal(p.stages.render, 'done');
  assert.ok(p.fraction >= 0.95);
});

const flush = () => new Promise((r) => setImmediate(r));

function makeFakeQueue(verify: (jobId: string, since: number) => Promise<void> = async () => undefined) {
  const runs: { input: CreateGenInput; jobId: string; cb: RunCallbacks; killed: boolean }[] = [];
  const attaches: { info: CreateGenAttachInfo; cb: RunCallbacks; killed: boolean }[] = [];
  const runner: CreateGenRunner = {
    run(input, jobId, cb) {
      const rec = { input, jobId, cb, killed: false };
      runs.push(rec);
      return { pid: 2000 + runs.length, logFile: `/logs/${jobId}.log`, kill: () => void (rec.killed = true) };
    },
    attach(info, cb) {
      const rec = { info, cb, killed: false };
      attaches.push(rec);
      return { pid: info.pid, logFile: info.logFile, kill: () => void (rec.killed = true) };
    },
  };
  let t = 10_000;
  const saves: PersistedCreateGenJob[][] = [];
  const queue = new CreateGenQueue({
    runner,
    verify,
    now: () => (t += 100),
    save: (jobs) => {
      saves.push(JSON.parse(JSON.stringify(jobs)) as PersistedCreateGenJob[]);
    },
  });
  return { queue, runs, attaches, saves };
}

const sampleInput = (seed = 1): CreateGenInput => ({
  songId: 'demo-song',
  songTitle: 'Demo Song',
  audioJsonPath: '/tmp/beats.json',
  audioFilePath: '/tmp/demo.mp3',
  startBar: 2,
  bars: 2,
  members: 4,
  seed,
  ref: 'clip-54_002-094:2',
});

test('CreateGenQueue runs strictly one job at a time in FIFO order and exposes result URLs on done', async () => {
  const { queue, runs } = makeFakeQueue();
  const a = queue.enqueue(sampleInput(1));
  const b = queue.enqueue(sampleInput(2));

  assert.equal(runs.length, 1);
  assert.equal(a.state, 'running');
  assert.equal(a.outputName, a.jobId);
  assert.equal(a.results, null);
  assert.equal(queue.get(b.jobId)?.state, 'queued');
  assert.equal(queue.get(b.jobId)?.queuePosition, 1);

  runs[0].cb.onLine('lower-body library: 100 clean frontal clips (10 travelling) across 3 base windows');
  assert.equal(queue.get(a.jobId)?.stage, 'fit');

  runs[0].cb.onExit({ code: 0 });
  await flush();

  const aDone = queue.get(a.jobId);
  assert.equal(aDone?.state, 'done');
  assert.equal(aDone?.progress, 1);
  assert.equal(aDone?.results?.previewUrl, `/api/create/results/${a.jobId}/preview`);
  assert.equal(aDone?.results?.routineUrl, `/api/create/results/${a.jobId}/routine.json`);
  assert.equal(aDone?.results?.sheetUrl, `/api/create/results/${a.jobId}/sheet`);

  assert.equal(runs.length, 2);
  assert.equal(queue.get(b.jobId)?.state, 'running');
});

test('CreateGenQueue surfaces failure logs and starts the next queued job', async () => {
  const { queue, runs } = makeFakeQueue();
  const a = queue.enqueue(sampleInput(1));
  const b = queue.enqueue(sampleInput(2));

  runs[0].cb.onLine('Traceback (most recent call last):');
  runs[0].cb.onLine('RuntimeError: CUDA out of memory');
  runs[0].cb.onExit({ code: 1 });
  await flush();

  const aFail = queue.get(a.jobId);
  assert.equal(aFail?.state, 'failed');
  assert.match(aFail?.error ?? '', /CUDA out of memory/);
  assert.equal(aFail?.tail.at(-1), 'RuntimeError: CUDA out of memory');
  assert.equal(queue.get(b.jobId)?.state, 'running');
});

test('Finding 2: pidIsOurs inspects live process command line on this platform (including Windows)', async () => {
  const ok = await pidIsOurs(process.pid, ['node']);
  assert.equal(ok, true);
  const nope = await pidIsOurs(process.pid, ['__definitely_not_in_node_cmdline__']);
  assert.equal(nope, false);
});

test('Finding 2: commandMatchesGenJob and isQueueGenerate4Command distinguish queue jobs from external runs', () => {
  const queueCmd = 'uv run --project C:\\repo\\services\\posebench --group sam3d python generate4.py beats.json --out gen-mja12345-1';
  assert.equal(commandMatchesGenJob(queueCmd, 'gen-mja12345-1'), true);
  assert.equal(commandMatchesGenJob(queueCmd, 'gen-mja12345-10'), false);
  assert.equal(isQueueGenerate4Command(queueCmd, []), true);
  assert.equal(isQueueGenerate4Command('python generate4.py beats.json --out gen75', []), false);
  assert.equal(isQueueGenerate4Command('python generate4.py beats.json --out custom-id', ['custom-id']), true);
  assert.equal(isQueueGenerate4Command('python other.py --out gen-mja12345-1', []), false);
});

test('Finding 2: CreateGenQueue refuses to spawn a new job while another queue generate4 process is still active', async () => {
  const runs: string[] = [];
  let externalActive = true;
  const queue = new CreateGenQueue({
    runner: {
      run(_input, jobId) {
        runs.push(jobId);
        return { pid: 9001, logFile: null, kill: () => undefined };
      },
      attach(info) {
        return { pid: info.pid, logFile: info.logFile, kill: () => undefined };
      },
    },
    verify: async () => undefined,
    hasActiveQueueProcess: async () => externalActive,
    busyPollMs: 25,
  });
  try {
    const job = queue.enqueue(sampleInput(1));
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(runs.length, 0);
    assert.equal(queue.get(job.jobId)?.state, 'queued');

    externalActive = false;
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(runs.length, 1);
    assert.equal(queue.get(job.jobId)?.state, 'running');
  } finally {
    queue.dispose();
  }
});

test('Finding 3: killTree waits for a real child process to exit before resolving', async () => {
  const child = spawnTree(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {});
  assert.ok(child.pid && pidExists(child.pid));
  const gone = await killTree(child, 500, 5000);
  assert.equal(gone, true);
  assert.equal(pidExists(child.pid!), false);
});

test('Finding 3: cancelling a running job waits for async kill to confirm exit before starting the next job', async () => {
  const runs: { jobId: string; cb: RunCallbacks; resolveKill?: (gone: boolean) => void }[] = [];
  const queue = new CreateGenQueue({
    runner: {
      run(_input, jobId, cb) {
        const rec: { jobId: string; cb: RunCallbacks; resolveKill?: (gone: boolean) => void } = { jobId, cb };
        runs.push(rec);
        return {
          pid: 3000 + runs.length,
          logFile: null,
          kill: () =>
            new Promise<boolean>((resolve) => {
              rec.resolveKill = resolve;
            }),
        };
      },
      attach(info) {
        return { pid: info.pid, logFile: info.logFile, kill: () => undefined };
      },
    },
    verify: async () => undefined,
  });

  const a = queue.enqueue(sampleInput(1));
  const b = queue.enqueue(sampleInput(2));
  assert.equal(runs.length, 1);

  assert.equal(queue.cancel(a.jobId), true);
  assert.equal(queue.get(a.jobId)?.state, 'cancelled');
  await flush();
  // Still killing job A -> job B MUST NOT start yet.
  assert.equal(runs.length, 1);
  assert.equal(queue.get(b.jobId)?.state, 'queued');

  // If kill timed out (false), job B still MUST NOT start until job A actually exits.
  runs[0].resolveKill!(false);
  await flush();
  assert.equal(runs.length, 1);
  assert.equal(queue.get(b.jobId)?.state, 'queued');

  // Once job A actually exits, job B starts.
  runs[0].cb.onExit({ code: null });
  await flush();
  assert.equal(runs.length, 2);
  assert.equal(queue.get(b.jobId)?.state, 'running');
});

test('Finding 4: cancel during recovery resolves ownership first, kills verified pids, and only then pumps next job', async () => {
  let resolveOwnership!: (pids: number[]) => void;
  let resolveKill!: (gone: boolean) => void;
  const killedPids: number[] = [];
  const started: string[] = [];
  let alive = true;

  const queue = new CreateGenQueue({
    runner: {
      run(_input, jobId) {
        started.push(jobId);
        return { pid: 5001, logFile: null, kill: () => Promise.resolve(true) };
      },
      attach(info, cb) {
        return createRecoveryAttach(
          { jobId: info.jobId, pid: info.pid, logFile: null },
          cb,
          {
            resolveOwnedPids: (_jobId, pid) =>
              pid !== null
                ? new Promise<number[]>((r) => {
                    resolveOwnership = r;
                  })
                : Promise.resolve(alive ? [4321] : []),
            pidExists: () => alive,
            killPid: (p) => {
              killedPids.push(p);
              return new Promise<boolean>((r) => {
                resolveKill = (gone) => {
                  if (gone) alive = false;
                  r(gone);
                };
              });
            },
            pollIntervalMs: 20,
          },
        );
      },
    },
    verify: async () => undefined,
  });

  const persisted: PersistedCreateGenJob[] = [
    {
      id: 'gen-recover-1',
      input: sampleInput(1),
      state: 'running',
      createdAt: 1000,
      startedAt: 1100,
      finishedAt: null,
      progress: initialGenProgress(),
      tail: [],
      error: null,
      pid: 4321,
      logFile: null,
    },
    {
      id: 'gen-recover-2',
      input: sampleInput(2),
      state: 'queued',
      createdAt: 1200,
      startedAt: null,
      finishedAt: null,
      progress: initialGenProgress(),
      tail: [],
      error: null,
      pid: null,
      logFile: null,
    },
  ];
  queue.restore(persisted);

  // Cancel arrives BEFORE ownership resolution completes!
  assert.equal(queue.cancel('gen-recover-1'), true);
  await flush();
  assert.deepEqual(killedPids, []);
  assert.deepEqual(started, []);

  // Ownership resolves -> kill MUST now be sent to 4321, and job 2 still waits for exit!
  resolveOwnership([4321]);
  await flush();
  assert.deepEqual(killedPids, [4321]);
  assert.deepEqual(started, []);

  // Process exits -> now job 2 starts!
  resolveKill(true);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(started, ['gen-recover-2']);
});

test('Finding 5: createCreateJobsPersister retains snapshot on failure and retries until disk succeeds', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kc-create-persist-'));
  try {
    const file = path.join(dir, 'create-jobs.json');
    let attempts = 0;
    let lastWritten = '';
    const persister = createCreateJobsPersister(file, {
      baseRetryMs: 20,
      maxRetryMs: 50,
      writeAtomically: async (_f, content) => {
        attempts++;
        if (attempts < 3) throw new Error('EPERM: transient lock');
        lastWritten = content;
        const { writeFile } = await import('node:fs/promises');
        await writeFile(file, content, 'utf8');
      },
    });
    const snap: PersistedCreateGenJob[] = [
      {
        id: 'gen-persist-1',
        input: sampleInput(1),
        state: 'running',
        createdAt: 1000,
        startedAt: 1100,
        finishedAt: null,
        progress: initialGenProgress(),
        tail: [],
        error: null,
        pid: 7777,
        logFile: null,
      },
    ];
    const first = await persister.save(snap);
    assert.equal(first, false);
    // Wait for backoff retries to succeed on attempt 3
    await new Promise((r) => setTimeout(r, 150));
    persister.dispose();
    assert.ok(attempts >= 3);
    assert.ok(lastWritten.includes('"running"'));
    const loaded = await readCreateJobsFile(file);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].state, 'running');
    assert.equal(loaded[0].pid, 7777);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Finding 5: CreateGenQueue persists running before spawn, keeps in-memory state on persist failure, and retries', async () => {
  const events: string[] = [];
  let failSaves = 2;
  const savedSnapshots: PersistedCreateGenJob[][] = [];
  const queue = new CreateGenQueue({
    runner: {
      run(_input, jobId) {
        events.push(`spawn:${jobId}`);
        return { pid: 8888, logFile: `/logs/${jobId}.log`, kill: () => undefined };
      },
      attach(info) {
        return { pid: info.pid, logFile: info.logFile, kill: () => undefined };
      },
    },
    verify: async () => undefined,
    saveRetryMs: 20,
    save: (jobs) => {
      events.push(`save:${jobs[0]?.state}:${jobs[0]?.pid ?? 'null'}`);
      if (failSaves > 0) {
        failSaves--;
        throw new Error('disk busy');
      }
      savedSnapshots.push(JSON.parse(JSON.stringify(jobs)) as PersistedCreateGenJob[]);
    },
  });
  try {
    const job = queue.enqueue(sampleInput(1));
    assert.equal(job.state, 'running');
    // Must persist 'running' before spawn, then persist again with pid after spawn
    const spawnIdx = events.findIndex((e) => e.startsWith('spawn:'));
    assert.ok(spawnIdx > 0);
    assert.ok(events.slice(0, spawnIdx).includes('save:running:null'));
    assert.ok(events.slice(spawnIdx + 1).includes('save:running:8888'));

    await new Promise((r) => setTimeout(r, 60));
    assert.ok(savedSnapshots.length >= 1);
    assert.equal(savedSnapshots.at(-1)?.[0].state, 'running');
    assert.equal(savedSnapshots.at(-1)?.[0].pid, 8888);
  } finally {
    queue.dispose();
  }
});

test('Finding 6: computePreviewCountTimes reflects 0.3s lead-in, variable tempo, and validates through parseGenRoutineV1', () => {
  // Bar 2 at 0.5s/beat (120 BPM), bar 3 at 0.4s/beat (150 BPM), bar 4 downbeat after
  const counts: { bar: number; count: number; t: number }[] = [];
  let t = 2.0;
  for (let c = 1; c <= 8; c++) {
    counts.push({ bar: 2, count: c, t: Math.round(t * 1000) / 1000 });
    t += 0.5;
  }
  for (let c = 1; c <= 8; c++) {
    counts.push({ bar: 3, count: c, t: Math.round(t * 1000) / 1000 });
    t += 0.4;
  }
  counts.push({ bar: 4, count: 1, t: Math.round(t * 1000) / 1000 });

  const timing = computePreviewCountTimes(counts, [2, 3]);
  assert.ok(timing);
  assert.equal(timing.countTimes.length, 16);
  // Preview starts 0.3s before first beat (2.0 - 0.3 = 1.7)
  assert.equal(timing.previewStartSec, 1.7);
  assert.equal(timing.countTimes[0], 0.3);
  assert.equal(timing.countTimes[1], 0.8);
  // Bar 3 count 1 is at 2.0 + 8*0.5 = 6.0 -> 6.0 - 1.7 = 4.3
  assert.equal(timing.countTimes[8], 4.3);
  // Bar 3 count 2 is at 6.4 -> 4.7 (faster tempo!)
  assert.equal(timing.countTimes[9], 4.7);
  // End time is 6.0 + 8*0.4 - 1.7 = 7.5
  assert.equal(timing.endTime, 7.5);

  const c = { pair: ['T side', 'T side'], move: 'snap' };
  const parsed = parseGenRoutineV1({
    audio: 'beats.json',
    bars: [2, 3],
    members: 4,
    seed: 1,
    reference: { window: 'w', member: 1 },
    notation: [Array.from({ length: 8 }, () => c), Array.from({ length: 8 }, () => c)],
    count_times: timing.countTimes,
    count_end_time: timing.endTime,
  });
  assert.deepEqual(parsed.count_times, timing.countTimes);
  assert.equal(parsed.count_end_time, timing.endTime);

  // Regularise keeps normal 150 BPM counts aligned
  assert.equal(regulariseCounts(counts).length, counts.length);
});

test('Finding 7: checkBeatsBarRange stops at a bar gap instead of skipping over missing bars', () => {
  // Full bars: [2, 4, 5] (bar 3 only has 4 counts -> gap!)
  const counts: { bar: number; count: number; t: number }[] = [];
  let t = 1.0;
  for (let c = 1; c <= 8; c++) counts.push({ bar: 2, count: c, t: (t += 0.4) });
  for (let c = 1; c <= 4; c++) counts.push({ bar: 3, count: c, t: (t += 0.4) });
  for (let c = 1; c <= 8; c++) counts.push({ bar: 4, count: c, t: (t += 0.4) });
  for (let c = 1; c <= 8; c++) counts.push({ bar: 5, count: c, t: (t += 0.4) });
  counts.push({ bar: 6, count: 1, t: (t += 0.4) });

  // Requesting startBar=2, bars=2 or bars=4 MUST stop at the gap (bar 3) and only match [2]
  assert.deepEqual(checkBeatsBarRange(counts, 2, 2).matchedBars, [2]);
  assert.deepEqual(checkBeatsBarRange(counts, 2, 4).matchedBars, [2]);
  // Starting at the gap throws 400
  assert.throws(() => checkBeatsBarRange(counts, 3, 2), (e: unknown) => e instanceof GenParamError && e.field === 'startBar');
  // Contiguous [4, 5] works
  assert.deepEqual(checkBeatsBarRange(counts, 4, 2).matchedBars, [4, 5]);
});

test('Finding 9: CreateGenQueue rejects identical active requests and allows retries after completion', async () => {
  const { queue, runs } = makeFakeQueue();
  const a = queue.enqueue(sampleInput(1));
  assert.throws(
    () => queue.enqueue(sampleInput(1)),
    (e: unknown) => e instanceof DuplicateCreateGenJobError && e.jobId === a.jobId,
  );
  // Same request with the phrase-first style is a different request; an old job without style counts as classic
  const aPhrase = queue.enqueue({ ...sampleInput(1), style: 'phrase' });
  assert.equal(queue.get(aPhrase.jobId)?.params.style, 'phrase');
  assert.equal(queue.get(a.jobId)?.params.style, 'classic');
  assert.throws(
    () => queue.enqueue({ ...sampleInput(1), style: 'classic' }),
    (e: unknown) => e instanceof DuplicateCreateGenJobError && e.jobId === a.jobId,
  );
  // Different seed is allowed
  const b = queue.enqueue(sampleInput(2));
  assert.equal(queue.get(b.jobId)?.state, 'queued');
  // Duplicate of queued job is also rejected
  assert.throws(
    () => queue.enqueue(sampleInput(2)),
    (e: unknown) => e instanceof DuplicateCreateGenJobError && e.jobId === b.jobId,
  );
  // Once job A finishes, the same request can be queued again
  runs[0].cb.onExit({ code: 0 });
  await flush();
  const aAgain = queue.enqueue(sampleInput(1));
  assert.notEqual(aAgain.jobId, a.jobId);
});
