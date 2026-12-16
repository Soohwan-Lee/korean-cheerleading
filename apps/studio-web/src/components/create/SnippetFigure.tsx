'use client';

import { memo, useEffect, useRef } from 'react';
import type { MotionFrame, MotionSnippet } from '@kc/shared-domain';
import { drawPictogram } from '@/lib/create/pictogram-draw';

/** One frame of a library snippet as the same sports pictogram the stage draws (torso units, hip-mid at the origin, y up). */
export const SnippetFigure = memo(function SnippetFigure({ snippet, frame, size = 176 }: { snippet: MotionSnippet; frame: number; size?: number }) {
  return <FrameFigure frame={snippet.kp[Math.min(snippet.kp.length - 1, Math.max(0, Math.round(frame)))]} size={size} />;
});

/** One COCO-17 frame drawn as a sports pictogram (torso units, hip-mid at the origin, y up). */
export const FrameFigure = memo(function FrameFigure({
  frame: f,
  size = 176,
  label = null,
  quiet = false,
}: {
  frame: MotionFrame;
  size?: number;
  label?: string | null;
  quiet?: boolean;
}) {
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
    const px = size / 4.3;
    const ox = size / 2;
    const oy = size * 0.48;
    drawPictogram(ctx, f, (p) => [ox + p.x * px, oy - p.y * px], px, { label, quiet });
  }, [f, size, label, quiet]);
  return <canvas ref={ref} width={size} height={size} style={{ width: size, height: size }} aria-label="동작 픽토그램" />;
});
