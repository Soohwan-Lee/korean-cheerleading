'use client';

import { memo, useEffect, useRef } from 'react';
import type { MotionFrame, MotionSnippet } from '@kc/shared-domain';
import { paletteFor, silhouetteShapes } from '@/lib/create/silhouette';

/** One frame of a library snippet as the same silhouette the stage draws (torso units, hip-mid at the origin, y up). */
export const SnippetFigure = memo(function SnippetFigure({ snippet, frame, size = 176 }: { snippet: MotionSnippet; frame: number; size?: number }) {
  return <FrameFigure frame={snippet.kp[Math.min(snippet.kp.length - 1, Math.max(0, Math.round(frame)))]} size={size} />;
});

/** The silhouette of one COCO-17 frame given directly (torso units, hip-mid at the origin, y up). */
export const FrameFigure = memo(function FrameFigure({ frame: f, size = 176, color = '#4C7BD9' }: { frame: MotionFrame; size?: number; color?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const px = size / 3.9;
    const ox = size / 2;
    const oy = size * 0.42;
    const pal = paletteFor(color);
    for (const shape of silhouetteShapes(f, { pomRadius: 0.14 })) {
      ctx.beginPath();
      shape.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(ox + p.x * px, oy - p.y * px) : ctx.lineTo(ox + p.x * px, oy - p.y * px)));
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
  }, [f, size, color]);
  return <canvas ref={ref} width={size} height={size} style={{ width: size, height: size }} aria-label="동작 실루엣" />;
});
