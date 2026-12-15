'use client';

import { memo, useEffect, useRef } from 'react';
import type { MotionFrame, MotionSnippet } from '@kc/shared-domain';
import { TONE_ON_DARK, TONE_ON_LIGHT, drawMannequin } from '@/lib/create/mannequin-draw';

/** One frame of a library snippet as the same silhouette the stage draws (torso units, hip-mid at the origin, y up). */
export const SnippetFigure = memo(function SnippetFigure({ snippet, frame, size = 176 }: { snippet: MotionSnippet; frame: number; size?: number }) {
  return <FrameFigure frame={snippet.kp[Math.min(snippet.kp.length - 1, Math.max(0, Math.round(frame)))]} size={size} />;
});

/** The silhouette of one COCO-17 frame given directly (torso units, hip-mid at the origin, y up). */
export const FrameFigure = memo(function FrameFigure({ frame: f, size = 176, color = null, dark = false }: { frame: MotionFrame; size?: number; color?: string | null; dark?: boolean }) {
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
    drawMannequin(ctx, f, (p) => [ox + p.x * px, oy - p.y * px], px, dark ? { ...TONE_ON_DARK, edge: '#1a1a1e' } : TONE_ON_LIGHT, { ring: color });
  }, [f, size, color, dark]);
  return <canvas ref={ref} width={size} height={size} style={{ width: size, height: size }} aria-label="동작 실루엣" />;
});
