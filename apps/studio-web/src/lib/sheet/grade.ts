import { gradedMembers, isRoleExemptMember, type KcSheetV1, type SheetLeg, type SheetShape } from '@kc/shared-domain';
import { barPhase, barsOf, fixesInBar, shapeKo, type Bar, type Fix } from './shapes.ts';

/**
 * How well something matched, on the four-step scale a coach would use: green = in sync, yellow = a few slips,
 * orange = needs work, red = clearly off. The score is the share of judged arm-counts that matched the member's
 * part ("near" — one grid step or a camera look-alike — counts as matched, like the per-member "matchOrNear" in the sheet summary).
 */
export type Grade = 'good' | 'fair' | 'weak' | 'bad' | 'none';

export const GRADE_STEPS: { grade: Exclude<Grade, 'none'>; min: number; label: string }[] = [
  { grade: 'good', min: 0.9, label: '잘 맞음' },
  { grade: 'fair', min: 0.8, label: '조금 어긋남' },
  { grade: 'weak', min: 0.7, label: '자주 어긋남' },
  { grade: 'bad', min: 0, label: '많이 어긋남' },
];

export function gradeOf(score: number | null): Grade {
  if (score === null || Number.isNaN(score)) return 'none';
  return GRADE_STEPS.find((g) => score >= g.min)?.grade ?? 'bad';
}

/** Share of judged arm-counts in one 8-count that matched (or nearly matched: near), for one member or everyone. */
export function barScore(sheet: KcSheetV1, bar: Bar, member: string | null): { score: number | null; judged: number; off: number } {
  if (member && isRoleExemptMember(sheet, member)) return { score: null, judged: 0, off: 0 };
  let judged = 0;
  let off = 0;
  const targets = member ? [member] : gradedMembers(sheet);
  for (const i of bar.idx) {
    if (sheet.counts[i].phase) continue;
    for (const m of targets) {
      const c = sheet.counts[i].cells[m];
      for (const r of [c?.relL, c?.relR]) {
        if (!r) continue;
        judged++;
        if (r === 'off') off++;
      }
    }
  }
  return { score: judged ? 1 - off / judged : null, judged, off };
}

/** What to do with the arm, said as an instruction ("손허리로", "위로 쭉"). */
const TO: Record<string, string> = {
  up: '위로 쭉',
  'high diagonal out': '위 대각으로',
  'T side': '옆으로 수평(T)',
  'low diagonal out': '아래 대각으로',
  down: '아래로 쭉',
  'front high': '앞 위로',
  front: '앞으로',
  'front low': '앞 아래로',
  'across high': '반대쪽 위로',
  across: '반대쪽 옆으로',
  'across low': '반대쪽 아래로',
  'hand on hip': '손허리로',
  'hand on opposite shoulder': '반대 어깨에',
  'hand at neck': '목 옆에',
  'hand beside own ear / back of head': '귀 옆에',
  'hand beside opposite ear / back of head': '반대 귀 옆에',
  'over face': '얼굴 앞에',
  'fist at chest': '가슴 앞 주먹으로',
};
export const instruction = (s: SheetShape | null | undefined) => (s ? (TO[s] ?? shapeKo(s)) : '-');

/** One kind of slip a member keeps making: on this arm, doing `mine` where the part does `ref`. */
export interface Habit {
  side: 'L' | 'R';
  ref: SheetShape | null;
  mine: SheetShape | null;
  /** how many separate times (runs of counts) it happened */
  times: number;
  /** total counts involved */
  counts: number;
  /** the 8-counts it happened in, in song order */
  bars: number[];
  /** first count index of each time, to jump to */
  at: number[];
  /** last count index of each run (same length as `at`), so callers can tell single-count runs (`at[k] === to[k]`) */
  to?: number[];
}

/** One kind of coarse leg slip a member keeps making: doing `mine` where the part does `ref`. */
export interface LegHabit {
  ref: SheetLeg;
  mine: SheetLeg;
  /** how many separate times (runs of counts) it happened */
  times: number;
  /** total counts involved */
  counts: number;
  /** the 8-counts it happened in, in song order */
  bars: number[];
  /** first count index of each time, to jump to */
  at: number[];
  /** last count index of each run (same length as `at`), so callers can tell single-count runs (`at[k] === to[k]`) */
  to?: number[];
}

/** Member's overall arm score (`matchOrNear`), or `null` when role-exempt or 0 arms were judged. */
export function memberScore(sheet: KcSheetV1, member: string): number | null {
  if (isRoleExemptMember(sheet, member)) return null;
  const sum = sheet.summary[member];
  return sum && sum.judged > 0 ? sum.matchOrNear : null;
}

/** Display string for a 0..1 arm score (`"88%"`), or `"—"` when unjudged / no score. */
export function formatScore(score: number | null): string {
  if (score === null || Number.isNaN(score)) return '—';
  return `${Math.round(score * 100)}%`;
}

export interface MemberReport {
  member: string;
  /** Numeric score (0 when unjudged for backwards compatibility); check `judged > 0` or use `scoreLabel`. */
  score: number;
  /** Formatted score (`"88%"`) or `"—"` when 0 arms were judged / role-exempt. */
  scoreLabel: string;
  grade: Grade;
  judged: number;
  /** recurring arm slips, most frequent first (only clear differences, not "near") */
  habits: Habit[];
  /** recurring coarse leg slips, most frequent first */
  legHabits: LegHabit[];
  /** this member's weakest 8-counts, worst first (only ones with enough judged arms) */
  worst: { bar: Bar; score: number; off: number }[];
  /** 8-counts where the member could not be seen at all */
  unseenBars: number;
  /** True when the member is role-exempt (not graded at all). */
  roleExempt?: boolean;
}

/** A per-member summary for the "N번 리포트": overall score, the slips they repeat, where to practise first. */
export function memberReport(sheet: KcSheetV1, member: string): MemberReport {
  if (isRoleExemptMember(sheet, member)) {
    return {
      member,
      score: 0,
      scoreLabel: '—',
      grade: 'none',
      judged: 0,
      habits: [],
      legHabits: [],
      worst: [],
      unseenBars: 0,
      roleExempt: true,
    };
  }
  const bars = barsOf(sheet);
  const sum = sheet.summary[member];
  const byKey = new Map<string, Habit>();
  const legByKey = new Map<string, LegHabit>();
  const worst: MemberReport['worst'] = [];
  let unseenBars = 0;
  for (const bar of bars) {
    if (barPhase(sheet, bar.bar) !== null) continue;
    const fixes: Fix[] = fixesInBar(sheet, bar).filter((f) => f.member === member && !f.near);
    for (const f of fixes) {
      const key = `${f.side}|${f.ref}|${f.mine}`;
      const h = byKey.get(key) ?? { side: f.side, ref: f.ref, mine: f.mine, times: 0, counts: 0, bars: [], at: [], to: [] };
      h.times++;
      h.counts += bar.idx.indexOf(f.to) - bar.idx.indexOf(f.from) + 1;
      if (!h.bars.includes(bar.bar)) h.bars.push(bar.bar);
      h.at.push(f.from);
      h.to!.push(f.to);
      byKey.set(key, h);
    }
    let k = 0;
    while (k < bar.idx.length) {
      const i = bar.idx[k];
      const cnt = sheet.counts[i];
      const cell = cnt?.phase ? undefined : cnt?.cells[member];
      if (cell?.legGrade === 'off' && cell.refLeg && cell.leg) {
        let e = k;
        while (e + 1 < bar.idx.length) {
          const nxt = sheet.counts[bar.idx[e + 1]];
          const nc = nxt?.phase ? undefined : nxt?.cells[member];
          if (nc?.legGrade === 'off' && nc.refLeg === cell.refLeg && nc.leg === cell.leg) e++;
          else break;
        }
        const key = `${cell.refLeg}|${cell.leg}`;
        const lh = legByKey.get(key) ?? { ref: cell.refLeg, mine: cell.leg, times: 0, counts: 0, bars: [], at: [] };
        lh.times++;
        lh.counts += e - k + 1;
        if (!lh.bars.includes(bar.bar)) lh.bars.push(bar.bar);
        lh.at.push(i);
        legByKey.set(key, lh);
        k = e + 1;
      } else {
        k++;
      }
    }
    const b = barScore(sheet, bar, member);
    if (b.judged >= 6 && b.score !== null && b.off > 0) worst.push({ bar, score: b.score, off: b.off });
    if (bar.idx.every((i) => !sheet.counts[i].cells[member]?.box)) unseenBars++;
  }
  const habits = [...byKey.values()].sort((a, b) => b.times - a.times || b.counts - a.counts);
  const legHabits = [...legByKey.values()].sort((a, b) => b.times - a.times || b.counts - a.counts);
  worst.sort((a, b) => a.score - b.score || b.off - a.off);
  const effScore = sum && sum.judged > 0 ? sum.matchOrNear : null;
  return {
    member,
    score: effScore ?? 0,
    scoreLabel: formatScore(effScore),
    grade: gradeOf(effScore),
    judged: sum?.judged ?? 0,
    habits,
    legHabits,
    worst: worst.slice(0, 3),
    unseenBars,
  };
}

/**
 * Snap a roughly symmetric formation to exact symmetry. Squads stand mirror-wise (1 and 7, 2 and 6, 3 and 5 on a
 * line of seven), but box positions from the video are noisy and the camera is rarely centred, so pairs that are
 * already close to mirrored are made exactly mirrored. A formation that is clearly not symmetric is left alone.
 * `pos` maps member -> [x 0..1 left to right, y 0..1 back to front]; `order` is the members left to right.
 */
export function symmetrize(pos: Record<string, [number, number]>, order: string[]): Record<string, [number, number]> {
  const n = order.length;
  if (n < 3) return pos;
  const pairs: [string, string][] = [];
  for (let i = 0; i < Math.floor(n / 2); i++) pairs.push([order[i], order[n - 1 - i]]);
  const dy = pairs.reduce((a, [l, r]) => a + Math.abs(pos[l][1] - pos[r][1]), 0) / pairs.length;
  const dx = pairs.reduce((a, [l, r]) => a + Math.abs(pos[l][0] + pos[r][0] - 1), 0) / pairs.length;
  const mid = n % 2 ? Math.abs(pos[order[(n - 1) / 2]][0] - 0.5) : 0;
  if (dy > 0.3 || dx > 0.2 || mid > 0.2) return pos;
  const out: Record<string, [number, number]> = { ...pos };
  for (const [l, r] of pairs) {
    const x = (pos[l][0] + 1 - pos[r][0]) / 2;
    const y = (pos[l][1] + pos[r][1]) / 2;
    out[l] = [x, y];
    out[r] = [1 - x, y];
  }
  if (n % 2) out[order[(n - 1) / 2]] = [0.5, pos[order[(n - 1) / 2]][1]];
  return out;
}
