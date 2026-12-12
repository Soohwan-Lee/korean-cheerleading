import type { AnalysisFrame, FramePerson, Keypoint } from '@kc/shared-domain';
import { floorIndex, lerp } from '../analysis/search.ts';

/** If the two bracketing frames are further apart than this (seconds) we do not blend. */
export const MAX_INTERP_GAP = 0.5;

export interface InterpPerson extends FramePerson {
  /** 0..1 position between the two sampled frames this person was blended from. */
  alpha: number;
}

function blendPerson(a: FramePerson, b: FramePerson, k: number): InterpPerson {
  const kp: Keypoint[] = a.kp.map((p, i) => {
    const q = b.kp[i];
    // Keep the lower confidence so a joint that is about to vanish fades with it.
    return [lerp(p[0], q[0], k), lerp(p[1], q[1], k), Math.min(p[2], q[2])];
  });
  const floor: [number, number] | null = a.floor && b.floor ? [lerp(a.floor[0], b.floor[0], k), lerp(a.floor[1], b.floor[1], k)] : a.floor ?? b.floor;
  return {
    id: a.id,
    kp,
    box: [lerp(a.box[0], b.box[0], k), lerp(a.box[1], b.box[1], k), lerp(a.box[2], b.box[2], k), lerp(a.box[3], b.box[3], k)],
    floor,
    occluded: k < 0.5 ? a.occluded : b.occluded,
    ...(a.idConfidence !== undefined || b.idConfidence !== undefined
      ? { idConfidence: Math.min(a.idConfidence ?? 1, b.idConfidence ?? 1) } : {}),
    alpha: k,
  };
}

/**
 * People at time `t`, blended between the two surrounding sampled frames.
 * People absent from the next frame are held at their last sample (never extrapolated);
 * people only present in the next frame appear once `t` is within half a sample of it.
 */
export function interpolatePeople(frames: readonly AnalysisFrame[], times: ArrayLike<number>, t: number): InterpPerson[] {
  if (frames.length === 0) return [];
  const i = floorIndex(times, t);
  if (i < 0) return t >= times[0] - 1 / 30 ? frames[0].people.map((p) => ({ ...p, alpha: 0 })) : [];
  const cur = frames[i];
  const next = frames[i + 1];
  if (!next) return t - cur.t <= MAX_INTERP_GAP ? cur.people.map((p) => ({ ...p, alpha: 0 })) : [];
  const span = next.t - cur.t;
  if (span <= 0 || span > MAX_INTERP_GAP) return t - cur.t <= MAX_INTERP_GAP && t - cur.t < span / 2 ? cur.people.map((p) => ({ ...p, alpha: 0 })) : [];
  const k = (t - cur.t) / span;
  const nextById = new Map(next.people.map((p) => [p.id, p]));
  const out: InterpPerson[] = [];
  const seen = new Set<string>();
  for (const p of cur.people) {
    seen.add(p.id);
    const q = nextById.get(p.id);
    out.push(q ? blendPerson(p, q, k) : { ...p, alpha: 0 });
  }
  if (k >= 0.5) {
    for (const q of next.people) if (!seen.has(q.id)) out.push({ ...q, alpha: 1 });
  }
  return out;
}
