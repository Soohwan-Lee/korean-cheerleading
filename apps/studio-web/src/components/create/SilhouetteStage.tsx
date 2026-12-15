'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { sampleRealization, type RealizedFrame, type Realization } from '@kc/gen';
import { memberColorAt as memberColor } from '@/lib/overlay/grades';
import { SKELETON_EDGES, type Pt } from '@/lib/create/silhouette';
import { TONE_ON_DARK, drawMannequin } from '@/lib/create/mannequin-draw';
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

const STAGE_BG = '#111113';
const STAGE_FLOOR = '#1a1a1d';
const FONT = "'Pretendard Variable', Pretendard, -apple-system, 'Apple SD Gothic Neo', sans-serif";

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
  ctx.fillStyle = STAGE_BG;
  ctx.fillRect(0, 0, w, h);

  // floor
  const fl = projectFloor(view, -STAGE_W_M / 2, 0);
  const fr = projectFloor(view, STAGE_W_M / 2, 0);
  const bl = projectFloor(view, -STAGE_W_M / 2, STAGE_D_M);
  const br = projectFloor(view, STAGE_W_M / 2, STAGE_D_M);
  ctx.fillStyle = STAGE_FLOOR;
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
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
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
    ctx.strokeStyle = x === 0 ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.font = `500 11px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('관객석', view.cx, Math.min(h - 10, fl.sy + 26));
}

function drawMember(ctx: CanvasRenderingContext2D, view: ReturnType<typeof stageView>, frame: RealizedFrame, unit: number, color: string, index: number, opts: SceneOptions) {
  const { sx, sy, k } = projectFloor(view, frame.x, frame.depth);
  const px = unit * k; // px per torso unit
  const map = (p: Pt): [number, number] => [sx + p.x * px, sy - p.y * px];
  const joints = frame.joints.map(([x, y]) => [x / unit, y / unit, 1] as [number, number, number]);
  drawMannequin(ctx, joints, map, px, TONE_ON_DARK, { ring: color, label: opts.numbers ? String(index + 1) : null });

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
  ctx.fillStyle = 'rgba(17,17,19,0.88)';
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(box.x - 8, box.y - 8, box.w + 16, box.h + 38, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = STAGE_FLOOR;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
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
  ctx.font = `500 9.5px ${FONT}`;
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
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 8.5px ${FONT}`;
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
    drawMember(ctx, view, frames[i], real.scales[i], memberColor(i), i, opts);
  }
  if (opts.topView) drawTopView(ctx, frames, opts);
}
