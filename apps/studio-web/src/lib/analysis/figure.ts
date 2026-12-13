import { emptyIds, mirrorMotionFrame, type AnalysisV3, type IdsV1, type LimbKey, type MotionFrame } from '@kc/shared-domain';
import { resolveId } from './ids.ts';
import { floorIndex } from './search.ts';

/**
 * Silhouette sources for the practice card: one member's pose at a moment, and what "the others" (or the reference
 * choreography) do at the same moment, as COCO-17 frames in torso units (hip-mid at the origin, torso = 1, y up) ready
 * for `silhouetteShapes`. Pure; no I/O. Only keypoints are used, never video pixels.
 */

export const LIMB_JOINTS: Record<LimbKey, readonly [number, number, number]> = {
  lArm: [5, 7, 9],
  rArm: [6, 8, 10],
  lLeg: [11, 13, 15],
  rLeg: [12, 14, 16],
};

const CONF = 0.3;
const TORSO_JOINTS = [5, 6, 11, 12];

/** A figure to draw: the frame plus which dancer it is and whether it was mirrored left-right. */
export interface FigureSource {
  id: string;
  frame: MotionFrame;
  flipped: boolean;
  /** time of the keypoints actually used (s) */
  t: number;
}

interface Located {
  id: string;
  frame: MotionFrame;
  t: number;
}

/** Normalised image keypoints (x, y in 0..1, y down, frame-relative) -> torso units; null when the torso is not visible. */
export function toTorsoFrame(kp: readonly (readonly number[])[], width: number, height: number): MotionFrame | null {
  if (kp.length !== 17) return null;
  for (const j of TORSO_JOINTS) if (!(kp[j][2] >= CONF)) return null;
  const px = kp.map((p) => [p[0] * width, p[1] * height, p[2]] as const);
  const mid = (a: number, b: number): [number, number] => [(px[a][0] + px[b][0]) / 2, (px[a][1] + px[b][1]) / 2];
  const [hx, hy] = mid(11, 12);
  const [sx, sy] = mid(5, 6);
  const torso = Math.hypot(sx - hx, sy - hy);
  if (!(torso > 4)) return null;
  return px.map((p) => [(p[0] - hx) / torso, -(p[1] - hy) / torso, p[2]]) as MotionFrame;
}

/** Person `memberId` at the sample nearest to `t` (up to `maxGap` s away), as a torso-unit frame. */
export function figureAt(analysis: AnalysisV3, frameTimes: ArrayLike<number>, ids: IdsV1, memberId: string, t: number, limbs: readonly LimbKey[] = [], maxGap = 0.2): Located | null {
  const { width, height } = analysis.source;
  const lo = Math.max(0, floorIndex(frameTimes, t));
  const nearest = frameTimes[lo + 1] !== undefined && Math.abs(frameTimes[lo + 1] - t) < Math.abs(frameTimes[lo] - t) ? lo + 1 : lo;
  // nearest sample first, then the neighbours (a dancer can be hidden for one frame)
  const order = [0, 1, -1, 2, -2, 3, -3].map((d) => nearest + d);
  for (const k of order) {
    const fr = analysis.frames[k];
    if (!fr || Math.abs(fr.t - t) > maxGap) continue;
    const person = fr.people.find((p) => {
      if (p.occluded) return false;
      const r = resolveId(p.id, fr.t, ids);
      return r.id === memberId && !r.excluded;
    });
    if (!person) continue;
    const frame = toTorsoFrame(person.kp, width, height);
    if (!frame) continue;
    if (limbs.some((l) => LIMB_JOINTS[l].some((j) => !(frame[j][2] >= CONF)))) continue;
    return { id: memberId, frame, t: fr.t };
  }
  return null;
}

const DEG = 180 / Math.PI;
const wrap180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** Mean angular distance (degrees) of the given limbs' two segments between two frames. */
export function limbDistance(a: MotionFrame, b: MotionFrame, limbs: readonly LimbKey[]): number {
  let s = 0;
  let n = 0;
  for (const limb of limbs) {
    const [p, q, r] = LIMB_JOINTS[limb];
    for (const [u, v] of [[p, q], [q, r]] as const) {
      const da = Math.atan2(a[v][1] - a[u][1], a[v][0] - a[u][0]);
      const db = Math.atan2(b[v][1] - b[u][1], b[v][0] - b[u][0]);
      s += Math.abs(wrap180((da - db) * DEG));
      n++;
    }
  }
  return n ? s / n : Number.NaN;
}

/**
 * The dancer whose pose on `limbs` is the most typical of the candidates (smallest total distance to the others): the
 * figure that stands for "what the others do". With `align` (mirror windows) a candidate that matches the member much
 * better flipped is flipped first, like the analyzer's "same move" clustering.
 */
export function medoid(candidates: readonly Located[], limbs: readonly LimbKey[], align?: MotionFrame): FigureSource | null {
  const items = candidates.map((c) => {
    let frame = c.frame;
    let flipped = false;
    if (align) {
      const flat = mirrorMotionFrame(c.frame);
      const d = limbDistance(align, c.frame, limbs);
      const m = limbDistance(align, flat, limbs);
      if (Number.isFinite(m) && (!Number.isFinite(d) || (m < 0.6 * d && d - m > 20))) {
        frame = flat;
        flipped = true;
      }
    }
    return { c, frame, flipped };
  });
  if (!items.length) return null;
  if (items.length <= 2) return { id: items[0].c.id, frame: items[0].frame, flipped: items[0].flipped, t: items[0].c.t };
  let best = items[0];
  let bestSum = Number.POSITIVE_INFINITY;
  for (const a of items) {
    let sum = 0;
    for (const b of items) if (a !== b) sum += limbDistance(a.frame, b.frame, limbs) || 0;
    if (sum < bestSum) {
      bestSum = sum;
      best = a;
    }
  }
  return { id: best.c.id, frame: best.frame, flipped: best.flipped, t: best.c.t };
}

export interface GroupTargetOptions {
  /** members never used as a target (the member itself, role-exempt members) */
  exclude: ReadonlySet<string>;
  /** the window is a mirror pattern: flip candidates that match the member's side */
  mirror: boolean;
}

/** What the other members do at `t` on the given limbs (group mode). */
export function groupTarget(analysis: AnalysisV3, frameTimes: ArrayLike<number>, ids: IdsV1, t: number, limbs: readonly LimbKey[], own: MotionFrame | null, options: GroupTargetOptions): FigureSource | null {
  const found: Located[] = [];
  for (const m of analysis.members) {
    if (options.exclude.has(m.id)) continue;
    const f = figureAt(analysis, frameTimes, ids, m.id, t, limbs);
    if (f) found.push(f);
  }
  return medoid(found, limbs, options.mirror && own ? own : undefined);
}

/** What the reference does (reference mode): the partner of a slot window, or the most typical consensus member. */
export function referenceTarget(
  ref: AnalysisV3,
  refTimes: ArrayLike<number>,
  refT: number,
  limbs: readonly LimbKey[],
  window: { refMembers: readonly string[]; partner: string | null },
  mirror: boolean,
): FigureSource | null {
  const noIds = emptyIds();
  const pool = window.partner ? [window.partner] : window.refMembers.length ? [...window.refMembers] : ref.members.map((m) => m.id);
  const found: Located[] = [];
  for (const id of pool) {
    const f = figureAt(ref, refTimes, noIds, id, refT, limbs);
    if (f) found.push(f);
  }
  const best = medoid(found, limbs);
  if (!best) return null;
  return mirror ? { ...best, frame: mirrorMotionFrame(best.frame), flipped: !best.flipped } : best;
}
