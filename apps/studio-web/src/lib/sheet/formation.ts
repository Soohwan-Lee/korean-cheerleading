import { isRoleExemptMember, type KcSheetV1, type SheetBarFormation } from '@kc/shared-domain';

/**
 * Floor formation per 8-count (kc-sheet-v1 `formation`, written by posebench formation_check.py): where everyone's
 * feet were, front-to-back rows, the centre line, and whether mirrored partners (1 and 7, 2 and 6, ...) stood at
 * mirrored spots. Coordinates are stage metres from the audience's view: +x is the audience's right, +y is away
 * from the audience. Only a clear sideways or front/back slip is ever blamed on someone: an "unpaired" verdict is
 * usually a dancer the camera lost or a formation that is meant to be lopsided, so it is shown as neutral.
 */

export type FormationTone = 'ok' | 'slip' | 'neutral';

/**
 * Whose left and right: 'audience' as seen from the seats (the video's view), 'dancer' as the squad sees it standing
 * on stage facing the seats, which swaps left and right and puts the audience at the top of the floor drawing.
 */
export type FloorView = 'audience' | 'dancer';
const FLIP = { left: 'right', right: 'left', front: 'front', back: 'back' } as const;

export interface FormationNote {
  tone: FormationTone;
  /** one plain sentence for the coaching panel */
  text: string;
  /** the member who is off, the partner they should mirror, and the spot that would mirror them */
  off?: { member: string; partner: string | null; ideal: [number, number] | null; ambiguous: boolean };
}

export interface ClipFormationNote {
  tone: 'neutral';
  text: string;
  unknown: number;
  total: number;
}

/**
 * One clip-level neutral notice when half or more of the clip's formation bars are `unknown` (for instance a crowded
 * multi-row handheld shot where dancers are frequently hidden), shown at the top of the formation card.
 */
export function clipFormationNote(sheet: KcSheetV1): ClipFormationNote | null {
  const bars = Object.values(sheet.formation ?? {});
  const total = bars.length;
  if (total === 0) return null;
  const unknown = bars.filter((f) => f.verdict === 'unknown').length;
  if (unknown * 2 < total) return null;
  return {
    tone: 'neutral',
    unknown,
    total,
    text: `가려진 단원이 많아 ${total}마디 중 ${unknown}마디는 대형을 판정하지 않았어요. 정면에서 조금 높게 찍으면 더 많이 볼 수 있어요.`,
  };
}

const DIR_KO = { left: '왼쪽', right: '오른쪽', front: '앞', back: '뒤' } as const;
const metres = (m: number) => `${m.toFixed(1)} m`;

export const formationOf = (sheet: KcSheetV1, bar: number): SheetBarFormation | null => sheet.formation?.[String(bar)] ?? null;

/** A slip worth telling the squad about: broken symmetry with a sideways or front/back offset (never "unpaired"). */
export function isSlip(f: SheetBarFormation | null): boolean {
  return !!f && f.verdict === 'broken' && !f.moving && !!f.worstOffender && f.worstOffender.axis !== 'unpaired';
}

export function formationNote(f: SheetBarFormation | null, view: FloorView = 'audience'): FormationNote | null {
  if (!f) return null;
  if (f.moving) return { tone: 'neutral', text: '자리를 옮기는 중이라 대형은 보지 않았어요.' };
  if (f.verdict === 'unknown') return { tone: 'neutral', text: '가려진 단원이 있어서 대형은 판정하지 않았어요.' };
  if (isSlip(f)) {
    const o = f.worstOffender!;
    const dir = view === 'dancer' ? FLIP[o.direction] : o.direction;
    const where = o.axis === 'x' ? `${DIR_KO[dir]}으로` : o.direction === 'front' ? '앞으로' : '뒤로';
    const who = o.ambiguous && o.partner ? `${o.member}번과 ${o.partner}번 짝이 함께` : `${o.member}번이`;
    const tail = o.axis === 'x' ? '치우쳤어요' : o.direction === 'front' ? '나와 있어요' : '물러나 있어요';
    return {
      tone: 'slip',
      text: `${who} ${where} ${metres(o.metres)} ${tail}.`,
      off: { member: o.member, partner: o.partner, ideal: o.ambiguous ? null : idealSpot(f), ambiguous: o.ambiguous },
    };
  }
  if (f.verdict === 'symmetric') return { tone: 'ok', text: '좌우 짝이 거울처럼 맞게 섰어요.' };
  return { tone: 'neutral', text: '좌우 짝이 없는 대형이거나, 영상에서 안 보인 사람이 있어요.' };
}

/** Where the offender would stand if they mirrored their partner about the centre line (only the slipped axis moves). */
export function idealSpot(f: SheetBarFormation): [number, number] | null {
  const o = f.worstOffender;
  if (!o || !o.partner || o.axis === 'unpaired') return null;
  const me = f.positions[o.member];
  const mate = f.positions[o.partner];
  if (!me || !mate) return null;
  return o.axis === 'x' ? [2 * f.centreX - mate[0], me[1]] : [me[0], mate[1]];
}

/** One floor extent for the whole song, so the mini floor does not jump from one 8-count to the next. */
export function floorExtent(sheet: KcSheetV1): { x0: number; x1: number; y0: number; y1: number } | null {
  const pts = Object.values(sheet.formation ?? {}).flatMap((f) => Object.values(f.positions));
  if (pts.length === 0) return null;
  const xs = pts.map((p) => p[0]).sort((a, b) => a - b);
  const ys = pts.map((p) => p[1]).sort((a, b) => a - b);
  // trim the far 2% so one stray foot does not shrink everyone else
  const q = (v: number[], f: number) => v[Math.min(v.length - 1, Math.max(0, Math.round(f * (v.length - 1))))];
  const pad = 0.6;
  let [x0, x1, y0, y1] = [q(xs, 0.02) - pad, q(xs, 0.98) + pad, q(ys, 0.02) - pad, q(ys, 0.98) + pad];
  // a single line of dancers still gets some depth on screen
  if (y1 - y0 < 2) {
    const c = (y0 + y1) / 2;
    [y0, y1] = [c - 1, c + 1];
  }
  const cx = Math.max(Math.abs(x0), Math.abs(x1)); // keep the stage centre in the middle of the drawing
  [x0, x1] = [-cx, cx];
  return { x0, x1, y0, y1 };
}

/** Bars where `member` was the one off (as offender, or with their partner when the blame is shared). */
export function memberSlips(sheet: KcSheetV1, member: string, view: FloorView = 'audience'): { bar: number; text: string; short: string }[] {
  if (isRoleExemptMember(sheet, member)) return [];
  const out: { bar: number; text: string; short: string }[] = [];
  for (const [k, f] of Object.entries(sheet.formation ?? {})) {
    if (!isSlip(f)) continue;
    const o = f.worstOffender!;
    if (o.member !== member && !(o.ambiguous && o.partner === member)) continue;
    const dir = view === 'dancer' ? FLIP[o.direction] : o.direction;
    const short = `${o.ambiguous ? '짝과 함께 ' : ''}${DIR_KO[dir]} ${metres(o.metres)}`;
    out.push({ bar: Number(k), text: formationNote(f, view)!.text, short });
  }
  return out.sort((a, b) => a.bar - b.bar);
}
