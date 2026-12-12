/**
 * Pure geometry of a 2D cheerleader silhouette built around COCO-17 keypoints (no DOM, no canvas).
 *
 * Input: 17 joints in torso units (hip-mid origin, y UP, viewer's right = +x) -> an ordered list of closed
 * polygons (back to front) tagged with a fill role. The canvas renderer and the node contact-sheet script
 * both draw these same polygons.
 */

export interface Pt {
  x: number;
  y: number;
}

export type FillRole = 'skin' | 'shoe' | 'hair' | 'top' | 'skirt' | 'skirtHem' | 'pom' | 'pomCore';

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

/** Spiky burst for a pom-pom. */
export function burst(c: Pt, r: number, spikes = 13, seed = 0): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * Math.PI * 2 + seed * 0.37;
    const rad = i % 2 === 0 ? r * (0.9 + 0.18 * Math.sin(i * 2.3 + seed)) : r * 0.55;
    pts.push({ x: c.x + Math.cos(a) * rad, y: c.y + Math.sin(a) * rad });
  }
  return pts;
}

export interface SilhouetteOptions {
  /** show pom-poms at the wrists */
  pompoms?: boolean;
  /** pom-pom radius in torso units */
  pomRadius?: number;
  /** horizontal swing of the skirt hem in torso units (lags behind the body: + = towards viewer-right) */
  skirtSway?: number;
  /** widening of the skirt hem (-0.2 .. 0.4), e.g. when the pelvis drops fast */
  skirtFlare?: number;
  /** seconds, for a slight ripple of the hem */
  time?: number;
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

/** Closed polygons, back to front. Torso units, y up. */
export function silhouetteShapes(j: Joints, options: SilhouetteOptions = {}): Shape[] {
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
  const hipSpan = Math.max(0.3, len(sub(rH, lH)));

  // legs
  for (const [h, k, a, part] of [
    [11, 13, 15, 'leg-l'],
    [12, 14, 16, 'leg-r'],
  ] as const) {
    const H = pt(j, h);
    const K = pt(j, k);
    const A = pt(j, a);
    push('skin', capsule(H, K, 0.155, 0.112), `${part}-thigh`);
    push('skin', capsule(K, A, 0.112, 0.072), `${part}-shin`);
    const dir = norm(sub(A, K));
    // shoe: a short wedge pointing slightly outward and down
    const outward = h === 11 ? -1 : 1;
    const shoeC = add(A, add(mul(dir, 0.03), { x: outward * 0.02, y: 0 }));
    push('shoe', ellipse(shoeC, 0.12, 0.068, 0), `${part}-shoe`);
  }

  // skirt: hangs from the hips mostly under gravity (a bit with the spine), so a leaning or twisting torso does not shear it;
  // the hem swings against the body's motion and ripples a little
  const skirtDrop = 0.6;
  const flare = (0.5 + hipSpan * 0.7) * (1 + (options.skirtFlare ?? 0));
  const hang = norm(add(mul(up, -0.35), { x: 0, y: -0.65 }));
  const wside = norm(add(side, { x: -1, y: 0 })); // shoulder axis points to viewer-left in this skeleton; the skirt keeps near level
  const skirtTopL = add(lH, mul(wside, -0.08));
  const skirtTopR = add(rH, mul(wside, 0.08));
  const sway = options.skirtSway ?? 0;
  const bottomMid = add(add(hipMid, mul(hang, skirtDrop)), { x: sway, y: Math.abs(sway) * 0.25 });
  const ripple = (i: number) => 0.018 * Math.sin((options.time ?? 0) * 11 + i * 1.7);
  const hem: Pt[] = Array.from({ length: 7 }, (_, i) => {
    const u = i / 6; // 0 = viewer-left end (skirtBL side) .. 1 = right end
    const x = (u * 2 - 1) * flare;
    const dip = 0.05 * Math.sin(u * Math.PI * 3) + ripple(i); // scalloped hem
    return add(add(bottomMid, mul(wside, x)), { x: 0, y: -dip + 0.045 * (1 - Math.sin(u * Math.PI)) });
  });
  push('skirt', [skirtTopL, skirtTopR, ...hem.slice().reverse()], 'skirt');
  push('skirtHem', [...hem.map((p) => add(p, { x: 0, y: 0.075 })), ...hem.slice().reverse()], 'skirt-hem');

  // torso: shoulders -> waist -> hips
  const waistL = lerp(lS, lH, 0.62);
  const waistR = lerp(rS, rH, 0.62);
  const squeeze = (p: Pt, towards: Pt) => lerp(p, towards, 0.16);
  push(
    'top',
    [
      add(lS, add(mul(side, -0.12), mul(up, 0.05))),
      add(rS, add(mul(side, 0.12), mul(up, 0.05))),
      add(rS, mul(side, 0.075)),
      squeeze(waistR, waistL),
      add(rH, mul(side, 0.1)),
      add(lH, mul(side, -0.1)),
      squeeze(waistL, waistR),
      add(lS, mul(side, -0.075)),
    ],
    'torso',
  );

  // arms
  const arms = [
    [5, 7, 9, 'arm-l'],
    [6, 8, 10, 'arm-r'],
  ] as const;
  for (const [s, e, w, part] of arms) {
    const S = pt(j, s);
    const E = pt(j, e);
    const W = pt(j, w);
    push('top', capsule(S, E, 0.105, 0.08), `${part}-upper`);
    push('skin', capsule(E, W, 0.078, 0.058), `${part}-fore`);
    push('skin', ellipse(W, 0.068, 0.068), `${part}-hand`);
  }

  // neck + head + hair
  const head = headOf(j);
  push('skin', capsule(shMid, add(shMid, mul(head.up, 0.2)), 0.07, 0.06), 'neck');
  const rot = Math.atan2(head.up.y, head.up.x) - Math.PI / 2;
  push('skin', ellipse(head.c, 0.165, 0.215, rot), 'head');
  // hair: cap over the top and back of the head + a short ponytail beside it
  const hairC = add(head.c, mul(head.up, 0.045));
  push('hair', ellipse(hairC, 0.18, 0.205, rot, 22), 'hair');
  const face = add(head.c, mul(head.up, -0.06));
  push('skin', ellipse(face, 0.135, 0.15, rot), 'face');
  push('hair', capsule(add(head.c, mul(head.up, 0.1)), add(head.c, add(mul(side, 0.24), mul(head.up, -0.12))), 0.05, 0.035), 'ponytail');

  if (options.pompoms !== false) {
    const r = options.pomRadius ?? 0.15;
    for (const [e, w, part] of [
      [7, 9, 'pom-l'],
      [8, 10, 'pom-r'],
    ] as const) {
      const E = pt(j, e);
      const W = pt(j, w);
      const c = add(W, mul(norm(sub(W, E)), r * 0.55));
      push('pom', burst(c, r, 13, e), part);
      push('pomCore', ellipse(c, r * 0.4, r * 0.4), `${part}-core`);
    }
  }
  return out;
}

/** COCO-17 skeleton edges (for the optional skeleton overlay). */
export const SKELETON_EDGES: readonly [number, number][] = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [0, 1], [0, 2], [1, 3], [2, 4],
];

export interface Palette {
  top: string;
  skirt: string;
  skirtHem: string;
  skin: string;
  shoe: string;
  hair: string;
  pom: string;
  pomCore: string;
}

function mix(hex: string, other: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex);
  const b = p(other);
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Uniform in the member colour; legs, hands and face in a neutral skin tone so limbs read against the dark floor. */
export function paletteFor(color: string): Palette {
  return {
    top: color,
    skirt: mix(color, '#0b0c12', 0.28),
    skirtHem: '#f4f5fa',
    skin: '#e8d2c2',
    shoe: '#f1f2f8',
    hair: '#2b2430',
    pom: mix(color, '#ffffff', 0.5),
    pomCore: mix(color, '#ffffff', 0.78),
  };
}
