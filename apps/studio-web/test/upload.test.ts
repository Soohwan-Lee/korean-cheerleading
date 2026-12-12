import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isValidClipId } from '../src/lib/server/media.ts';
import { clipIdFromFileName, saveStream, UploadError, uniqueId } from '../src/lib/server/upload.ts';

test('clipIdFromFileName: always yields a valid id', () => {
  const stamp = () => '261213120000';
  const cases: [string, string][] = [
    ['UJlXXOm4xeg.mp4', 'UJlXXOm4xeg'],
    ['-a1BDL2Jjsw.mp4', 'a1BDL2Jjsw'],
    ['My Rehearsal (v2).MOV', 'My-Rehearsal-v2'],
    ['연습영상.mp4', 'clip-261213120000'],
    ['..mp4', 'clip-261213120000'],
    ['a..b.mp4', 'a.b'],
  ];
  for (const [file, want] of cases) {
    const id = clipIdFromFileName(file, stamp);
    assert.equal(isValidClipId(id), true, `${file} -> ${id}`);
    assert.equal(id, want, file);
  }
  assert.ok(clipIdFromFileName('x'.repeat(200) + '.mp4', stamp).length <= 64);
});

test('uniqueId: appends a counter until free', () => {
  const taken = new Set(['a', 'a-2']);
  assert.equal(uniqueId('a', (id) => taken.has(id)), 'a-3');
  assert.equal(uniqueId('b', (id) => taken.has(id)), 'b');
});

function streamOf(chunks: Uint8Array[], failAfter?: number): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (failAfter !== undefined && i === failAfter) return controller.error(new Error('connection reset'));
      if (i < chunks.length) controller.enqueue(chunks[i++]);
      else controller.close();
    },
  });
}

test('saveStream: writes the body to disk through a .part file and returns the size', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kc-up-'));
  try {
    const chunks = [new Uint8Array(1000).fill(1), new Uint8Array(500).fill(2)];
    const bytes = await saveStream(streamOf(chunks), dir, 'v.mp4', 1 << 20);
    assert.equal(bytes, 1500);
    assert.deepEqual(await readdir(dir), ['v.mp4']);
    const data = await readFile(path.join(dir, 'v.mp4'));
    assert.equal(data.length, 1500);
    assert.equal(data[0], 1);
    assert.equal(data[1499], 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('saveStream: refuses over-size bodies (413) and leaves nothing behind', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kc-up-'));
  try {
    await assert.rejects(saveStream(streamOf([new Uint8Array(600), new Uint8Array(600)]), dir, 'v.mp4', 1000), (e: unknown) => e instanceof UploadError && e.status === 413);
    assert.deepEqual(await readdir(dir), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('saveStream: a dropped connection or an empty body leaves no partial file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kc-up-'));
  try {
    await assert.rejects(saveStream(streamOf([new Uint8Array(10), new Uint8Array(10)], 1), dir, 'v.mp4', 1000), (e: unknown) => e instanceof UploadError && e.status === 400);
    await assert.rejects(saveStream(streamOf([]), dir, 'v.mp4', 1000), (e: unknown) => e instanceof UploadError && e.status === 400);
    assert.deepEqual(await readdir(dir), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
