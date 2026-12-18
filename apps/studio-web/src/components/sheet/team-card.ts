import { isRoleExemptMember, type KcSheetV1, type SheetShape } from '@kc/shared-domain';
import { singleCountArmTiming, type ArmSide, type SlipTiming, type TeamMoment } from '../../lib/sheet/feedback.ts';
import { timingWords } from './feedback-ui.ts';

export const MAX_REF_CANDIDATES = 4;

/**
 * Pure helpers behind the team feedback card (`TeamFeedback.tsx`): who made the moment's slip at which count, and
 * for every count a teammate doing it right at that same instant, so a photo pair never compares two moments.
 */

export interface Doer {
  member: string;
  /** video time of the photo: the main count's time for the main count, else that count's time */
  t: number;
  count: number;
  timing: SlipTiming | null;
}

/** one photo row: the members who slipped at one count, next to someone doing it right at that same instant */
export interface Group {
  count: number;
  t: number;
  ref: string | null;
  /** ordered reference candidates at this count (same part, same filtering/order, max 4) */
  refCandidates: string[];
  doers: Doer[];
}

export interface Moment {
  mo: TeamMoment;
  /** the members who made this moment's slip, one entry per member at the count they did it (main count first) */
  doers: Doer[];
  /** the doers split by count: main count first, then the count most people slipped on */
  groups: Group[];
  /** every count at which the slip was made (a member who repeats it shows up at one count only in `doers`) */
  whatCounts: number[];
  /** how many others slipped on something else in this 8-count */
  others: number;
}

const centre = (b: [number, number, number, number] | null | undefined) => (b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null);

export function describeMoment(sheet: KcSheetV1, mo: TeamMoment): Moment {
  const { side, from, to } = mo.what;
  const rel = side === 'L' ? 'relL' : 'relR';
  const otherRel = side === 'L' ? 'relR' : 'relL';
  const doers: Doer[] = [];
  const whatCounts = new Set<number>();
  for (const m of mo.members) {
    let best: { t: number; main: boolean; count: number; idx: number } | null = null;
    for (let idx = 0; idx < sheet.counts.length; idx++) {
      const c = sheet.counts[idx];
      if (c.bar !== mo.bar || c.phase) continue;
      const cell = c.cells[m];
      if (!cell) continue;
      const hit = cell[side] === from && (side === 'L' ? cell.refL : cell.refR) === to && cell[rel] === 'off';
      if (!hit) continue;
      whatCounts.add(c.count);
      if (!best || (!best.main && c.count === mo.mainCount)) best = { t: c.t, main: c.count === mo.mainCount, count: c.count, idx };
    }
    if (best) doers.push({ member: m, t: best.main ? mo.t : best.t, count: best.count, timing: singleCountArmTiming(sheet, best.idx, m, side) });
  }
  doers.sort((a, b) => Number(b.count === mo.mainCount) - Number(a.count === mo.mainCount));
  const doerSet = new Set(doers.map((d) => d.member));
  const part = (m: string) => sheet.parts?.[String(mo.bar)]?.parts.find((p) => p.includes(m));

  // someone doing it right at `count`, in the same part as the people who slipped there. Preference: a member
  // who never made this slip in the 8-count, then (so a card never loses its photo) one who made it at another
  // count; within that, the moment's own reference, the sheet's reference dancer, then the nearest on screen.
  // Strictness: 2 = both arms match; 1 = this arm matches and the other is not wrong; 0 = this arm matches.
  const refsAt = (count: number, ds: Doer[]): string[] => {
    const at = sheet.counts.find((c) => c.bar === mo.bar && c.count === count && !c.phase);
    if (!at) return [];
    const ownPart = part(ds[0].member);
    const near = centre(at.cells[ds[0].member]?.box);
    const ok = (m: string, strict: number) => {
      const c = at.cells[m];
      if (!c?.box || isRoleExemptMember(sheet, m) || ds.some((d) => d.member === m)) return false;
      if (ownPart && !ownPart.includes(m)) return false;
      if (c[side] !== to || c[rel] !== 'match') return false;
      return strict === 2 ? c[otherRel] === 'match' : strict === 1 ? c[otherRel] !== 'off' : true;
    };
    const dist = (m: string) => {
      const p = centre(at.cells[m]?.box);
      return near && p ? Math.hypot(p[0] - near[0], p[1] - near[1]) : Number.POSITIVE_INFINITY;
    };
    const order = (pool: string[]) => {
      const first = [mo.refMember, sheet.refMember].filter((m): m is string => !!m && pool.includes(m));
      const rest = pool.filter((m) => !first.includes(m)).sort((a, b) => dist(a) - dist(b));
      return [...new Set([...first, ...rest])];
    };
    const clean = order(sheet.members.filter((m) => !doerSet.has(m)));
    const elsewhere = order(sheet.members.filter((m) => doerSet.has(m)));
    const seen = new Set<string>();
    const out: string[] = [];
    for (const pool of [clean, elsewhere]) {
      for (const strict of [2, 1, 0]) {
        for (const m of pool) {
          if (seen.has(m) || !ok(m, strict)) continue;
          seen.add(m);
          out.push(m);
          if (out.length >= MAX_REF_CANDIDATES) return out;
        }
      }
    }
    return out;
  };

  const byCount = new Map<number, Doer[]>();
  for (const d of doers) byCount.set(d.count, [...(byCount.get(d.count) ?? []), d]);
  const groups: Group[] = [...byCount.entries()]
    .sort((a, b) => Number(b[0] === mo.mainCount) - Number(a[0] === mo.mainCount) || b[1].length - a[1].length || a[0] - b[0])
    .map(([count, ds]) => {
      const refCandidates = refsAt(count, ds);
      return { count, t: ds[0].t, ref: refCandidates[0] ?? null, refCandidates, doers: ds };
    });
  return { mo, doers, groups, whatCounts: [...whatCounts].sort((a, b) => a - b), others: mo.members.length - doers.length };
}

/**
 * Ordered comparison-teammate candidates for one member at count `countIdx`: same part, visible,
 * holding `target` on `side` (`match`), preferring `preferredRef` then sheet order across strictness
 * tiers (2: both arms match; 1: other arm not off; 0: this arm matches), capped at `max` (default 4).
 */
export function memberRefCandidates(
  sheet: KcSheetV1,
  countIdx: number,
  member: string,
  side: ArmSide,
  target: SheetShape,
  preferredRef: string | null,
  max = MAX_REF_CANDIDATES,
): string[] {
  const cnt = countIdx >= 0 ? sheet.counts[countIdx] : undefined;
  if (!cnt || max <= 0) return [];
  const cells = cnt.cells;
  const part = sheet.parts?.[String(cnt.bar)]?.parts.find((p) => p.includes(member));
  const rel = side === 'L' ? 'relL' : 'relR';
  const other = side === 'L' ? 'relR' : 'relL';
  const holds = (m: string, strict: number) => {
    const c = cells[m];
    if (m === member || isRoleExemptMember(sheet, m) || (part && !part.includes(m)) || !c?.box) return false;
    if (c[side] !== target || c[rel] !== 'match') return false;
    return strict === 2 ? c[other] === 'match' : strict === 1 ? c[other] !== 'off' : true;
  };
  const pool =
    preferredRef && sheet.members.includes(preferredRef)
      ? [preferredRef, ...sheet.members.filter((m) => m !== preferredRef)]
      : sheet.members;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const strict of [2, 1, 0]) {
    for (const m of pool) {
      if (seen.has(m) || !holds(m, strict)) continue;
      seen.add(m);
      out.push(m);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/**
 * Who did what, timing per person: "2명은 앞 카운트 동작(‘X’)이 남아 있는 것 같아요" when all of them look late
 * (or early), else "3명이 ‘X’(으)로 보여요 · 그중 2명은 앞 카운트 동작이 남은 것 같아요 · 1명은 …".
 */
export function whyLine(doers: Doer[], from: string): string {
  const n = doers.length;
  const who = (topic: boolean) => (n === 1 ? `${doers[0].member}번${topic ? '은' : '이'}` : `${n}명${topic ? '은' : '이'}`);
  const late = doers.filter((d) => d.timing === 'late').length;
  const early = doers.filter((d) => d.timing === 'early').length;
  if (n && late === n) return `${who(true)} ${timingWords('late', from)}`;
  if (n && early === n) return `${who(true)} ${timingWords('early', from)}`;
  const parts = [`${who(false)} ${timingWords(null, from)}`];
  if (late) parts.push(`그중 ${late}명은 앞 카운트 동작이 남은 것 같아요`);
  if (early) parts.push(`${late ? '' : '그중 '}${early}명은 다음 동작을 미리 한 것 같아요`);
  return parts.join(' · ');
}

/** "3카운트", "2~4카운트", or "2·6카운트" when the counts are not next to each other. */
export function countLabel(c: number[]): string {
  if (!c.length) return '';
  if (c.length === 1) return `${c[0]}카운트`;
  const contiguous = c.every((x, k) => k === 0 || x === c[k - 1] + 1);
  return contiguous ? `${c[0]}~${c[c.length - 1]}카운트` : `${c.join('·')}카운트`;
}
