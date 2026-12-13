import assert from 'node:assert/strict';
import test from 'node:test';
import { applyHomography, homographyFromPoints } from '@kc/shared-domain';
import {
  floorCliArgs, floorProblem, floorSize, floorState, gridLines, initialDraft, orderCorners, parseFloorRequest, stagePoints, type Pt,
} from '../src/lib/analysis/floor-calib.ts';

const NL: Pt = [0.12, 0.93], NR: Pt = [0.88, 0.93], FR: Pt = [0.74, 0.52], FL: Pt = [0.26, 0.52];

test('corners are ordered near-left, near-right, far-right, far-left whatever the click order', () => {
  const perms: Pt[][] = [[NL, NR, FR, FL], [FL, FR, NR, NL], [FR, NL, FL, NR], [NR, FL, NL, FR]];
  for (const p of perms) assert.deepEqual(orderCorners(p), [NL, NR, FR, FL]);
  assert.equal(orderCorners([NL, NR, FR]), null);
});

test('problems: missing points, outside the frame, size, degenerate, twisted', () => {
  const ok = { points: [NL, NR, FR, FL], stageW: 10, stageD: 6 };
  assert.equal(floorProblem(ok), null);
  assert.match(floorProblem({ ...ok, points: [NL, NR, FR] }) ?? '', /4점/);
  assert.match(floorProblem({ ...ok, points: [NL, NR, FR, [1.4, 0.5]] }) ?? '', /영상 밖/);
  assert.match(floorProblem({ ...ok, stageW: 0.2 }) ?? '', /1~60m/);
  assert.match(floorProblem({ ...ok, stageD: Number.NaN }) ?? '', /1~60m/);
  assert.match(floorProblem({ ...ok, points: [[0.5, 0.5], [0.51, 0.5], [0.5, 0.51], [0.51, 0.51]] }) ?? '', /가깝|한 줄/);
  assert.match(floorProblem({ ...ok, points: [[0.1, 0.9], [0.9, 0.9], [0.5, 0.5], [0.5, 0.7]] }) ?? '', /꼬여|가깝|한 줄|좌표/);
});

test('CLI flags: ordered, rounded, validated; auto clears the floor', () => {
  assert.deepEqual(floorCliArgs({ points: [FL, NR, FR, NL], stageW: 9.5, stageD: 6 }), ['--floor=0.12,0.93,0.88,0.93,0.74,0.52,0.26,0.52', '--stage-w=9.5', '--stage-d=6']);
  assert.deepEqual(floorCliArgs('auto'), ['--floor=']);
  assert.throws(() => floorCliArgs({ points: [NL, NR, FR, FL], stageW: 100, stageD: 6 }), /1~60m/);
});

test('request body: absent / null = no change, auto, a valid calibration, anything else is an error', () => {
  assert.equal(parseFloorRequest(undefined), undefined);
  assert.equal(parseFloorRequest({}), undefined);
  assert.equal(parseFloorRequest({ floor: null }), undefined);
  assert.equal(parseFloorRequest({ floor: 'auto' }), 'auto');
  const ok = parseFloorRequest({ floor: { points: [NL, NR, FR, FL], stageW: 8, stageD: 5 } });
  assert.deepEqual(ok, { points: [NL, NR, FR, FL], stageW: 8, stageD: 5 });
  assert.throws(() => parseFloorRequest({ floor: 'sure' }), /올바르지/);
  assert.throws(() => parseFloorRequest({ floor: { points: [[0, 0]], stageW: 8, stageD: 5 } }), /4점/);
  assert.throws(() => parseFloorRequest({ floor: { points: [NL, NR, FR, FL], stageW: '8', stageD: 5 } }), /가로/);
  assert.throws(() => parseFloorRequest({ floor: { points: [NL, NR, FR, FL], stageW: -3, stageD: 5 } }), /1~60m/);
  assert.throws(() => parseFloorRequest({ floor: { points: [['a', 1], NR, FR, FL], stageW: 8, stageD: 5 } }), /4점/);
});

test('state and initial draft come from the analysis floor', () => {
  assert.equal(floorState(null), 'none');
  assert.equal(floorState({ imagePoints: [], stagePoints: [], method: 'auto-feet' }), 'approximate');
  const manual = { imagePoints: [NL, NR, FR, FL], stagePoints: stagePoints(9.5, 6), method: 'manual-4pt' };
  assert.equal(floorState(manual), 'calibrated');
  assert.deepEqual(floorSize(manual), { w: 9.5, d: 6 });
  assert.deepEqual(initialDraft(manual), { points: [NL, NR, FR, FL], stageW: 9.5, stageD: 6 });
  assert.deepEqual(initialDraft({ ...manual, method: 'auto-feet' }), { points: [], stageW: 10, stageD: 6 });
  assert.deepEqual(initialDraft(null), { points: [], stageW: 10, stageD: 6 });
});

test('grid: border passes through the four points, one line per metre, centre line in the middle of the near edge', () => {
  const input = { points: [NL, NR, FR, FL], stageW: 10, stageD: 6 };
  const lines = gridLines(input);
  const edges = lines.filter((l) => l.kind === 'edge');
  assert.equal(edges.length, 4);
  const near = edges[0];
  assert.ok(Math.abs(near.a[0] - NL[0]) < 1e-9 && Math.abs(near.b[0] - NR[0]) < 1e-9);
  assert.equal(lines.filter((l) => l.kind === 'centre').length, 1);
  assert.equal(lines.filter((l) => l.kind === 'metre').length, 8 + 5); // x = -4..-1 and 1..4, y = 1..5
  const centre = lines.find((l) => l.kind === 'centre')!;
  const h = homographyFromPoints(stagePoints(10, 6), [NL, NR, FR, FL])!;
  const [cx, cy] = applyHomography(h, 0, 0)!;
  assert.ok(Math.abs(centre.a[0] - cx) < 1e-9 && Math.abs(centre.a[1] - cy) < 1e-9);
  assert.deepEqual(gridLines({ ...input, points: [NL, NR] }), []);
});
