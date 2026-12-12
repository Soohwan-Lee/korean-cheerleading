import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { COCO_MIRROR, MotionLibParseError, mirrorMotionFrame, mirrorMotionSnippet, parseMotionLib } from '../src/index.ts';

const fixture: unknown = JSON.parse(readFileSync(new URL('./fixtures/motion-lib.min.json', import.meta.url), 'utf8'));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

test('parses the synthetic fixture and round-trips through JSON', () => {
  const lib = parseMotionLib(fixture);
  assert.equal(lib.stepsPerBeat, 12);
  assert.equal(lib.moves.length, 6);
  const dagger = lib.moves.find((m) => m.pose === 'dagger')!;
  assert.equal(dagger.snippets[0].kp.length, 13);
  assert.equal(dagger.snippets[0].kp[0].length, 17);
  assert.deepEqual(parseMotionLib(JSON.parse(JSON.stringify(lib))), lib);
});

test('rejects malformed libraries with a readable path', () => {
  const cases: [string, (lib: any) => void, RegExp][] = [
    ['schema', (l) => { l.schema = 'kc-motion-lib-v0'; }, /schema/],
    ['frame count', (l) => { l.moves[0].snippets[0].kp.pop(); }, /moves\[0\]\.snippets\[0\]\.kp.*13 frames/],
    ['joint count', (l) => { l.moves[1].snippets[0].kp[2].pop(); }, /kp\[2\].*17 joints/],
    ['NaN', (l) => { l.moves[0].snippets[1].kp[0][3][0] = null; }, /finite number/],
    ['unknown pose', (l) => { l.moves[2].pose = 'pretzel'; }, /unknown pose/],
    ['quality range', (l) => { l.moves[0].snippets[0].quality = 1.5; }, /quality/],
    ['duplicate move', (l) => { l.moves[1].id = l.moves[0].id; }, /duplicate move/],
    ['duplicate snippet', (l) => { l.moves[1].snippets[0].id = l.moves[0].snippets[0].id; }, /duplicate snippet/],
    ['dangling mirror', (l) => { l.moves[0].mirrorOf = 'nope'; }, /unknown move/],
    ['kind', (l) => { l.moves[0].kind = 'dance'; }, /kind/],
  ];
  for (const [name, mutate, expected] of cases) {
    const bad = clone(fixture);
    mutate(bad);
    assert.throws(() => parseMotionLib(bad), (e: unknown) => e instanceof MotionLibParseError && expected.test(e.message), name);
  }
});

test('mirroring swaps left/right joints and negates x (twice = identity)', () => {
  const lib = parseMotionLib(fixture);
  const frame = lib.moves[1].snippets[0].kp[6];
  const m = mirrorMotionFrame(frame);
  for (let i = 0; i < 17; i++) {
    assert.equal(m[i][0], -frame[COCO_MIRROR[i]][0]);
    assert.equal(m[i][1], frame[COCO_MIRROR[i]][1]);
  }
  assert.deepEqual(mirrorMotionFrame(m), frame);
  const s = mirrorMotionSnippet(lib.moves[0].snippets[0]);
  assert.equal(s.id, `${lib.moves[0].snippets[0].id}~m`);
  assert.equal(s.kp.length, 13);
});
