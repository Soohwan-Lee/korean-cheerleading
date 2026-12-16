import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { drawPictogram } from '../src/lib/create/pictogram-draw.ts';

const lib = JSON.parse(readFileSync(new URL('../../../packages/shared-domain/test/fixtures/motion-lib.min.json', import.meta.url), 'utf8'));
const frame = lib.moves.find((m: { pose: string }) => m.pose === 't').snippets[0].kp[12] as [number, number, number][];

interface Op {
  fn: string;
  alpha: number;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  args: unknown[];
}

function mockCtx() {
  const ops: Op[] = [];
  const state = { globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', font: '', textAlign: 'start', textBaseline: 'alphabetic' };
  const record = (fn: string, ...args: unknown[]) => ops.push({ fn, alpha: state.globalAlpha, fillStyle: state.fillStyle, strokeStyle: state.strokeStyle, lineWidth: state.lineWidth, args });
  const ctx = {
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(v: number) { state.globalAlpha = v; },
    get fillStyle() { return state.fillStyle; },
    set fillStyle(v: string) { state.fillStyle = v; },
    get strokeStyle() { return state.strokeStyle; },
    set strokeStyle(v: string) { state.strokeStyle = v; },
    get lineWidth() { return state.lineWidth; },
    set lineWidth(v: number) { state.lineWidth = v; },
    get lineCap() { return state.lineCap; },
    set lineCap(v: string) { state.lineCap = v; },
    get lineJoin() { return state.lineJoin; },
    set lineJoin(v: string) { state.lineJoin = v; },
    get font() { return state.font; },
    set font(v: string) { state.font = v; },
    get textAlign() { return state.textAlign; },
    set textAlign(v: string) { state.textAlign = v; },
    get textBaseline() { return state.textBaseline; },
    set textBaseline(v: string) { state.textBaseline = v; },
    save: () => record('save'),
    restore: () => record('restore'),
    beginPath: () => record('beginPath'),
    closePath: () => record('closePath'),
    moveTo: (x: number, y: number) => record('moveTo', x, y),
    lineTo: (x: number, y: number) => record('lineTo', x, y),
    arcTo: (x1: number, y1: number, x2: number, y2: number, r: number) => record('arcTo', x1, y1, x2, y2, r),
    arc: (x: number, y: number, r: number) => record('arc', x, y, r),
    ellipse: (x: number, y: number, rx: number, ry: number) => record('ellipse', x, y, rx, ry),
    fill: () => record('fill'),
    stroke: () => record('stroke'),
    fillText: (text: string, x: number, y: number) => record('fillText', text, x, y),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, ops };
}

test('drawPictogram draws shadow, pale body (0.26), full-ink arms after body, and optional label disc', () => {
  const { ctx, ops } = mockCtx();
  const px = 100;
  const map = (p: { x: number; y: number }): [number, number] => [200 + p.x * px, 250 - p.y * px];
  drawPictogram(ctx, frame, map, px, { label: '3' });

  const shadow = ops.find((o) => o.fn === 'ellipse');
  assert.ok(shadow && shadow.fillStyle === 'rgba(26, 33, 48, 0.10)');

  // body strokes/fills use 0.26 alpha; arm strokes use full 1.0 alpha and come after body
  const bodyIdx = ops.findIndex((o) => o.fn === 'fill' && Math.abs(o.alpha - 0.26) < 1e-6);
  const armIdx = ops.findIndex((o) => o.fn === 'stroke' && Math.abs(o.alpha - 1) < 1e-6 && o.strokeStyle === '#1a2130');
  assert.ok(bodyIdx >= 0 && armIdx > bodyIdx, 'arms must be drawn after body');

  // label disc drawn above head with Barlow Condensed 700
  const label = ops.find((o) => o.fn === 'fillText');
  assert.ok(label && label.args[0] === '3');
  const headArc = ops.find((o) => o.fn === 'arc' && Math.abs(o.alpha - 0.26) < 1e-6);
  assert.ok(headArc && (label.args[2] as number) < (headArc.args[1] as number), 'label sits above head');
});

test('drawPictogram dims far-side limb to 55% when joints carry depth, and honours quiet body alpha (0.18)', () => {
  const { ctx, ops } = mockCtx();
  const withDepth = frame.map((j, i) => [j[0], j[1], j[2], [5, 7, 9, 11, 13, 15].includes(i) ? 2.0 : 1.0]);
  const map = (p: { x: number; y: number }): [number, number] => [200 + p.x * 100, 250 - p.y * 100];
  drawPictogram(ctx, withDepth, map, 100, { quiet: true });

  const legStrokes = ops.filter((o) => o.fn === 'stroke' && o.lineWidth > 22);
  assert.equal(legStrokes.length, 2);
  assert.ok(Math.abs(legStrokes[0].alpha - 0.18 * 0.55) < 1e-6, `far leg alpha ${legStrokes[0].alpha}`);
  assert.ok(Math.abs(legStrokes[1].alpha - 0.18) < 1e-6, `near leg alpha ${legStrokes[1].alpha}`);
});
