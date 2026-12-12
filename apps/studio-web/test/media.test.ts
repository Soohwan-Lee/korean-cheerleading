import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { clipDir, isValidClipId, libraryDir } from '../src/lib/server/media.ts';

test('clip ids: YouTube-style ids (leading - or _) are valid, traversal is not', () => {
  for (const ok of ['UJlXXOm4xeg', '-a1BDL2Jjsw', '_abc', '85lm-30fps', 'a', 'clip.v2', 'x'.repeat(128)]) assert.equal(isValidClipId(ok), true, ok);
  for (const bad of ['', '.', '..', '../x', 'a/b', 'a\\b', 'a\0b', '.hidden', 'a..b', ' a', 'a b', 'ü', 'x'.repeat(129), '/abs']) assert.equal(isValidClipId(bad), false, JSON.stringify(bad));
});

test('clipDir stays inside the library root', () => {
  const dir = clipDir('-a1BDL2Jjsw');
  assert.equal(path.dirname(dir), path.resolve(libraryDir()));
  assert.equal(path.basename(dir), '-a1BDL2Jjsw');
  assert.throws(() => clipDir('../escape'));
});
