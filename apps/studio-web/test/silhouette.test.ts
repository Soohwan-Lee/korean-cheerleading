import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { feetOf, mannequinShapes } from '../src/lib/create/silhouette.ts';

const lib = JSON.parse(readFileSync(new URL('../../../packages/shared-domain/test/fixtures/motion-lib.min.json', import.meta.url), 'utf8'));
const frame = lib.moves.find((m: { pose: string }) => m.pose === 't').snippets[0].kp[12];

test('mannequin: finite polygons, only neutral body parts, legs behind the pelvis and arms in front', () => {
  const shapes = mannequinShapes(frame);
  assert.ok(shapes.length >= 15);
  for (const s of shapes) for (const p of s.pts) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), s.part);
  assert.deepEqual([...new Set(shapes.map((s) => s.role))].sort(), ['far', 'head', 'near', 'torso']);
  for (const s of shapes) assert.ok(!/skirt|hair|pom|face/.test(s.part), `no costume part: ${s.part}`);
  const order = shapes.map((s) => s.part);
  assert.ok(order.indexOf('leg-l-thigh') < order.indexOf('pelvis'));
  assert.ok(order.indexOf('chest') < order.indexOf('arm-r-upper'));
});

test('mannequin: the floor point sits just below the lower ankle', () => {
  const f = feetOf(frame);
  const ankle = Math.min(frame[15][1], frame[16][1]);
  assert.ok(f.y < ankle && f.y > ankle - 0.3);
});
