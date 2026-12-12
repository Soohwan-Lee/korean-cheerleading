import type { IdsV1, JudgementWindow, TransitionEvent, WaveEvent } from '@kc/shared-domain';
import type { OverlayPerson, TargetOverlay, WaveOverlay } from '../overlay/draw.ts';
import { interpolatePeople } from '../overlay/interpolate.ts';
import { resolveId, memberName } from './ids.ts';
import { windowAt, type AnalysisModel } from './model.ts';
import { floorIndex } from './search.ts';

export interface Scene {
  people: OverlayPerson[];
  windowIndex: number;
  window: JudgementWindow | null;
  wave: WaveOverlay | null;
  targets: TargetOverlay[];
}

export function activeWave(model: AnalysisModel, t: number): WaveEvent | null {
  return model.analysis.events.waves.find((w) => t >= w.t0 - 0.3 && t <= w.t1 + 0.4) ?? null;
}

export function activeTransition(model: AnalysisModel, t: number): TransitionEvent | null {
  return model.analysis.events.transitions.find((tr) => t >= tr.t0 - 0.6 && t <= tr.t1 + 0.2) ?? null;
}

/** Floor position of `id` in the sampled frame nearest to (at or before) `t`. */
function floorOf(model: AnalysisModel, id: string, t: number): [number, number] | null {
  const frames = model.analysis.frames;
  const i = Math.max(0, floorIndex(model.frameTimes, t));
  for (const k of [i, i + 1, i - 1]) {
    const person = frames[k]?.people.find((p) => p.id === id);
    if (person?.floor) return person.floor;
  }
  return null;
}

export function buildScene(model: AnalysisModel, ids: IdsV1, t: number): Scene {
  const wi = windowAt(model, t);
  const window = wi >= 0 ? model.windows[wi] : null;
  const people: OverlayPerson[] = interpolatePeople(model.analysis.frames, model.frameTimes, t).map((p) => {
    const resolved = resolveId(p.id, t, ids);
    const member = model.memberById.get(resolved.id) ?? null;
    const series = member ? model.liveMember.get(member.id) : undefined;
    const live = member && series && wi >= 0 ? series[Math.min(wi, series.length - 1)] : Number.NaN;
    return {
      id: resolved.id,
      rawId: p.id,
      kp: p.kp,
      box: p.box,
      floor: p.floor,
      occluded: p.occluded,
      // a person the user re-labelled has been decided by a human: the analyzer's doubt no longer applies
      idConfidence: resolved.id === p.id && p.idConfidence !== undefined ? p.idConfidence : null,
      color: member?.color ?? null,
      name: member ? memberName(member, ids) : resolved.id,
      judgement: member && window ? window.members[member.id] ?? null : null,
      live: Number.isNaN(live) ? null : live,
      excluded: resolved.excluded,
      isMember: member !== null,
    };
  });

  const w = activeWave(model, t);
  const wave: WaveOverlay | null = w ? { order: w.order, lagSec: w.lagSec, t0: w.t0, t1: w.t1 } : null;

  const targets: TargetOverlay[] = [];
  const tr = activeTransition(model, t);
  if (tr) {
    for (const id of tr.movers) {
      const floor = floorOf(model, id, tr.t1);
      const member = model.memberById.get(id);
      if (floor && member) targets.push({ color: member.color, floor });
    }
  }
  return { people, windowIndex: wi, window, wave, targets };
}
