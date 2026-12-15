import { feetOf, mannequinShapes, type FillRole, type Joints, type Pt } from './silhouette';

/** Fill per shading role, the separating edge (the background colour) and the soft highlight. */
export interface MannequinTone {
  far: string;
  near: string;
  torso: string;
  head: string;
  /** drawn around every part so overlapping parts of one grey stay apart; use the background colour */
  edge: string;
  /** soft light from the upper left */
  light: string;
  /** shade towards the lower right */
  shade: string;
}

/** On the dark stage. */
export const TONE_ON_DARK: MannequinTone = {
  far: '#8c8d96',
  near: '#c3c4cc',
  torso: '#aeafb8',
  head: '#c3c4cc',
  edge: '#141416',
  light: 'rgba(255,255,255,0.22)',
  shade: 'rgba(0,0,0,0.22)',
};

/** On white cards. */
export const TONE_ON_LIGHT: MannequinTone = {
  far: '#9c9da7',
  near: '#5f606b',
  torso: '#767782',
  head: '#5f606b',
  edge: '#ffffff',
  light: 'rgba(255,255,255,0.2)',
  shade: 'rgba(0,0,0,0.16)',
};

export interface MannequinOptions {
  /** member colour: a thin ring on the floor at the feet (the only identity cue) */
  ring?: string | null;
  /** small number next to the ring */
  label?: string | null;
  /** extra alpha for the whole figure */
  alpha?: number;
}

/**
 * Draw one mannequin. `map` turns torso units (y up) into canvas pixels and `px` is pixels per torso unit.
 * Shading is a single upper-left light across the figure plus a thin edge in the background colour between parts.
 */
export function drawMannequin(
  ctx: CanvasRenderingContext2D,
  joints: Joints,
  map: (p: Pt) => [number, number],
  px: number,
  tone: MannequinTone,
  opts: MannequinOptions = {},
) {
  const shapes = mannequinShapes(joints);
  ctx.save();
  ctx.globalAlpha = opts.alpha ?? 1;

  // floor ring first so the feet stand on it
  const feet = feetOf(joints);
  const [fx, fy] = map(feet);
  if (opts.ring) {
    ctx.strokeStyle = opts.ring;
    ctx.lineWidth = Math.max(1.5, px * 0.05);
    ctx.beginPath();
    ctx.ellipse(fx, fy, px * 0.46, px * 0.12, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(fx, fy, px * 0.42, px * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // bounding box for the light gradient
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of shapes)
    for (const p of s.pts) {
      const [x, y] = map(p);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, tone.light);
  grad.addColorStop(0.45, 'rgba(0,0,0,0)');
  grad.addColorStop(1, tone.shade);

  ctx.lineJoin = 'round';
  const edgeW = Math.max(0.9, px * 0.03);
  for (const s of shapes) {
    ctx.beginPath();
    s.pts.forEach((p, i) => {
      const [x, y] = map(p);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.strokeStyle = tone.edge;
    ctx.lineWidth = edgeW;
    ctx.stroke();
    ctx.fillStyle = tone[s.role as FillRole];
    ctx.fill();
    ctx.fillStyle = grad;
    ctx.fill();
  }

  if (opts.ring && opts.label) {
    const r = Math.max(7, px * 0.15);
    const cx = fx + px * 0.46 + r * 0.6;
    ctx.fillStyle = opts.ring;
    ctx.beginPath();
    ctx.arc(cx, fy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${Math.round(r * 1.15)}px 'Pretendard Variable', Pretendard, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.label, cx, fy + 0.5);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
  }
  ctx.restore();
}
