'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { memberColor, sampleRealization, type RealizedFrame, type Realization } from '@kc/gen';
import { SKELETON_EDGES, paletteFor, silhouetteShapes, type Pt } from '@/lib/create/silhouette';
import { STAGE_D_M, STAGE_W_M, depthScale, drawOrder, projectFloor, stageView, topViewPoint } from '@/lib/create/stage-geometry';

interface Props {
  real: Realization | null;
  timeRef: RefObject<number>;
  subscribe: (fn: (t: number) => void) => () => void;
  skeleton: boolean;
  numbers: boolean;
  topView: boolean;
  /** shown in the top-view inset */
  formationLabel: string;
}

const STAGE_BG_TOP = '#0b0c13';
const STAGE_BG_BOTTOM = '#121420';

export function SilhouetteStage({ real, timeRef, subscribe, skeleton, numbers, topView, formationLabel }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef({ real, skeleton, numbers, topView, formationLabel, lastT: NaN, dirty: true });
  state.current.real = real;
  state.current.skeleton = skeleton;
  state.current.numbers = numbers;
  state.current.topView = topView;
  state.current.formationLabel = formationLabel;

  const draw = useCallback((t: number) => {
    const el = canvas.current;
    if (!el) return;
    const s = state.current;
    if (!s.dirty && s.lastT === t) return;
    s.dirty = false;
    s.lastT = t;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const dpr = el.width / el.clientWidth || 1;
    const w = el.clientWidth;
    const h = el.clientHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const frames = s.real ? sampleRealization(s.real, t) : [];
    drawScene(ctx, w, h, frames, s.real, { skeleton: s.skeleton, numbers: s.numbers, topView: s.topView, formationLabel: s.formationLabel }, t);
  }, []);

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    const fit = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(box.clientWidth));
      const h = Math.max(1, Math.round(box.clientHeight));
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      state.current.dirty = true;
      draw(timeRef.current ?? 0);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    const off = subscribe(draw);
    return () => {
      ro.disconnect();
      off();
    };
  }, [draw, subscribe, timeRef]);

  useEffect(() => {
    state.current.dirty = true;
    draw(timeRef.current ?? 0);
  }, [real, skeleton, numbers, topView, formationLabel, draw, timeRef]);

  return (
    <div ref={wrap} className="absolute inset-0">
      <canvas ref={canvas} className="block" role="img" aria-label="무대 위 실루엣 미리보기" />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// drawing
// ------------------------------------------------------------------------------------------------

interface SceneOptions {
  skeleton: boolean;
  numbers: boolean;
  topView: boolean;
  formationLabel: string;
}

function path(ctx: CanvasRenderingContext2D, pts: Pt[], map: (p: Pt) => [number, number]) {
  ctx.beginPath();
  pts.forEach((p, i) => {
    const [x, y] = map(p);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}

function drawFloor(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const view = stageView(w, h);
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, STAGE_BG_TOP);
  bg.addColorStop(1, STAGE_BG_BOTTOM);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // spotlight cone
  const g = ctx.createRadialGradient(view.cx, view.baseY - view.rise * 2, 10, view.cx, view.baseY - view.rise * 2, h * 0.95);
  g.addColorStop(0, 'rgba(124,131,255,0.16)');
  g.addColorStop(1, 'rgba(124,131,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // floor
  const fl = projectFloor(view, -STAGE_W_M / 2, 0);
  const fr = projectFloor(view, STAGE_W_M / 2, 0);
  const bl = projectFloor(view, -STAGE_W_M / 2, STAGE_D_M);
  const br = projectFloor(view, STAGE_W_M / 2, STAGE_D_M);
  const floor = ctx.createLinearGradient(0, bl.sy, 0, fl.sy);
  floor.addColorStop(0, '#171a27');
  floor.addColorStop(1, '#232738');
  ctx.fillStyle = floor;
  ctx.beginPath();
  ctx.moveTo(fl.sx, fl.sy);
  ctx.lineTo(fr.sx, fr.sy);
  ctx.lineTo(br.sx, br.sy);
  ctx.lineTo(bl.sx, bl.sy);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // depth and centre lines
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  for (let d = 1; d < STAGE_D_M; d++) {
    const a = projectFloor(view, -STAGE_W_M / 2, d);
    const b = projectFloor(view, STAGE_W_M / 2, d);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }
  for (let x = -3; x <= 3; x += 1) {
    const a = projectFloor(view, x, 0);
    const b = projectFloor(view, x, STAGE_D_M);
    ctx.strokeStyle = x === 0 ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.035)';
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.32)';
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('관객석', view.cx, Math.min(h - 10, fl.sy + 26));
}

function drawMember(ctx: CanvasRenderingContext2D, view: ReturnType<typeof stageView>, frame: RealizedFrame, unit: number, color: string, opts: SceneOptions, t: number) {
  const { sx, sy, k } = projectFloor(view, frame.x, frame.depth);
  const px = unit * k; // px per torso unit
  const map = (p: Pt): [number, number] => [sx + p.x * px, sy - p.y * px];
  const pal = paletteFor(color);

  // floor shadow + a faint ring in the member colour so people stay identifiable
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.beginPath();
  ctx.ellipse(sx, sy + 1, 0.42 * k, 0.1 * k, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `${color}99`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(sx, sy + 1, 0.3 * k, 0.07 * k, 0, 0, Math.PI * 2);
  ctx.stroke();

  const joints = frame.joints.map(([x, y]) => [x / unit, y / unit, 1] as [number, number, number]);
  const outline = Math.max(0.8, px * 0.022);
  for (const shape of silhouetteShapes(joints, {
    pomRadius: 0.14,
    skirtSway: Math.max(-0.2, Math.min(0.2, -frame.vx * 0.09)),
    skirtFlare: Math.max(-0.12, Math.min(0.3, -frame.vy * 0.2)),
    time: t,
  })) {
    path(ctx, shape.pts, map);
    const isPom = shape.role === 'pom' || shape.role === 'pomCore';
    ctx.globalAlpha = isPom ? 0.78 : 1;
    ctx.fillStyle = pal[shape.role];
    ctx.fill();
    if (!isPom && shape.role !== 'skirtHem' && shape.part !== 'face') {
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#06070b';
      ctx.lineWidth = outline;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  if (opts.skeleton) {
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = Math.max(1, px * 0.03);
    for (const [a, b] of SKELETON_EDGES) {
      const [ax, ay] = map({ x: joints[a][0], y: joints[a][1] });
      const [bx, by] = map({ x: joints[b][0], y: joints[b][1] });
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    for (const j of joints) {
      const [x, y] = map({ x: j[0], y: j[1] });
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.5, px * 0.035), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawTopView(ctx: CanvasRenderingContext2D, frames: RealizedFrame[], opts: SceneOptions) {
  const box = { x: 14, y: 14, w: 196, h: 98 };
  ctx.fillStyle = 'rgba(8,9,14,0.78)';
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(box.x - 8, box.y - 8, box.w + 16, box.h + 38, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#171a27';
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w, box.h);
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  for (let i = 1; i < STAGE_D_M; i++) {
    const y = box.y + (i / STAGE_D_M) * box.h;
    ctx.beginPath();
    ctx.moveTo(box.x, y);
    ctx.lineTo(box.x + box.w, y);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.font = '600 9.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('관객석', box.x + box.w / 2, box.y + box.h + 12);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fillText(`대형 · ${opts.formationLabel}`, box.x, box.y + box.h + 25);
  frames.forEach((f, i) => {
    const { px, py } = topViewPoint(box, f.x, f.depth);
    ctx.fillStyle = memberColor(i);
    ctx.beginPath();
    ctx.arc(px, py, 6.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.stroke();
    ctx.fillStyle = '#0a0b0f';
    ctx.font = '800 8.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), px, py + 3);
  });
  ctx.textAlign = 'left';
}

function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, frames: RealizedFrame[], real: Realization | null, opts: SceneOptions, t: number) {
  drawFloor(ctx, w, h);
  if (!real) return;
  const view = stageView(w, h);
  const depths = frames.map((f) => f.depth);
  for (const i of drawOrder(depths)) {
    drawMember(ctx, view, frames[i], real.scales[i], memberColor(i), opts, t);
  }
  if (opts.numbers) {
    ctx.font = '800 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const i of drawOrder(depths)) {
      const f = frames[i];
      const { sx, sy, k } = projectFloor(view, f.x, f.depth);
      const headTop = f.joints[0][1];
      const y = sy - headTop * k - 0.2 * k - 4;
      ctx.fillStyle = 'rgba(8,9,14,0.7)';
      ctx.beginPath();
      ctx.arc(sx, y - 4, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = memberColor(i);
      ctx.fillText(String(i + 1), sx, y);
    }
    ctx.textAlign = 'left';
  }
  if (opts.topView) drawTopView(ctx, frames, opts);
}
