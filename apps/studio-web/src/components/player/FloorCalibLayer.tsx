'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { gridLines, orderCorners, type Pt } from '@/lib/analysis/floor-calib';
import { containRect, toNormalized, toScreen, type Rect } from '@/lib/overlay/geometry';

const HIT_PX = 16;
const LOUPE_PX = 148;
const LOUPE_ZOOM = 5;
const CORNER_NAMES = ['앞 왼쪽', '앞 오른쪽', '뒤 오른쪽', '뒤 왼쪽'];

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** size of the video frame when the video element has not loaded yet */
  sourceSize: { width: number; height: number };
  points: Pt[];
  stageW: number;
  stageD: number;
  onPoints: (points: Pt[]) => void;
  onCancel: () => void;
}

/**
 * Click mode on top of the paused video: 4 floor corners (drag to adjust), a 5x magnifier next to the pointer, and the
 * metre grid projected onto the floor as soon as the four points make a valid rectangle.
 */
export function FloorCalibLayer({ videoRef, sourceSize, points, stageW, stageD, onPoints, onCancel }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [drag, setDrag] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const video = videoRef.current;
  const srcW = video && video.videoWidth ? video.videoWidth : sourceSize.width;
  const srcH = video && video.videoHeight ? video.videoHeight : sourceSize.height;
  const rect: Rect = containRect(size.w, size.h, srcW, srcH);
  const screen = points.map((p) => toScreen(rect, p[0], p[1]));
  const grid = points.length === 4 ? gridLines({ points, stageW, stageD }) : [];
  const ordered = points.length === 4 ? orderCorners(points) : null;

  const local = (e: React.PointerEvent): [number, number] => {
    const r = wrapRef.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };
  const clampNorm = (n: [number, number]): Pt => [Math.min(1, Math.max(0, n[0])), Math.min(1, Math.max(0, n[1]))];

  // magnifier: redraw the zoomed video patch whenever the pointer or a point moves
  useEffect(() => {
    const canvas = loupeRef.current;
    const v = videoRef.current;
    if (!canvas || !hover || !v || !v.videoWidth || rect.w === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const [nx, ny] = toNormalized(rect, hover[0], hover[1]);
    const patch = LOUPE_PX / LOUPE_ZOOM;
    ctx.fillStyle = '#07080b';
    ctx.fillRect(0, 0, LOUPE_PX, LOUPE_PX);
    try {
      ctx.drawImage(v, nx * v.videoWidth - patch / 2, ny * v.videoHeight - patch / 2, patch, patch, 0, 0, LOUPE_PX, LOUPE_PX);
    } catch {
      /* frame not decoded yet */
    }
    ctx.strokeStyle = 'rgba(245,200,75,0.95)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LOUPE_PX / 2, 0);
    ctx.lineTo(LOUPE_PX / 2, LOUPE_PX / 2 - 7);
    ctx.moveTo(LOUPE_PX / 2, LOUPE_PX / 2 + 7);
    ctx.lineTo(LOUPE_PX / 2, LOUPE_PX);
    ctx.moveTo(0, LOUPE_PX / 2);
    ctx.lineTo(LOUPE_PX / 2 - 7, LOUPE_PX / 2);
    ctx.moveTo(LOUPE_PX / 2 + 7, LOUPE_PX / 2);
    ctx.lineTo(LOUPE_PX, LOUPE_PX / 2);
    ctx.stroke();
  }, [hover, rect.w, rect.x, rect.y, rect.h, videoRef, points]);

  const onDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      const at = local(e);
      const near = screen.findIndex((s) => Math.hypot(s[0] - at[0], s[1] - at[1]) <= HIT_PX);
      if (near >= 0) {
        setDrag(near);
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }
      if (points.length >= 4) return;
      const n = toNormalized(rect, at[0], at[1]);
      if (n[0] < 0 || n[0] > 1 || n[1] < 0 || n[1] > 1) return; // on the letterbox bars
      onPoints([...points, clampNorm(n)]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, rect.x, rect.y, rect.w, rect.h, onPoints],
  );
  const onMove = (e: React.PointerEvent) => {
    const at = local(e);
    setHover(at);
    if (drag !== null) {
      const n = clampNorm(toNormalized(rect, at[0], at[1]));
      onPoints(points.map((p, i) => (i === drag ? n : p)));
    }
  };
  const onUp = (e: React.PointerEvent) => {
    if (drag !== null) {
      setDrag(null);
      (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    }
  };

  const loupeStyle = (() => {
    if (!hover) return undefined;
    const left = hover[0] + 28 + LOUPE_PX > size.w ? hover[0] - 28 - LOUPE_PX : hover[0] + 28;
    const top = hover[1] - 28 - LOUPE_PX < 0 ? hover[1] + 28 : hover[1] - 28 - LOUPE_PX;
    return { left, top, width: LOUPE_PX, height: LOUPE_PX };
  })();

  const label = (p: Pt, i: number): string => {
    if (!ordered) return String(i + 1);
    const k = ordered.findIndex((o) => o[0] === p[0] && o[1] === p[1]);
    return k >= 0 ? CORNER_NAMES[k] : String(i + 1);
  };

  return (
    <div
      ref={wrapRef}
      data-stage-ui
      data-testid="floor-layer"
      className="absolute inset-0 z-20 touch-none select-none"
      style={{ cursor: drag !== null ? 'grabbing' : 'crosshair' }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={() => drag === null && setHover(null)}
    >
      <svg className="pointer-events-none absolute inset-0 size-full" width={size.w} height={size.h}>
        {grid.map((l, i) => {
          const a = toScreen(rect, l.a[0], l.a[1]);
          const b = toScreen(rect, l.b[0], l.b[1]);
          return (
            <line
              key={i}
              x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]}
              stroke={l.kind === 'edge' ? '#F5C84B' : l.kind === 'centre' ? '#7C83FF' : 'rgba(255,255,255,0.5)'}
              strokeWidth={l.kind === 'edge' ? 2 : 1.2}
              strokeDasharray={l.kind === 'metre' ? '4 4' : undefined}
            />
          );
        })}
        {points.length > 1 && grid.length === 0 && (
          <polyline points={screen.map((s) => s.join(',')).join(' ')} fill="none" stroke="#F5C84B" strokeWidth={1.6} strokeDasharray="5 4" />
        )}
        {screen.map((s, i) => (
          <g key={i}>
            <circle cx={s[0]} cy={s[1]} r={9} fill="rgba(7,8,11,0.5)" stroke="#F5C84B" strokeWidth={2} />
            <circle cx={s[0]} cy={s[1]} r={1.8} fill="#F5C84B" />
            <text x={s[0] + 13} y={s[1] - 11} fontSize={12} fontWeight={700} fill="#F5C84B" stroke="rgba(7,8,11,0.85)" strokeWidth={3} paintOrder="stroke">
              {label(points[i], i)}
            </text>
          </g>
        ))}
      </svg>
      {points.length < 4 && (
        <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-xl border border-accent/40 bg-bg/85 px-3 py-2 text-[12.5px] font-semibold text-[#d6d9ff] backdrop-blur" data-testid="floor-hint">
          무대 바닥의 모서리를 눌러 주세요 · {points.length + 1}/4 (순서는 상관없어요)
        </div>
      )}
      {hover && size.w > 0 && (
        <canvas
          ref={loupeRef}
          width={LOUPE_PX}
          height={LOUPE_PX}
          className="pointer-events-none absolute rounded-full border-2 border-[#F5C84B] shadow-[0_6px_24px_rgba(0,0,0,0.6)]"
          style={loupeStyle}
          data-testid="floor-loupe"
        />
      )}
    </div>
  );
}
