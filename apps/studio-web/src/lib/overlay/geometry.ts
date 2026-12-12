/** Screen-space rectangle in CSS pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where an `object-fit: contain` source of size (srcW x srcH) lands inside a container. */
export function containRect(containerW: number, containerH: number, srcW: number, srcH: number): Rect {
  if (containerW <= 0 || containerH <= 0 || srcW <= 0 || srcH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const scale = Math.min(containerW / srcW, containerH / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: (containerW - w) / 2, y: (containerH - h) / 2, w, h };
}

/** Normalized (0..1) video coords -> container CSS pixels. */
export function toScreen(rect: Rect, nx: number, ny: number): [number, number] {
  return [rect.x + nx * rect.w, rect.y + ny * rect.h];
}

/** Container CSS pixels -> normalized video coords (may fall outside 0..1 on letterbox bars). */
export function toNormalized(rect: Rect, px: number, py: number): [number, number] {
  if (rect.w === 0 || rect.h === 0) return [0, 0];
  return [(px - rect.x) / rect.w, (py - rect.y) / rect.h];
}

/** Canvas backing-store size for a CSS size at a device pixel ratio (never zero). */
export function backingSize(cssW: number, cssH: number, dpr: number): [number, number] {
  const r = Math.max(1, dpr || 1);
  return [Math.max(1, Math.round(cssW * r)), Math.max(1, Math.round(cssH * r))];
}

export type Box = readonly [number, number, number, number];

export function pointInBox(box: Box, x: number, y: number, pad = 0): boolean {
  return x >= box[0] - pad && x <= box[2] + pad && y >= box[1] - pad && y <= box[3] + pad;
}

export function boxArea(box: Box): number {
  return Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
}

/** Picks the smallest box containing the point (so a person in front wins over a big background box). */
export function hitTestBoxes<T extends { box: Box }>(items: readonly T[], x: number, y: number, pad = 0.01): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (!pointInBox(item.box, x, y, pad)) continue;
    if (!best || boxArea(item.box) < boxArea(best.box)) best = item;
  }
  return best;
}
