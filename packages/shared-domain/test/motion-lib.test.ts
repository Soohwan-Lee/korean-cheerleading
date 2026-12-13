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

/** A phrase move of `beats` beats made from the fixture's one-beat frames (stands in for a mined 8-/4-count phrase). */
function phraseMove(lib: any, id: string, beats: number, kind = 'phrase') {
  const frames: unknown[] = [];
  const hold = lib.moves[0].snippets[0].kp as unknown[];
  for (let b = 0; b < beats; b++) frames.push(...(b === 0 ? hold : hold.slice(1)));
  return {
    id,
    label: '기본 자세×2',
    pose: null,
    kind,
    beats,
    mirrorOf: null,
    snippets: [
      {
        id: `c:m1:1.00+${beats}b`,
        clipId: 'c',
        member: 'm1',
        t0: 1,
        t1: 1 + beats * 0.4,
        quality: 0.88,
        snapAt: 0.25,
        labels: Array.from({ length: beats }, (_, i) => (i === 3 ? null : 'neutral')),
        legs: 'mixed',
        legsByBeat: Array.from({ length: beats }, (_, i) => (i === 2 ? 'wide' : 'stand')),
        changes: 2,
        agree: 3,
        weakBeats: [beats - 1],
        kp: frames,
      },
    ],
  };
}

test('keeps the optional A8b snippet fields (labels, legs, legsByBeat, changes, agree, weakBeats) and pose:null phrase moves', () => {
  const lib: any = clone(fixture);
  lib.moves.push(phraseMove(lib, 'phrase8-a', 8), phraseMove(lib, 'phrase4-a', 4));
  lib.moves.push({ id: 'kneel-hold', label: '무릎', pose: null, kind: 'hold', beats: 1, mirrorOf: null, snippets: [{ ...clone(lib.moves[0].snippets[0]), id: 'k1', labels: ['neutral'], legs: 'kneel' }] });
  const parsed = parseMotionLib(lib);
  const p8 = parsed.moves.find((m) => m.id === 'phrase8-a')!;
  assert.equal(p8.kind, 'phrase');
  assert.equal(p8.pose, null);
  assert.equal(p8.beats, 8);
  const s = p8.snippets[0];
  assert.equal(s.kp.length, 8 * 12 + 1);
  assert.deepEqual(s.weakBeats, [7]);
  assert.equal(s.labels?.length, 8);
  assert.equal(s.labels?.[3], null);
  assert.equal(s.legsByBeat?.[2], 'wide');
  assert.equal(s.legs, 'mixed');
  assert.equal(s.changes, 2);
  assert.equal(s.agree, 3);
  assert.equal(parsed.moves.find((m) => m.id === 'kneel-hold')!.snippets[0].legs, 'kneel');
  assert.equal(parsed.moves.find((m) => m.id === 'kneel-hold')!.pose, null);
  // snippets of the original fixture carry none of the optional fields
  assert.equal('labels' in parsed.moves[0].snippets[0], false);
  assert.deepEqual(parseMotionLib(JSON.parse(JSON.stringify(parsed))), parsed);
});

test('accepts the literal phrase8 / phrase4 kinds (read as kind "phrase") and checks their beat count', () => {
  const lib: any = clone(fixture);
  lib.moves.push(phraseMove(lib, 'p8', 8, 'phrase8'), phraseMove(lib, 'p4', 4, 'phrase4'));
  const parsed = parseMotionLib(lib);
  assert.deepEqual(parsed.moves.slice(-2).map((m) => [m.kind, m.beats]), [['phrase', 8], ['phrase', 4]]);
  const bad: any = clone(fixture);
  bad.moves.push(phraseMove(bad, 'p8', 4, 'phrase8'));
  assert.throws(() => parseMotionLib(bad), (e: unknown) => e instanceof MotionLibParseError && /phrase8.*8/.test(e.message));
});

test('rejects malformed optional snippet fields', () => {
  const cases: [string, (l: any) => void, RegExp][] = [
    ['weakBeats out of range', (l) => { l.moves.at(-1).snippets[0].weakBeats = [8]; }, /weakBeats\[0\].*0\.\.7/],
    ['labels not an array', (l) => { l.moves.at(-1).snippets[0].labels = 'neutral'; }, /labels.*array/],
    ['changes not a number', (l) => { l.moves.at(-1).snippets[0].changes = 'x'; }, /changes.*finite/],
  ];
  for (const [name, mutate, expected] of cases) {
    const bad: any = clone(fixture);
    bad.moves.push(phraseMove(bad, 'p8', 8));
    mutate(bad);
    assert.throws(() => parseMotionLib(bad), (e: unknown) => e instanceof MotionLibParseError && expected.test(e.message), name);
  }
});
