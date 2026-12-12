import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  MOTION_CURATION_SCHEMA,
  MotionCurationParseError,
  applyCuration,
  curationProgress,
  emptyCuration,
  parseMotionCuration,
  parseMotionLib,
  snippetVerdict,
  type MotionCuration,
} from '../src/index.ts';

const fixture: unknown = JSON.parse(readFileSync(new URL('./fixtures/motion-lib.min.json', import.meta.url), 'utf8'));
const lib = () => parseMotionLib(JSON.parse(JSON.stringify(fixture)));
const cur = (patch: Partial<MotionCuration>): MotionCuration => ({ ...emptyCuration(), ...patch });
const ids = (l: ReturnType<typeof lib>, moveId: string) => l.moves.find((m) => m.id === moveId)!.snippets.map((s) => s.id);

test('parses and normalises a curation document', () => {
  const parsed = parseMotionCuration({
    schema: MOTION_CURATION_SCHEMA,
    updatedAt: '2026-12-13T00:00:00.000Z',
    snippets: { 'a:m1:1.00': { status: 'approved', label: 'hands-on-hips' }, 'a:m1:2.00': { status: 'rejected', label: 't' } },
    rules: [{ type: 'exclude-member', clipId: 'a', member: 'm9', note: 'costume' }, { type: 'exclude-clip', clipId: 'b', extra: 1 }],
    unknown: true,
  });
  assert.deepEqual(parsed.snippets['a:m1:1.00'], { status: 'approved', label: 'hands-on-hips' });
  assert.deepEqual(parsed.snippets['a:m1:2.00'], { status: 'rejected' }, 'a label on a rejected snippet is dropped');
  assert.deepEqual(parsed.rules, [{ type: 'exclude-member', clipId: 'a', member: 'm9', note: 'costume' }, { type: 'exclude-clip', clipId: 'b' }]);
  assert.deepEqual(parseMotionCuration(JSON.parse(JSON.stringify(parsed))), parsed);
  assert.deepEqual(parseMotionCuration({ schema: MOTION_CURATION_SCHEMA }).snippets, {});
});

test('rejects malformed curation with a readable path', () => {
  const bad: [unknown, RegExp][] = [
    [{ schema: 'x' }, /schema/],
    [{ schema: MOTION_CURATION_SCHEMA, snippets: { 'a~m': { status: 'approved' } } }, /base snippet id/],
    [{ schema: MOTION_CURATION_SCHEMA, snippets: { a: { status: 'maybe' } } }, /status/],
    [{ schema: MOTION_CURATION_SCHEMA, snippets: { a: { status: 'approved', label: 'pretzel' } } }, /unknown pose/],
    [{ schema: MOTION_CURATION_SCHEMA, rules: [{ type: 'exclude-member', clipId: 'a' }] }, /member/],
    [{ schema: MOTION_CURATION_SCHEMA, rules: [{ type: 'nuke', clipId: 'a' }] }, /type/],
  ];
  for (const [input, re] of bad) assert.throws(() => parseMotionCuration(input), (e: unknown) => e instanceof MotionCurationParseError && re.test(e.message));
});

test('rejected snippets are dropped, approved ones are flagged, others are untouched', () => {
  const l = lib();
  const out = applyCuration(l, cur({ snippets: { 'fixture:t:0': { status: 'rejected' }, 'fixture:t:1': { status: 'approved' } } }));
  assert.deepEqual(ids(out, 't-hold'), ['fixture:t:1']);
  assert.equal(out.moves.find((m) => m.id === 't-hold')!.snippets[0].approved, true);
  assert.equal(out.moves.find((m) => m.id === 'high-v-hold')!.snippets[0].approved, undefined);
  assert.equal(ids(l, 't-hold').length, 2, 'input library is not mutated');
});

test('a mirrored (~m) id maps to its base id', () => {
  const out = applyCuration(lib(), cur({ snippets: { 'fixture:t:0': { status: 'rejected' } } }));
  assert.equal(snippetVerdict(cur({ snippets: { 'fixture:t:0': { status: 'rejected' } } }), { id: 'fixture:t:0~m', clipId: 'fixture', member: 'm1' }), 'rejected');
  assert.equal(ids(out, 't-hold').includes('fixture:t:0'), false);
});

test('relabelling moves a snippet to the hold move of the new pose, creating it when needed', () => {
  const out = applyCuration(lib(), cur({ snippets: { 'fixture:dagger:0': { status: 'approved', label: 'hands-on-hips' }, 'fixture:t:0': { status: 'approved', label: 'high-v' } } }));
  assert.deepEqual(ids(out, 'dagger-hold'), ['fixture:dagger:1']);
  const hips = out.moves.find((m) => m.pose === 'hands-on-hips')!;
  assert.equal(hips.kind, 'hold');
  assert.equal(hips.beats, 1);
  assert.deepEqual(hips.snippets.map((s) => s.id), ['fixture:dagger:0']);
  assert.ok(ids(out, 'high-v-hold').includes('fixture:t:0'));
  parseMotionLib(JSON.parse(JSON.stringify(out))); // still a valid library
});

test('bulk rules exclude a member or a clip, but an explicit approval rescues a snippet', () => {
  const l = lib();
  const member = applyCuration(l, cur({ rules: [{ type: 'exclude-member', clipId: 'fixture', member: 'm1' }] }));
  for (const m of member.moves) assert.ok(m.snippets.every((s) => s.member !== 'm1'));
  assert.equal(ids(member, 't-hold').length, 1);
  const clip = applyCuration(l, cur({ rules: [{ type: 'exclude-clip', clipId: 'fixture' }] }));
  assert.ok(clip.moves.every((m) => m.snippets.length === 0));
  const rescued = applyCuration(l, cur({ rules: [{ type: 'exclude-member', clipId: 'fixture', member: 'm1' }], snippets: { 'fixture:t:0': { status: 'approved' } } }));
  assert.deepEqual(ids(rescued, 't-hold'), ['fixture:t:0', 'fixture:t:1']);
});

test('applyCuration is idempotent and progress counts verdicts', () => {
  const c = cur({ snippets: { 'fixture:t:0': { status: 'rejected' }, 'fixture:dagger:0': { status: 'approved', label: 'hands-on-hips' } }, rules: [{ type: 'exclude-member', clipId: 'fixture', member: 'm2' }] });
  const once = applyCuration(lib(), c);
  assert.deepEqual(applyCuration(once, c), once);
  const p = curationProgress(lib(), c).find((x) => x.moveId === 't-hold')!;
  assert.deepEqual(p, { moveId: 't-hold', total: 2, approved: 0, rejected: 2 });
});
