import { feetOf, type Joints, type Pt } from './silhouette.ts';

export interface PictogramOptions {
  label?: string | null;
  alpha?: number;
  ink?: string;
  quiet?: boolean;
}

const DEFAULT_INK = '#1a2130';
const FLOOR_SHADOW = 'rgba(26, 33, 48, 0.10)';
const FONT_NUM = "'Barlow Condensed', 'Wanted Sans Variable', sans-serif";

const pt = (j: Joints, i: number): Pt => ({ x: j[i][0], y: j[i][1] });
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function unitUp(shMid: Pt, hipMid: Pt): Pt {
  const dx = shMid.x - hipMid.x;
  const dy = shMid.y - hipMid.y;
  const l = Math.hypot(dx, dy);
  return l < 1e-9 ? { x: 0, y: 1 } : { x: dx / l, y: dy / l };
}

/** Optional 4th coordinate on each joint carries depth (larger = farther from viewer). */
function limbDepth(j: Joints, ids: readonly [number, number, number]): number | null {
  let sum = 0;
  for (const i of ids) {
    const v = j[i]?.[3];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    sum += v;
  }
  return sum / ids.length;
}

function limbOrder(
  j: Joints,
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): { ids: readonly [number, number, number]; alphaScale: number }[] {
  const zL = limbDepth(j, left);
  const zR = limbDepth(j, right);
  if (zL !== null && zR !== null && Math.abs(zL - zR) > 1e-6) {
    return zL > zR
      ? [
          { ids: left, alphaScale: 0.55 },
          { ids: right, alphaScale: 1 },
        ]
      : [
          { ids: right, alphaScale: 0.55 },
          { ids: left, alphaScale: 1 },
        ];
  }
  return [
    { ids: left, alphaScale: 1 },
    { ids: right, alphaScale: 1 },
  ];
}

/** Fill a 4-point quad with rounded corners (no stroke, so semi-transparent ink never doubles along edges). */
function fillRoundedQuad(ctx: CanvasRenderingContext2D, pts: readonly [number, number][], radius: number) {
  let minEdge = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < minEdge) minEdge = d;
  }
  const r = Math.max(0, Math.min(radius, minEdge * 0.42));
  const last = pts[pts.length - 1];
  const first = pts[0];
  ctx.beginPath();
  ctx.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);
  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i];
    const nxt = pts[(i + 1) % pts.length];
    if (r > 0.25) ctx.arcTo(cur[0], cur[1], nxt[0], nxt[1], r);
    else ctx.lineTo(cur[0], cur[1]);
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Draw one dancer as a sports pictogram (matching ArmFigure): pale body (head, tapered torso, legs) and full-ink
 * arms with hand dots. `map` turns torso units (y up) into canvas pixels and `px` is pixels per torso unit.
 */
export function drawPictogram(
  ctx: CanvasRenderingContext2D,
  joints: Joints,
  map: (p: Pt) => [number, number],
  px: number,
  opts: PictogramOptions = {},
) {
  const ink = opts.ink ?? DEFAULT_INK;
  const baseAlpha = opts.alpha ?? 1;
  const quiet = opts.quiet ?? false;
  const bodyAlpha = baseAlpha * (quiet ? 0.18 : 0.26);
  const armAlpha = baseAlpha * (quiet ? 0.38 : 1);

  const lS = pt(joints, 5);
  const rS = pt(joints, 6);
  const lH = pt(joints, 11);
  const rH = pt(joints, 12);
  const shMid = mid(lS, rS);
  const hipMid = mid(lH, rH);
  const up = unitUp(shMid, hipMid);

  const rawSw = Math.hypot(rS.x - lS.x, rS.y - lS.y);
  const sw = Math.max(0.5, Math.min(1.1, rawSw > 1e-4 ? rawSw : 0.78));
  const swPx = sw * px;

  ctx.save();

  // 1. Floor shadow ellipse under the feet (no coloured ring)
  const [fx, fy] = map(feetOf(joints));
  ctx.globalAlpha = baseAlpha;
  ctx.fillStyle = FLOOR_SHADOW;
  ctx.beginPath();
  ctx.ellipse(fx, fy, swPx * 0.56, swPx * 0.13, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. Body: legs (hip-knee-ankle)
  const legW = Math.max(1.5, 0.30 * swPx);
  ctx.strokeStyle = ink;
  ctx.lineWidth = legW;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { ids, alphaScale } of limbOrder(joints, [11, 13, 15], [12, 14, 16])) {
    const [hx, hy] = map(pt(joints, ids[0]));
    const [kx, ky] = map(pt(joints, ids[1]));
    const [ax, ay] = map(pt(joints, ids[2]));
    ctx.globalAlpha = bodyAlpha * alphaScale;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(kx, ky);
    ctx.lineTo(ax, ay);
    ctx.stroke();
  }

  // 3. Body: torso (shoulders pushed outward 8%, hips pulled inward 15%, rounded joins)
  const sL = lerp(shMid, lS, 1.08);
  const sR = lerp(shMid, rS, 1.08);
  const hL = lerp(hipMid, lH, 0.85);
  const hR = lerp(hipMid, rH, 0.85);
  ctx.globalAlpha = bodyAlpha;
  ctx.fillStyle = ink;
  fillRoundedQuad(ctx, [map(sL), map(sR), map(hR), map(hL)], swPx * 0.10);

  // 4. Body: head (filled circle, radius 0.30 * shoulder width, centred above neck with a visible gap)
  const headR = 0.30 * sw;
  const headGap = 0.18 * sw;
  const headC: Pt = {
    x: shMid.x + up.x * (headR + headGap),
    y: shMid.y + up.y * (headR + headGap),
  };
  const [hx, hy] = map(headC);
  const headRPx = headR * px;
  ctx.globalAlpha = bodyAlpha;
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(hx, hy, headRPx, 0, Math.PI * 2);
  ctx.fill();

  // 5. Arms (drawn after the body): shoulder-elbow-wrist polyline + filled hand dot at wrist
  const armW = Math.max(1.2, 0.26 * swPx);
  const handR = 0.55 * armW;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = armW;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { ids, alphaScale } of limbOrder(joints, [5, 7, 9], [6, 8, 10])) {
    const [sx, sy] = map(pt(joints, ids[0]));
    const [ex, ey] = map(pt(joints, ids[1]));
    const [wx, wy] = map(pt(joints, ids[2]));
    ctx.globalAlpha = armAlpha * alphaScale;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.lineTo(wx, wy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(wx, wy, handR, 0, Math.PI * 2);
    ctx.fill();
  }

  // 6. Optional number disc centred above the head with a small gap
  if (opts.label) {
    const discR = Math.max(9, 0.31 * swPx); // diameter 0.62 * shoulder width
    const labelGap = Math.max(4, 0.14 * swPx);
    const lx = hx;
    const ly = hy - headRPx - labelGap - discR;
    ctx.globalAlpha = baseAlpha;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(lx, ly, discR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.font = `700 ${Math.round(discR * 1.25)}px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.label, lx, ly + 0.5);
  }

  ctx.restore();
}
