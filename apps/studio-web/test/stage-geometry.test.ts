import assert from 'node:assert/strict';
import test from 'node:test';
import { depthScale, drawOrder, projectFloor, stageView, topViewPoint } from '../src/lib/create/stage-geometry.ts';

test('farther floor points are higher on screen and smaller; x is symmetric around the centre', () => {
  const v = stageView(1000, 560);
  const front = projectFloor(v, 0, 0);
  const back = projectFloor(v, 0, 4);
  assert.ok(back.sy < front.sy && back.k < front.k);
  assert.ok(Math.abs(depthScale(4) - 0.82) < 1e-9);
  const l = projectFloor(v, -3, 2);
  const r = projectFloor(v, 3, 2);
  assert.ok(Math.abs(l.sx + r.sx - 2 * v.cx) < 1e-9);
  assert.ok(front.sy < v.height, 'front edge of the stage is inside the canvas');
});

test('the whole 8 m stage width fits horizontally at the front edge', () => {
  for (const [w, h] of [[640, 420], [900, 500], [1300, 760]] as const) {
    const v = stageView(w, h);
    assert.ok(projectFloor(v, -4, 0).sx > 0 && projectFloor(v, 4, 0).sx < w);
    assert.ok(projectFloor(v, 0, 4).sy - 2.6 * projectFloor(v, 0, 4).k > -h * 0.15, 'back row heads stay in view');
  }
});

test('draw order is back to front and stable', () => {
  assert.deepEqual(drawOrder([1, 3, 3, 0]), [1, 2, 0, 3]);
});

test('top view puts the front edge at the bottom', () => {
  const box = { x: 10, y: 20, w: 200, h: 100 };
  assert.deepEqual(topViewPoint(box, 0, 0), { px: 110, py: 120 });
  assert.deepEqual(topViewPoint(box, -4, 4), { px: 10, py: 20 });
});
