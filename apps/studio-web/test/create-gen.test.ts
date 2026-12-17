import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  GenParamError,
  applyGenLine,
  checkBeatsBarRange,
  initialGenProgress,
  isValidGenJobId,
  isValidRefSpec,
  parseCreateJobParams,
} from '../src/lib/create/gen-params.ts';
import type { RunCallbacks } from '../src/lib/server/analysis-queue.ts';
import {
  CreateGenQueue,
  type CreateGenAttachInfo,
  type CreateGenInput,
  type CreateGenRunner,
  type PersistedCreateGenJob,
} from '../src/lib/server/create-gen-queue.ts';
import {
  buildGenerate4Spawn,
  parseSourcesTsv,
  resolveGenOutputDir,
  resolveGenResultFile,
} from '../src/lib/server/create-gen-spawn.ts';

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
  });

  const defaults = parseCreateJobParams({ songId: '한글-노래-1' });
  assert.deepEqual(defaults, {
    songId: '한글-노래-1',
    startBar: 2,
    bars: 8,
    members: 5,
    seed: 1,
    ref: null,
  });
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
    save: (jobs) => saves.push(JSON.parse(JSON.stringify(jobs)) as PersistedCreateGenJob[]),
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
  assert.equal(aDone?.results?.previewUrl, `/api/create/results/${a.jobId}/preview.mp4`);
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
