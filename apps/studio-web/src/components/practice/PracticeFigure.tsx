'use client';

import { memo, useEffect, useRef } from 'react';
import type { LimbKey, MotionFrame } from '@kc/shared-domain';
import { LIMB_JOINTS } from '@/lib/analysis/figure';
import { paletteFor, silhouetteShapes } from '@/lib/create/silhouette';

/** canvas width / height: a standing figure with arms out needs ~3.6 torso units across and ~4.6 up */
export const FIGURE_ASPECT = 0.85;
const ASPECT = FIGURE_ASPECT;

/**
 * One silhouette (from keypoints only, never video pixels) with the limbs under discussion marked.
 * Torso units, hip-mid at the origin, y up; the canvas is sized so raised arms and both feet fit.
 */
export const PracticeFigure = memo(function PracticeFigure({
  frame,
  color,
  highlight = [],
  mark = '#E04F4F',
  size = 200,
  label,
}: {
  frame: MotionFrame;
  color: string;
  highlight?: readonly LimbKey[];
  mark?: string;
  size?: number;
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(size * ASPECT);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, size);
    const px = size / 4.9;
    const ox = W / 2;
    const oy = size * 0.5;
    const X = (x: number) => ox + x * px;
    const Y = (y: number) => oy - y * px;
    const pal = paletteFor(color);
    for (const shape of silhouetteShapes(frame, { pomRadius: 0.14 })) {
      ctx.beginPath();
      shape.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(X(p.x), Y(p.y)) : ctx.lineTo(X(p.x), Y(p.y))));
      ctx.closePath();
      const isPom = shape.role === 'pom' || shape.role === 'pomCore';
      ctx.globalAlpha = isPom ? 0.78 : 1;
      ctx.fillStyle = pal[shape.role];
      ctx.fill();
      if (!isPom && shape.role !== 'skirtHem' && shape.part !== 'face') {
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = '#06070b';
        ctx.lineWidth = Math.max(0.8, px * 0.022);
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // the limbs in question: a bright line along shoulder/hip - elbow/knee - wrist/ankle
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const limb of highlight) {
      const [a, b, c] = LIMB_JOINTS[limb];
      for (const [w, col] of [[px * 0.2, 'rgba(255,255,255,0.9)'], [px * 0.1, mark]] as const) {
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(X(frame[a][0]), Y(frame[a][1]));
        ctx.lineTo(X(frame[b][0]), Y(frame[b][1]));
        ctx.lineTo(X(frame[c][0]), Y(frame[c][1]));
        ctx.stroke();
      }
    }
  }, [frame, color, highlight, mark, size]);
  return <canvas ref={ref} width={Math.round(size * ASPECT)} height={size} style={{ width: '100%', maxWidth: size * ASPECT, aspectRatio: `${ASPECT}` }} role="img" aria-label={label} />;
});
