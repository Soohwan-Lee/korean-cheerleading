/**
 * Pure geometry of a neutral 2D mannequin built around COCO-17 keypoints (no DOM, no canvas).
 *
 * Input: 17 joints in torso units (hip-mid origin, y UP, viewer's right = +x) -> an ordered list of closed
 * polygons (back to front) tagged with a shading role. Every figure in the app (create stage, practice card,
 * motion review) is drawn from these same polygons by `drawMannequin` (mannequin-draw.ts).
 */

export interface Pt {
  x: number;
  y: number;
}

/** far / near = the viewer-left / viewer-right limbs, shaded apart so crossing limbs stay readable */
export type FillRole = 'far' | 'near' | 'torso' | 'head';

export interface Shape {
  role: FillRole;
  pts: Pt[];
  /** which arm/leg the shape belongs to, for tests and debugging */
  part: string;
}

export type Joints = ArrayLike<ArrayLike<number>>;

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Pt, s: number): Pt => ({ x: a.x * s, y: a.y * s });
const len = (a: Pt) => Math.hypot(a.x, a.y);
const norm = (a: Pt): Pt => {
  const l = len(a);
  return l < 1e-9 ? { x: 0, y: 1 } : { x: a.x / l, y: a.y / l };
};
const perp = (a: Pt): Pt => ({ x: -a.y, y: a.x });
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

const pt = (j: Joints, i: number): Pt => ({ x: j[i][0], y: j[i][1] });
const conf = (j: Joints, i: number): number => (j[i].length > 2 ? j[i][2] : 1);

/** Tapered capsule (two round caps of different radius) as a polygon. */
export function capsule(a: Pt, b: Pt, ra: number, rb: number, seg = 8): Pt[] {
  const d = sub(b, a);
  const l = len(d);
  if (l < 1e-6) return ellipse(a, ra, ra, 0, seg * 2);
  const u = { x: d.x / l, y: d.y / l };
  // angle between the outer tangent and the axis for circles of unequal radius
  const alpha = Math.asin(Math.max(-1, Math.min(1, (ra - rb) / l)));
  const base = Math.atan2(u.y, u.x);
  const pts: Pt[] = [];
  // cap around b: from (base - 90deg - alpha) to (base + 90deg + alpha)
  for (let i = 0; i <= seg; i++) {
    const ang = base - Math.PI / 2 - alpha + ((Math.PI + 2 * alpha) * i) / seg;
    pts.push({ x: b.x + Math.cos(ang) * rb, y: b.y + Math.sin(ang) * rb });
  }
  for (let i = 0; i <= seg; i++) {
    const ang = base + Math.PI / 2 + alpha + ((Math.PI - 2 * alpha) * i) / seg;
    pts.push({ x: a.x + Math.cos(ang) * ra, y: a.y + Math.sin(ang) * ra });
  }
  return pts;
}

export function ellipse(c: Pt, rx: number, ry: number, rot = 0, seg = 20): Pt[] {
  const cs = Math.cos(rot);
  const sn = Math.sin(rot);
  return Array.from({ length: seg }, (_, i) => {
    const a = (i / seg) * Math.PI * 2;
    const x = Math.cos(a) * rx;
    const y = Math.sin(a) * ry;
    return { x: c.x + x * cs - y * sn, y: c.y + x * sn + y * cs };
  });
}

/** Head centre and radius-ish size, stabilised against noisy face keypoints. */
export function headOf(j: Joints): { c: Pt; up: Pt } {
  const shMid = mul(add(pt(j, 5), pt(j, 6)), 0.5);
  const hipMid = mul(add(pt(j, 11), pt(j, 12)), 0.5);
  const up = norm(sub(shMid, hipMid));
  const fromSpine = add(shMid, mul(up, 0.5));
  const ids = [0, 1, 2, 3, 4].filter((i) => conf(j, i) > 0.3);
  if (ids.length < 3) return { c: fromSpine, up };
  const seen = ids.reduce((s, i) => add(s, pt(j, i)), { x: 0, y: 0 });
  const centroid = mul(seen, 1 / ids.length);
  // the face keypoints sit a little low on the head; lift them and blend with the spine estimate
  const c = lerp(fromSpine, add(centroid, mul(up, 0.05)), 0.55);
  // keep it within a plausible distance of the neck
  const off = sub(c, shMid);
  const l = len(off);
  const clamped = l > 0.75 ? add(shMid, mul(off, 0.75 / l)) : l < 0.3 ? add(shMid, mul(norm(off), 0.3)) : c;
  return { c: clamped, up };
}

/**
 * A neutral artist's mannequin, back to front, in torso units (y up): legs, pelvis, chest, neck, head, arms.
 * No clothing, hair or face; the figure is the same for everybody, and who it is comes from a ring at the feet.
 * The viewer-left limbs get the `far` role so the two sides read apart when they cross.
 */
export function mannequinShapes(j: Joints): Shape[] {
  const out: Shape[] = [];
  const push = (role: FillRole, pts: Pt[], part: string) => out.push({ role, pts, part });
  const lS = pt(j, 5);
  const rS = pt(j, 6);
  const lH = pt(j, 11);
  const rH = pt(j, 12);
  const shMid = mul(add(lS, rS), 0.5);
  const hipMid = mul(add(lH, rH), 0.5);
  const up = norm(sub(shMid, hipMid));
  const side = norm(sub(rS, lS));

  // legs (behind the pelvis); a short foot capsule points outward from the ankle
  for (const [h, k, a, part, role] of [
    [11, 13, 15, 'leg-l', 'far'],
    [12, 14, 16, 'leg-r', 'near'],
  ] as const) {
    const H = pt(j, h);
    const K = pt(j, k);
    const A = pt(j, a);
    push(role, capsule(H, K, 0.15, 0.11), `${part}-thigh`);
    push(role, capsule(K, A, 0.105, 0.07), `${part}-shin`);
    const outward = h === 11 ? -1 : 1;
    push(role, capsule(add(A, { x: 0, y: -0.03 }), add(A, { x: outward * 0.13, y: -0.07 }), 0.065, 0.05), `${part}-foot`);
  }

  // pelvis: a rounded block around the hips, slightly above them
  const hipSpan = len(sub(rH, lH));
  const pelvisRot = Math.atan2(side.y, side.x);
  push('torso', ellipse(add(hipMid, mul(up, 0.06)), hipSpan / 2 + 0.16, 0.2, pelvisRot, 24), 'pelvis');
  // abdomen: a short segment between pelvis and chest, so the torso bends like a mannequin's
  push('torso', capsule(add(hipMid, mul(up, 0.2)), lerp(hipMid, shMid, 0.5), 0.15, 0.17), 'abdomen');
  // chest: shoulders down to just below the middle of the spine, tapering towards the bottom
  const waistL = lerp(lerp(lS, lH, 0.52), lerp(rS, rH, 0.52), 0.16);
  const waistR = lerp(lerp(rS, rH, 0.52), lerp(lS, lH, 0.52), 0.16);
  const chest: Pt[] = [];
  const cap = (c: Pt, r: number, from: number, to: number) => {
    for (let i = 0; i <= 6; i++) {
      const ang = from + ((to - from) * i) / 6;
      chest.push({ x: c.x + Math.cos(ang) * r, y: c.y + Math.sin(ang) * r });
    }
  };
  const base = Math.atan2(up.y, up.x);
  cap(add(lS, mul(side, 0.03)), 0.11, base + Math.PI / 2, base + Math.PI); // left shoulder, rounded outward
  cap(waistL, 0.12, base + Math.PI, base + Math.PI * 1.5);
  cap(waistR, 0.12, base - Math.PI / 2, base);
  cap(add(rS, mul(side, -0.03)), 0.11, base, base + Math.PI / 2);
  push('torso', chest, 'chest');

  // neck + head (plain, no face)
  const head = headOf(j);
  push('torso', capsule(shMid, add(shMid, mul(head.up, 0.24)), 0.065, 0.06), 'neck');
  const rot = Math.atan2(head.up.y, head.up.x) - Math.PI / 2;
  push('head', ellipse(head.c, 0.15, 0.19, rot), 'head');

  // arms in front of the body
  for (const [s, e, w, part, role] of [
    [5, 7, 9, 'arm-l', 'far'],
    [6, 8, 10, 'arm-r', 'near'],
  ] as const) {
    const S = pt(j, s);
    const E = pt(j, e);
    const W = pt(j, w);
    push(role, capsule(S, E, 0.095, 0.075), `${part}-upper`);
    push(role, capsule(E, W, 0.072, 0.055), `${part}-fore`);
    push(role, ellipse(add(W, mul(norm(sub(W, E)), 0.05)), 0.068, 0.068), `${part}-hand`);
  }
  return out;
}

/** Lowest point of the feet, for the floor ring. */
export function feetOf(j: Joints): Pt {
  const a = pt(j, 15);
  const b = pt(j, 16);
  return { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - 0.1 };
}

/** COCO-17 skeleton edges (for the optional skeleton overlay). */
export const SKELETON_EDGES: readonly [number, number][] = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [0, 1], [0, 2], [1, 3], [2, 4],
];
