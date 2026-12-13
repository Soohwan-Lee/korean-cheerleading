import type { AnalysisV3 } from '../../../shared-domain/src/index.ts';

/**
 * Per-member time series of an analysed clip (or a generated reference export): segment angles of the four limbs
 * in the image plane, sample weights, joint speeds and "stop points". A TypeScript port of the parts of the
 * analyzer (`geometry.py`, `smooth.py`, `motion.py`) that reference comparison needs, so a generated routine and an
 * analysed rehearsal can be compared in the browser without a Python round trip. Pure; no I/O.
 *
 * Conventions (same as the analyzer): image-plane angle = atan2(dy, dx) with y DOWN, so straight up = -90, right = 0,
 * down = +90; 8 columns = lArm(sho->elb, elb->wri), rArm, lLeg(hip->kne, kne->ank), rLeg. COCO "left" is the person's
 * own left, i.e. the image's right for a dancer facing the camera.
 */

export const CONF = 0.3;
export const LIMB_ORDER = ['lArm', 'rArm', 'lLeg', 'rLeg'] as const;
export type LimbName = (typeof LIMB_ORDER)[number];
export const LIMB_JOINTS: Record<LimbName, readonly [number, number, number]> = {
  lArm: [5, 7, 9],
  rArm: [6, 8, 10],
  lLeg: [11, 13, 15],
  rLeg: [12, 14, 16],
};
/** column permutation that swaps left and right limbs */
export const SWAP = [2, 3, 0, 1, 6, 7, 4, 5] as const;

export interface MemberSeries {
  id: string;
  slot: number;
  /** median shoulder-to-hip distance in pixels, NaN when unknown */
  torso: number;
  /** n x 8 image-plane segment angles (degrees), NaN where a keypoint is missing */
  ang: Float64Array;
  /** n x 8 sample weights in [0.05, 1] (0 where missing) */
  wt: Float64Array;
  /** n x 2 wrist speed (left, right) in torso lengths per second, NaN where unknown */
  wrist: Float64Array;
  /** n x 2 ankle speed (left, right) */
  ankle: Float64Array;
  /** n number of keypoints above CONF */
  good: Uint8Array;
  occluded: Uint8Array;
  idc: Float32Array;
}

export interface Series {
  T: Float64Array;
  dt: number;
  members: Map<string, MemberSeries>;
  /** member ids ordered by slotOrder (left to right at the start of the clip) */
  order: string[];
  stops: Stop[];
}

export interface Stop {
  t: number;
  member: string;
  limb: LimbName;
  peak: number;
}

// ------------------------------------------------------------------------------------------------ angle maths
export const wrap180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
export const adiff = (a: number, b: number) => Math.abs(wrap180(a - b));
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export function flipAngles(ang: ArrayLike<number>, out: Float64Array): Float64Array {
  for (let c = 0; c < 8; c++) out[c] = wrap180(180 - ang[SWAP[c]]);
  return out;
}

/** Up-component angle of a segment direction: +90 pointing up, -90 pointing down. */
export const elevation = (a: number) => Math.asin(Math.min(1, Math.max(-1, -Math.sin(a * RAD)))) * DEG;

export function circMean(values: ArrayLike<number>, weights?: ArrayLike<number>): number {
  let s = 0;
  let c = 0;
  let w = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const wi = weights ? weights[i] : 1;
    if (!(wi > 0)) continue;
    s += wi * Math.sin(v * RAD);
    c += wi * Math.cos(v * RAD);
    w += wi;
  }
  return w > 0 ? Math.atan2(s, c) * DEG : NaN;
}

// ------------------------------------------------------------------------------------------------ smoothing
// Savitzky-Golay, 5 samples, quadratic (the analyzer's setting): interior and edge coefficients of the fit.
const SG_MID = [-3, 12, 17, 12, -3];
const SG_EDGE: number[][] = [
  [31, 9, -3, -5, 3],
  [9, 13, 12, 6, -5],
];

/** SG over each maximal finite run of at least 5 samples; shorter runs stay raw. */
function savgol5(x: Float64Array): Float64Array {
  const n = x.length;
  const out = Float64Array.from(x);
  let i = 0;
  while (i < n) {
    if (!Number.isFinite(x[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && Number.isFinite(x[j])) j++;
    if (j - i >= 5) {
      for (let k = i; k < j; k++) {
        const rel = k - i;
        const len = j - i;
        let coeffs: number[];
        let from: number;
        if (rel < 2) {
          coeffs = SG_EDGE[rel];
          from = i;
        } else if (rel >= len - 2) {
          coeffs = [...SG_EDGE[len - 1 - rel]].reverse();
          from = j - 5;
        } else {
          coeffs = SG_MID;
          from = k - 2;
        }
        let acc = 0;
        for (let q = 0; q < 5; q++) acc += coeffs[q] * x[from + q];
        out[k] = acc / 35;
      }
    }
    i = j;
  }
  return out;
}

function movingAverage7(x: Float64Array): Float64Array {
  const n = x.length;
  const out = Float64Array.from(x);
  let i = 0;
  while (i < n) {
    if (!Number.isFinite(x[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && Number.isFinite(x[j])) j++;
    if (j - i >= 7) {
      for (let k = i; k < j; k++) {
        const a = Math.max(i, k - 3);
        const b = Math.min(j - 1, k + 3);
        let s = 0;
        for (let q = a; q <= b; q++) s += x[q];
        out[k] = s / (b - a + 1);
      }
    }
    i = j;
  }
  return out;
}

function smooth121(x: Float64Array): Float64Array {
  const out = Float64Array.from(x);
  for (let i = 1; i < x.length - 1; i++) {
    if (!Number.isFinite(x[i])) continue;
    let s = 2 * x[i];
    let w = 2;
    if (Number.isFinite(x[i - 1])) {
      s += x[i - 1];
      w += 1;
    }
    if (Number.isFinite(x[i + 1])) {
      s += x[i + 1];
      w += 1;
    }
    out[i] = s / w;
  }
  return out;
}

function percentile(values: number[], p: number): number {
  if (!values.length) return NaN;
  const v = [...values].sort((a, b) => a - b);
  const pos = ((v.length - 1) * p) / 100;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

// ------------------------------------------------------------------------------------------------ build
const cache = new WeakMap<AnalysisV3, Series>();

export function buildSeries(analysis: AnalysisV3): Series {
  const hit = cache.get(analysis);
  if (hit) return hit;
  const frames = analysis.frames;
  const n = frames.length;
  const T = Float64Array.from(frames, (f) => f.t);
  const gaps: number[] = [];
  for (let i = 1; i < n; i++) gaps.push(T[i] - T[i - 1]);
  const dt = gaps.length ? percentile(gaps, 50) : 1 / (analysis.source.analysisFps || 15);
  const W = analysis.source.width;
  const H = analysis.source.height;
  const slots = new Map(analysis.members.map((m) => [m.id, m.slotOrder]));
  const raw = new Map<string, Float64Array>();
  const occ = new Map<string, Uint8Array>();
  const idc = new Map<string, Float32Array>();
  for (const m of analysis.members) {
    raw.set(m.id, new Float64Array(n * 17 * 3).fill(Number.NaN));
    occ.set(m.id, new Uint8Array(n));
    idc.set(m.id, new Float32Array(n).fill(1));
  }
  for (let i = 0; i < n; i++) {
    for (const p of frames[i].people) {
      const kp = raw.get(p.id);
      if (!kp || p.kp.length < 17) continue;
      for (let j = 0; j < 17; j++) {
        kp[(i * 17 + j) * 3] = p.kp[j][0] * W;
        kp[(i * 17 + j) * 3 + 1] = p.kp[j][1] * H;
        kp[(i * 17 + j) * 3 + 2] = p.kp[j][2];
      }
      occ.get(p.id)![i] = p.occluded ? 1 : 0;
      if (p.idConfidence !== undefined) idc.get(p.id)![i] = p.idConfidence;
    }
  }

  const members = new Map<string, MemberSeries>();
  for (const m of analysis.members) {
    const kp = raw.get(m.id)!;
    const conf = (i: number, j: number) => kp[(i * 17 + j) * 3 + 2];
    // torso (raw keypoints)
    const tl: number[] = [];
    for (let i = 0; i < n; i++) {
      if ([5, 6, 11, 12].every((j) => conf(i, j) > CONF)) {
        const sx = (kp[(i * 17 + 5) * 3] + kp[(i * 17 + 6) * 3]) / 2;
        const sy = (kp[(i * 17 + 5) * 3 + 1] + kp[(i * 17 + 6) * 3 + 1]) / 2;
        const hx = (kp[(i * 17 + 11) * 3] + kp[(i * 17 + 12) * 3]) / 2;
        const hy = (kp[(i * 17 + 11) * 3 + 1] + kp[(i * 17 + 12) * 3 + 1]) / 2;
        tl.push(Math.hypot(sx - hx, sy - hy));
      }
    }
    const torso = tl.length ? percentile(tl, 50) : Number.NaN;

    // smoothed x/y per joint (gaps stay raw)
    const sx = new Float64Array(n * 17);
    const sy = new Float64Array(n * 17);
    for (let j = 0; j < 17; j++) {
      const vx = new Float64Array(n).fill(Number.NaN);
      const vy = new Float64Array(n).fill(Number.NaN);
      for (let i = 0; i < n; i++) {
        if (conf(i, j) >= CONF) {
          vx[i] = kp[(i * 17 + j) * 3];
          vy[i] = kp[(i * 17 + j) * 3 + 1];
        }
      }
      const ax = savgol5(vx);
      const ay = savgol5(vy);
      for (let i = 0; i < n; i++) {
        sx[i * 17 + j] = Number.isFinite(ax[i]) ? ax[i] : kp[(i * 17 + j) * 3];
        sy[i * 17 + j] = Number.isFinite(ay[i]) ? ay[i] : kp[(i * 17 + j) * 3 + 1];
      }
    }

    // yaw foreshortening of x: stretch by shoulder width / its own frontal (90th percentile) width
    const xs = new Float64Array(n).fill(1);
    if (Number.isFinite(torso) && torso > 1) {
      const sw = new Float64Array(n).fill(Number.NaN);
      let ok = 0;
      for (let i = 0; i < n; i++) {
        if (conf(i, 5) >= CONF && conf(i, 6) >= CONF) {
          sw[i] = Math.hypot(sx[i * 17 + 5] - sx[i * 17 + 6], sy[i * 17 + 5] - sy[i * 17 + 6]) / torso;
          ok++;
        }
      }
      if (ok >= 8) {
        const smooth = movingAverage7(sw);
        const f = percentile([...smooth].filter(Number.isFinite), 90);
        if (Number.isFinite(f) && f > 0) {
          for (let i = 0; i < n; i++) {
            if (Number.isFinite(smooth[i])) xs[i] = 1 / Math.min(1, Math.max(0.6, smooth[i] / f));
          }
        }
      }
    }

    const ang = new Float64Array(n * 8).fill(Number.NaN);
    const wt = new Float64Array(n * 8);
    for (let li = 0; li < 4; li++) {
      const [a, b, c] = LIMB_JOINTS[LIMB_ORDER[li]];
      for (let si = 0; si < 2; si++) {
        const p = si === 0 ? a : b;
        const q = si === 0 ? b : c;
        for (let i = 0; i < n; i++) {
          const cp = conf(i, p);
          const cq = conf(i, q);
          if (cp >= CONF && cq >= CONF) {
            const dx = (sx[i * 17 + q] - sx[i * 17 + p]) * xs[i];
            const dy = sy[i * 17 + q] - sy[i * 17 + p];
            ang[i * 8 + li * 2 + si] = Math.atan2(dy, dx) * DEG;
          }
          const cmin = Math.min(Number.isFinite(cp) ? cp : 0, Number.isFinite(cq) ? cq : 0);
          wt[i * 8 + li * 2 + si] = Math.min(1, Math.max(0.05, (cmin - CONF) / (1 - CONF)));
        }
      }
    }

    const speedOf = (joint: number): Float64Array => {
      const s = new Float64Array(n).fill(Number.NaN);
      if (!Number.isFinite(torso) || torso <= 1) return s;
      for (let i = 1; i < n - 1; i++) {
        if (conf(i - 1, joint) < CONF || conf(i + 1, joint) < CONF) continue;
        const d = Math.hypot(sx[(i + 1) * 17 + joint] - sx[(i - 1) * 17 + joint], sy[(i + 1) * 17 + joint] - sy[(i - 1) * 17 + joint]);
        s[i] = d / (T[i + 1] - T[i - 1]) / torso;
      }
      return smooth121(s);
    };
    const wl = speedOf(9);
    const wr = speedOf(10);
    const al = speedOf(15);
    const ar = speedOf(16);
    const wrist = new Float64Array(n * 2);
    const ankle = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) {
      wrist[i * 2] = wl[i];
      wrist[i * 2 + 1] = wr[i];
      ankle[i * 2] = al[i];
      ankle[i * 2 + 1] = ar[i];
    }
    const good = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let g = 0;
      for (let j = 0; j < 17; j++) if (conf(i, j) > CONF) g++;
      good[i] = g;
    }
    members.set(m.id, { id: m.id, slot: slots.get(m.id) ?? 0, torso, ang, wt, wrist, ankle, good, occluded: occ.get(m.id)!, idc: idc.get(m.id)! });
  }
  const order = [...members.keys()].sort((a, b) => members.get(a)!.slot - members.get(b)!.slot);
  const series: Series = { T, dt, members, order, stops: [] };
  series.stops = detectStops(series);
  cache.set(analysis, series);
  return series;
}

// ------------------------------------------------------------------------------------------------ stops
/**
 * Stop points: local minima of a wrist / ankle speed right after a fast move (the "snap" landing), refined by a
 * parabola. Same rule as the analyzer (`detect_stops`): a speed peak >= max(1.6, half the member's 95th percentile)
 * followed within 0.6 s by a local minimum below 40 % of the peak and below 1.2 torso lengths per second.
 */
export function detectStops(series: Series, minPeak = 1.6, maxAfter = 0.6): Stop[] {
  const stops: Stop[] = [];
  const { T, dt } = series;
  const kmax = Math.floor(maxAfter / dt);
  for (const m of series.members.values()) {
    for (const [limb, which, arr] of [
      ['lArm', 0, m.wrist],
      ['rArm', 1, m.wrist],
      ['lLeg', 0, m.ankle],
      ['rLeg', 1, m.ankle],
    ] as const) {
      const n = T.length;
      const s = new Float64Array(n);
      for (let i = 0; i < n; i++) s[i] = arr[i * 2 + which];
      const fin = [...s].filter(Number.isFinite);
      if (fin.length < 8) continue;
      const thr = Math.max(minPeak, 0.5 * percentile(fin, 95));
      let i = 2;
      while (i < n - 2) {
        if (Number.isFinite(s[i]) && s[i] >= thr && s[i] >= s[i - 1] && s[i] > s[i + 1]) {
          const pk = s[i];
          let found = -1;
          for (let j = i + 1; j < Math.min(i + kmax, n - 1); j++) {
            if (!(Number.isFinite(s[j]) && Number.isFinite(s[j - 1]) && Number.isFinite(s[j + 1]))) continue;
            if (s[j] <= s[j - 1] && s[j] <= s[j + 1] && s[j] <= 0.4 * pk && s[j] < 1.2) {
              found = j;
              break;
            }
          }
          if (found >= 0) {
            const j = found;
            const den = s[j - 1] - 2 * s[j] + s[j + 1];
            const off = Math.abs(den) > 1e-9 ? Math.min(0.5, Math.max(-0.5, (0.5 * (s[j - 1] - s[j + 1])) / den)) : 0;
            stops.push({ t: T[j] + off * dt, member: m.id, limb, peak: pk });
            i = found + 1;
            continue;
          }
        }
        i++;
      }
    }
  }
  return stops.sort((a, b) => a.t - b.t);
}

// ------------------------------------------------------------------------------------------------ sampling
function frameIndex(T: Float64Array, t: number): number {
  let lo = 0;
  let hi = T.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (T[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Nearest frame index of time t (clamped). */
export function nearestFrame(series: Series, t: number): number {
  const i = frameIndex(series.T, t);
  return i + 1 < series.T.length && series.T[i + 1] - t < t - series.T[i] ? i + 1 : i;
}

/** Circular interpolation of the 8 limb angles at time t into `out`; NaN where a neighbour is missing or t is outside the clip. */
export function angleAt(series: Series, m: MemberSeries, t: number, out: Float64Array): Float64Array {
  const { T } = series;
  const n = T.length;
  if (n < 2 || t < T[0] - 1e-9 || t > T[n - 1] + 1e-9) return out.fill(Number.NaN);
  const i = Math.min(n - 2, frameIndex(T, t));
  const w = Math.min(1, Math.max(0, (t - T[i]) / Math.max(1e-9, T[i + 1] - T[i])));
  for (let c = 0; c < 8; c++) {
    const a0 = m.ang[i * 8 + c];
    const a1 = m.ang[(i + 1) * 8 + c];
    if (!Number.isFinite(a0) || !Number.isFinite(a1)) {
      out[c] = Number.NaN;
      continue;
    }
    const s = Math.sin(a0 * RAD) * (1 - w) + Math.sin(a1 * RAD) * w;
    const co = Math.cos(a0 * RAD) * (1 - w) + Math.cos(a1 * RAD) * w;
    out[c] = Math.atan2(s, co) * DEG;
  }
  return out;
}

/** Linearly interpolated sample weights at time t. */
export function weightAt(series: Series, m: MemberSeries, t: number, out: Float64Array): Float64Array {
  const { T } = series;
  const n = T.length;
  if (n < 2) return out.fill(0);
  const tt = Math.min(T[n - 1], Math.max(T[0], t));
  const i = Math.min(n - 2, frameIndex(T, tt));
  const w = Math.min(1, Math.max(0, (tt - T[i]) / Math.max(1e-9, T[i + 1] - T[i])));
  for (let c = 0; c < 8; c++) out[c] = m.wt[i * 8 + c] * (1 - w) + m.wt[(i + 1) * 8 + c] * w;
  return out;
}

/** Is the wrist of arm column group `li` (0 = left, 1 = right) holding still (< 1 torso/s) at time t? */
export function wristHolding(series: Series, m: MemberSeries, t: number, side: 0 | 1, limit = 1.0): boolean {
  const i = nearestFrame(series, t);
  const v = m.wrist[i * 2 + side];
  return Number.isFinite(v) && v < limit;
}
