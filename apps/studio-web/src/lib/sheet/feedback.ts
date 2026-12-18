import {
  gradedMembers,
  isRoleExemptMember,
  type KcSheetV1,
  type SheetCell,
  type SheetCount,
  type SheetLeg,
  type SheetShape,
} from '@kc/shared-domain';
import { memberSlips } from './formation.ts';
import { gradeOf, instruction, type Grade } from './grade.ts';
import { barPhase, barsOf, legSlipText, shapeKo, type Fix } from './shapes.ts';

/**
 * Pure coaching-feedback derivation over a parsed `kc-sheet-v1` (no React).
 *
 * Hard rules (see `docs/rebuild/PLAN-feedback.md`):
 * - Only clear arm slips (`relL/relR === 'off'`) ever count; `near` and `null` ("unsure") are never ranked.
 * - Entrance/exit counts/bars and role-exempt members are skipped everywhere.
 * - Recurring slips (2+ different 8-counts) rank before one-offs; consecutive equal counts in one bar count once.
 * - Instructions use plain Korean, action first ("오른팔을 귀 옆에" / "왼팔을 손허리로").
 */

export type ArmSide = 'L' | 'R';

export interface ArmSlipWhat {
  side: ArmSide;
  from: SheetShape;
  to: SheetShape;
}

/**
 * A slip that is really a timing slip: the arm shows the part's shape of the count before ("late") or the count
 * after ("early") instead of this count's. Telling someone "한 카운트 늦었어요" helps more than a wrong-shape note.
 */
export type SlipTiming = 'late' | 'early';

export interface TeamMoment {
  bar: number;
  /** 1..8 count numbers in this 8-count where clear arm slips occur, sorted ascending. */
  counts: number[];
  /** Distinct graded members with a clear arm slip in this 8-count (in sheet member order). */
  members: string[];
  /** Most common `(mine -> part shape)` slip pair in this 8-count. */
  what: ArmSlipWhat;
  /** Graded member holding the part shape at the main count, nearest on screen by box centre, or null. */
  refMember: string | null;
  /** Source video time (seconds) of the main count. */
  t: number;
  /** Count number (1..8) corresponding to `t`. */
  mainCount: number;
  /** Action-first Korean coaching phrase for `what`. */
  instruction: string;
  /** Set when most of the `what` slips are one count late / early rather than a different shape. */
  timing: SlipTiming | null;
}

export interface TeamHabit {
  intended: SheetShape;
  instead: SheetShape;
  /** Distinct graded members who made this slip (in sheet member order). */
  members: string[];
  /** Distinct 8-counts where this slip happened (sorted ascending). */
  bars: number[];
  /** Number of clear slip events (consecutive equal counts for one member & arm in one bar count once). */
  n: number;
}

export interface MemberArmHabit {
  /** True when the slip recurred across >= 2 different 8-counts; false when used as a one-off fallback. */
  recurring: boolean;
  side: ArmSide;
  from: SheetShape;
  to: SheetShape;
  /** Distinct 8-counts where this slip happened (sorted ascending). */
  bars: number[];
  /** Number of separate slip runs (consecutive equal counts in one bar count once). */
  times: number;
  /** Representative count for the comparison photo and loop. */
  example: {
    t: number;
    bar: number;
    count: number;
    side: ArmSide;
  };
  /** First count of every run, in song order (for multi-spot practice playback). */
  spots: { t: number; bar: number; count: number }[];
  /** Graded member holding `to` on `side` at `example`, nearest on screen by box centre, or null. */
  refMember: string | null;
  /** Action-first Korean instruction ("오른팔을 귀 옆에" style). */
  instruction: string;
  /** Set when most runs are one count late / early rather than a different shape. */
  timing: SlipTiming | null;
}

export interface MemberLegHabit {
  from: SheetLeg;
  to: SheetLeg;
  bars: number[];
  times: number;
  example: {
    t: number;
    bar: number;
    count: number;
  };
  refMember: string | null;
  text: string;
}

export interface MemberFormationHabit {
  bars: number[];
  count: number;
  text: string;
  slips: { bar: number; text: string; short: string }[];
}

export interface MemberHabitsResult {
  /** Up to `max` arm habits (recurring across >= 2 bars first, filled with one-offs only if < max). */
  arms: MemberArmHabit[];
  /** Recurring coarse leg slips (`legGrade === 'off'` across >= 2 bars), when present. */
  legs?: MemberLegHabit[];
  /** Recurring formation slip (member named in `worstOffender` across >= 2 bars), when present. */
  formation?: MemberFormationHabit;
}

export interface MemberDoneWell {
  /** One encouraging Korean sentence. */
  text: string;
  bestBar: { bar: number; match: number; judged: number; share: number } | null;
  bestShape: { shape: SheetShape; match: number; judged: number; share: number } | null;
}

const SCORE_WORDS: Record<Grade, string> = {
  good: '대부분 잘 맞아요',
  fair: '대체로 맞고 조금만 고치면 돼요',
  weak: '어긋나는 구간이 꽤 있어요',
  bad: '동작을 처음부터 다시 맞춰 봐요',
  none: '판단할 수 있는 동작이 적어요',
};

/** Plain Korean words for a 0..1 arm agreement score, aligned with `GRADE_STEPS`. */
export function scoreWords(score: number | null): string {
  return SCORE_WORDS[gradeOf(score)];
}

/** Action-first Korean arm coaching phrase ("오른팔을 귀 옆에", "왼팔을 손허리로"). */
export function armInstruction(side: ArmSide, to: SheetShape): string {
  return `${side === 'L' ? '왼팔을' : '오른팔을'} ${instruction(to)}`;
}

function boxCentre(box: [number, number, number, number] | null | undefined): [number, number] | null {
  if (!box) return null;
  return [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
}

function meanCentre(centres: [number, number][]): [number, number] | null {
  if (centres.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of centres) {
    sx += x;
    sy += y;
  }
  return [sx / centres.length, sy / centres.length];
}

function cellArmShape(cell: SheetCell | undefined, side: ArmSide): SheetShape | null {
  return cell ? (side === 'L' ? cell.L : cell.R) : null;
}

function cellArmRef(cell: SheetCell | undefined, side: ArmSide): SheetShape | null {
  return cell ? (side === 'L' ? cell.refL : cell.refR) : null;
}

function cellArmRel(cell: SheetCell | undefined, side: ArmSide): SheetCell['relL'] {
  return cell ? (side === 'L' ? cell.relL : cell.relR) : null;
}

function isAdjacentCount(a: SheetCount, b: SheetCount): boolean {
  if (a.bar === b.bar) return Math.abs(a.count - b.count) === 1;
  if (b.bar === a.bar + 1) return a.count === 8 && b.count === 1;
  if (a.bar === b.bar + 1) return b.count === 8 && a.count === 1;
  return false;
}

/**
 * Whether the off arm of `member` at sheet count `i` is the part's shape of the neighbouring count (one count late
 * or early), or null when it is simply a different shape. Neighbours must be the adjacent counts of the same song
 * stretch (no phase) and their part shape must differ from this count's.
 */
export function armSlipTiming(sheet: KcSheetV1, i: number, member: string, side: ArmSide): SlipTiming | null {
  const cnt = sheet.counts[i];
  const cell = cnt?.cells[member];
  const mine = cellArmShape(cell, side);
  const ref = cellArmRef(cell, side);
  if (!cnt || cnt.phase || !mine || !ref || cellArmRel(cell, side) !== 'off') return null;
  const neighbourRef = (j: number): SheetShape | null => {
    const c = sheet.counts[j];
    if (!c || c.phase) return null;
    return isAdjacentCount(cnt, c) ? cellArmRef(c.cells[member], side) : null;
  };
  const prev = neighbourRef(i - 1);
  const next = neighbourRef(i + 1);
  // the part goes A -> B -> A and the arm stays at A: a skipped or small move (or a misread), not a timing slip
  if (prev && next && prev === next) return null;
  if (prev && prev !== ref && prev === mine) return 'late';
  if (next && next !== ref && next === mine) return 'early';
  return null;
}

/**
 * Like `armSlipTiming`, but returns `null` when count `i` is part of a multi-count consecutive run
 * of the same off arm slip (including across bar boundaries: count 8 -> next bar count 1).
 */
export function singleCountArmTiming(sheet: KcSheetV1, i: number, member: string, side: ArmSide): SlipTiming | null {
  const cnt = sheet.counts[i];
  const cell = cnt?.cells[member];
  const mine = cellArmShape(cell, side);
  const ref = cellArmRef(cell, side);
  if (!cnt || cnt.phase || !mine || !ref || cellArmRel(cell, side) !== 'off') return null;
  const sameRun = (j: number): boolean => {
    const c = sheet.counts[j];
    if (!c || c.phase || !isAdjacentCount(cnt, c)) return false;
    const nc = c.cells[member];
    return cellArmRel(nc, side) === 'off' && cellArmShape(nc, side) === mine && cellArmRef(nc, side) === ref;
  };
  if (sameRun(i - 1) || sameRun(i + 1)) return null;
  return armSlipTiming(sheet, i, member, side);
}

/**
 * Whether strictly more than half of a habit's occurrences (`at`..`to`) are single-count timing
 * candidates (`'late'` or `'early'`). Used by `MemberReport` summary wording.
 */
export function habitMajorityTiming(
  sheet: KcSheetV1,
  member: string,
  side: ArmSide,
  at: readonly number[],
  to?: readonly number[],
): boolean {
  if (at.length === 0) return false;
  let hits = 0;
  for (let k = 0; k < at.length; k++) {
    const single = to ? to[k] === at[k] : true;
    if (single && singleCountArmTiming(sheet, at[k]!, member, side) !== null) {
      hits++;
    }
  }
  return hits * 2 > at.length;
}

/** Timing candidate for a `Fix` run: only non-near single-count runs (`from === to`) qualify. */
export function fixTiming(sheet: KcSheetV1, fix: Fix): SlipTiming | null {
  if (fix.near || fix.from !== fix.to) return null;
  return singleCountArmTiming(sheet, fix.from, fix.member, fix.side);
}

export type MergedFix = Fix & { members: string[]; timing: SlipTiming | null };

/**
 * Merges fixes that represent the exact same slip at the same counts and with the same timing
 * state into one item ("1·2번"), never combining members whose timing state differs.
 */
export function mergeFixes(sheet: KcSheetV1, fixes: readonly Fix[]): MergedFix[] {
  const out = new Map<string, MergedFix>();
  for (const f of fixes) {
    const timing = fixTiming(sheet, f);
    const key = `${f.from}|${f.to}|${f.side}|${f.ref}|${f.mine}|${f.near}|${timing ?? ''}`;
    const hit = out.get(key);
    if (hit) hit.members.push(f.member);
    else out.set(key, { ...f, members: [f.member], timing });
  }
  return [...out.values()];
}

/**
 * Whether every `'off'` arm of `member` at sheet count `i` is a one-count timing slip (previous or
 * next count's part shape). Returns `'late'` or `'early'` when at least one arm is `'off'` and no
 * `'off'` arm is a plain wrong shape; returns `null` otherwise.
 */
export function cellTimingSlip(sheet: KcSheetV1, i: number, member: string): SlipTiming | null {
  const cnt = sheet.counts[i];
  const cell = cnt?.cells[member];
  if (!cnt || cnt.phase || !cell) return null;
  const offL = cell.relL === 'off';
  const offR = cell.relR === 'off';
  if (!offL && !offR) return null;
  const tL = offL ? singleCountArmTiming(sheet, i, member, 'L') : null;
  const tR = offR ? singleCountArmTiming(sheet, i, member, 'R') : null;
  if (offL && !tL) return null;
  if (offR && !tR) return null;
  return tL ?? tR;
}

/** The timing more than half of these slips share, or null (a tie is no answer). */
function majorityTiming(ts: (SlipTiming | null)[]): SlipTiming | null {
  if (!ts.length) return null;
  for (const v of ['late', 'early'] as const) if (ts.filter((x) => x === v).length * 2 > ts.length) return v;
  return null;
}

function memberPartSet(sheet: KcSheetV1, bar: number, anchorMembers: readonly string[]): Set<string> | null {
  const barParts = sheet.parts[String(bar)];
  if (!barParts?.parts.length) return null;
  for (const group of barParts.parts) {
    if (anchorMembers.some((m) => group.includes(m))) return new Set(group);
  }
  return null;
}

/**
 * Picks a graded member holding `targetShape` on `side` at `cnt`, nearest on screen by box centre
 * to `targetCentre`. Excludes `excludeMembers` and role-exempt members.
 */
function pickComparisonMember(
  sheet: KcSheetV1,
  cnt: SheetCount,
  side: ArmSide,
  targetShape: SheetShape,
  excludeMembers: Set<string>,
  targetCentre: [number, number] | null,
  preferredPart: Set<string> | null,
): string | null {
  const graded = gradedMembers(sheet);
  const candidates: {
    member: string;
    samePart: boolean;
    hasBox: boolean;
    dist: number;
    cleanBoth: boolean;
    isRef: boolean;
    order: number;
  }[] = [];

  graded.forEach((m, order) => {
    if (excludeMembers.has(m)) return;
    const cell = cnt.cells[m];
    if (!cell) return;
    if (cellArmRel(cell, side) !== 'match') return;
    if (cellArmShape(cell, side) !== targetShape) return;
    const ref = cellArmRef(cell, side);
    if (ref !== null && ref !== targetShape) return;

    const centre = boxCentre(cell.box);
    const hasBox = centre !== null;
    const dist =
      hasBox && targetCentre
        ? Math.hypot(centre[0] - targetCentre[0], centre[1] - targetCentre[1])
        : hasBox
          ? 0
          : Number.POSITIVE_INFINITY;
    const cleanBoth = cell.relL === 'match' && cell.relR === 'match';
    const samePart = preferredPart ? preferredPart.has(m) : true;
    candidates.push({
      member: m,
      samePart,
      hasBox,
      dist,
      cleanBoth,
      isRef: m === sheet.refMember,
      order,
    });
  });

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      Number(b.hasBox) - Number(a.hasBox) ||
      Number(b.samePart) - Number(a.samePart) ||
      (Math.abs(a.dist - b.dist) > 1e-9 ? a.dist - b.dist : 0) ||
      Number(b.isRef) - Number(a.isRef) ||
      Number(b.cleanBoth) - Number(a.cleanBoth) ||
      a.order - b.order,
  );
  return candidates[0].member;
}

function pickLegComparisonMember(
  sheet: KcSheetV1,
  cnt: SheetCount,
  targetLeg: SheetLeg,
  excludeMember: string,
  targetCentre: [number, number] | null,
  preferredPart: Set<string> | null,
): string | null {
  const graded = gradedMembers(sheet);
  const candidates: {
    member: string;
    samePart: boolean;
    hasBox: boolean;
    dist: number;
    isRef: boolean;
    order: number;
  }[] = [];

  graded.forEach((m, order) => {
    if (m === excludeMember) return;
    const cell = cnt.cells[m];
    if (!cell || cell.legGrade !== 'match' || cell.leg !== targetLeg) return;
    const centre = boxCentre(cell.box);
    const hasBox = centre !== null;
    const dist =
      hasBox && targetCentre
        ? Math.hypot(centre[0] - targetCentre[0], centre[1] - targetCentre[1])
        : hasBox
          ? 0
          : Number.POSITIVE_INFINITY;
    candidates.push({
      member: m,
      samePart: preferredPart ? preferredPart.has(m) : true,
      hasBox,
      dist,
      isRef: m === sheet.refMember,
      order,
    });
  });

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      Number(b.hasBox) - Number(a.hasBox) ||
      Number(b.samePart) - Number(a.samePart) ||
      a.dist - b.dist ||
      Number(b.isRef) - Number(a.isRef) ||
      a.order - b.order,
  );
  return candidates[0].member;
}

interface ArmSlipRecord {
  countIdx: number;
  count: number;
  t: number;
  member: string;
  side: ArmSide;
  from: SheetShape;
  to: SheetShape;
}

interface ArmSlipRun {
  bar: number;
  member: string;
  side: ArmSide;
  from: SheetShape;
  to: SheetShape;
  /** Indices into `sheet.counts` belonging to this consecutive run. */
  countIdxs: number[];
}

function collectArmRuns(sheet: KcSheetV1, targets: readonly string[]): ArmSlipRun[] {
  const runs: ArmSlipRun[] = [];
  for (const bar of barsOf(sheet)) {
    if (barPhase(sheet, bar.bar) !== null) continue;
    for (const member of targets) {
      for (const side of ['L', 'R'] as const) {
        let k = 0;
        while (k < bar.idx.length) {
          const i = bar.idx[k];
          const cnt = sheet.counts[i];
          const cell = cnt?.phase ? undefined : cnt?.cells[member];
          const rel = cellArmRel(cell, side);
          const from = cellArmShape(cell, side);
          const to = cellArmRef(cell, side);
          if (rel === 'off' && from && to) {
            const countIdxs = [i];
            let e = k;
            while (e + 1 < bar.idx.length) {
              const ni = bar.idx[e + 1];
              const ncnt = sheet.counts[ni];
              const prevCnt = sheet.counts[bar.idx[e]];
              if (!ncnt || ncnt.phase || ncnt.count !== prevCnt.count + 1) break;
              const ncell = ncnt.cells[member];
              if (
                cellArmRel(ncell, side) === 'off' &&
                cellArmShape(ncell, side) === from &&
                cellArmRef(ncell, side) === to
              ) {
                countIdxs.push(ni);
                e++;
              } else {
                break;
              }
            }
            runs.push({ bar: bar.bar, member, side, from, to, countIdxs });
            k = e + 1;
          } else {
            k++;
          }
        }
      }
    }
  }
  return runs;
}

/**
 * 8-counts (bars) to re-drill for the whole team, ranked by clear arm slips (`relL/relR === 'off'`)
 * weighted by distinct slipped members (ties broken by earlier bar).
 */
export function teamMoments(sheet: KcSheetV1, max = 3): TeamMoment[] {
  if (max <= 0) return [];
  const graded = gradedMembers(sheet);
  const memberRank = new Map(sheet.members.map((m, i) => [m, i]));
  const ranked: { moment: TeamMoment; weight: number }[] = [];

  for (const bar of barsOf(sheet)) {
    if (barPhase(sheet, bar.bar) !== null) continue;
    const slips: ArmSlipRecord[] = [];
    for (const countIdx of bar.idx) {
      const cnt = sheet.counts[countIdx];
      if (!cnt || cnt.phase) continue;
      for (const member of graded) {
        const cell = cnt.cells[member];
        if (!cell) continue;
        for (const side of ['L', 'R'] as const) {
          const rel = cellArmRel(cell, side);
          const from = cellArmShape(cell, side);
          const to = cellArmRef(cell, side);
          if (rel === 'off' && from && to) {
            slips.push({ countIdx, count: cnt.count, t: cnt.t, member, side, from, to });
          }
        }
      }
    }
    if (slips.length === 0) continue;

    const distinctMembers = [...new Set(slips.map((s) => s.member))].sort(
      (a, b) => (memberRank.get(a) ?? 0) - (memberRank.get(b) ?? 0),
    );
    const counts = [...new Set(slips.map((s) => s.count))].sort((a, b) => a - b);

    // Most common (side, from -> to) pair in this bar.
    const pairStats = new Map<
      string,
      { what: ArmSlipWhat; n: number; members: Set<string>; firstCount: number }
    >();
    for (const s of slips) {
      const key = `${s.side}|${s.from}|${s.to}`;
      const entry = pairStats.get(key) ?? {
        what: { side: s.side, from: s.from, to: s.to },
        n: 0,
        members: new Set<string>(),
        firstCount: s.count,
      };
      entry.n++;
      entry.members.add(s.member);
      if (s.count < entry.firstCount) entry.firstCount = s.count;
      pairStats.set(key, entry);
    }
    const topPair = [...pairStats.values()].sort(
      (a, b) => b.n - a.n || b.members.size - a.members.size || a.firstCount - b.firstCount,
    )[0]!;

    // Pick the main count: where `what` occurs most often (ties by total slips at that count, then earlier count).
    const byCountIdx = new Map<number, { count: number; t: number; whatHits: number; totalHits: number }>();
    for (const s of slips) {
      const stat = byCountIdx.get(s.countIdx) ?? { count: s.count, t: s.t, whatHits: 0, totalHits: 0 };
      stat.totalHits++;
      if (s.side === topPair.what.side && s.from === topPair.what.from && s.to === topPair.what.to) {
        stat.whatHits++;
      }
      byCountIdx.set(s.countIdx, stat);
    }
    const [mainIdx, mainStat] = [...byCountIdx.entries()].sort(
      (a, b) => b[1].whatHits - a[1].whatHits || b[1].totalHits - a[1].totalHits || a[1].count - b[1].count,
    )[0]!;

    const mainCnt = sheet.counts[mainIdx]!;
    const mainSlips = slips.filter((s) => s.countIdx === mainIdx);
    const whatSlips = mainSlips.filter(
      (s) => s.side === topPair.what.side && s.from === topPair.what.from && s.to === topPair.what.to,
    );
    const anchorSlips = whatSlips.length > 0 ? whatSlips : mainSlips;
    const anchorMembers = [...new Set(anchorSlips.map((s) => s.member))];
    const targetCentre = meanCentre(
      anchorMembers
        .map((m) => boxCentre(mainCnt.cells[m]?.box))
        .filter((c): c is [number, number] => c !== null),
    );
    const exclude = new Set(
      mainSlips.filter((s) => s.side === topPair.what.side).map((s) => s.member),
    );
    const partSet = memberPartSet(sheet, bar.bar, anchorMembers);
    const refMember = pickComparisonMember(
      sheet,
      mainCnt,
      topPair.what.side,
      topPair.what.to,
      exclude,
      targetCentre,
      partSet,
    );

    ranked.push({
      weight: slips.length * distinctMembers.length,
      moment: {
        bar: bar.bar,
        counts,
        members: distinctMembers,
        what: topPair.what,
        refMember,
        t: mainStat.t,
        mainCount: mainStat.count,
        instruction: armInstruction(topPair.what.side, topPair.what.to),
        timing: majorityTiming(
          slips
            .filter((s) => s.side === topPair.what.side && s.from === topPair.what.from && s.to === topPair.what.to)
            .map((s) => singleCountArmTiming(sheet, s.countIdx, s.member, s.side)),
        ),
      },
    });
  }

  ranked.sort((a, b) => b.weight - a.weight || a.moment.bar - b.moment.bar);
  return ranked.slice(0, max).map((r) => r.moment);
}

/**
 * Team-wide habits: the same `(intended part shape, wrong shape)` pair (side-agnostic)
 * made by >= 3 distinct graded members across >= 2 different 8-counts, max 3.
 */
export function teamHabits(sheet: KcSheetV1, max = 3): TeamHabit[] {
  if (max <= 0) return [];
  const memberRank = new Map(sheet.members.map((m, i) => [m, i]));
  const runs = collectArmRuns(sheet, gradedMembers(sheet));
  const byPair = new Map<
    string,
    { intended: SheetShape; instead: SheetShape; members: Set<string>; bars: Set<number>; n: number }
  >();

  for (const run of runs) {
    const key = `${run.to}|${run.from}`;
    const entry = byPair.get(key) ?? {
      intended: run.to,
      instead: run.from,
      members: new Set<string>(),
      bars: new Set<number>(),
      n: 0,
    };
    entry.members.add(run.member);
    entry.bars.add(run.bar);
    entry.n++;
    byPair.set(key, entry);
  }

  const habits: TeamHabit[] = [];
  for (const entry of byPair.values()) {
    if (entry.members.size < 3 || entry.bars.size < 2) continue;
    habits.push({
      intended: entry.intended,
      instead: entry.instead,
      members: [...entry.members].sort((a, b) => (memberRank.get(a) ?? 0) - (memberRank.get(b) ?? 0)),
      bars: [...entry.bars].sort((a, b) => a - b),
      n: entry.n,
    });
  }

  habits.sort(
    (a, b) =>
      b.members.length - a.members.length ||
      b.bars.length - a.bars.length ||
      b.n - a.n ||
      a.bars[0] - b.bars[0],
  );
  return habits.slice(0, max);
}

/**
 * Per-member coaching habits:
 * - Recurring arm pairs across >= 2 different 8-counts (consecutive equal counts in one bar count once),
 *   padded with one-off clear slips only when fewer than `max` recurring habits exist.
 * - Optional recurring coarse leg slips (`legGrade === 'off'`, >= 2 bars) and recurring formation slips (>= 2 bars).
 */
export function memberHabits(sheet: KcSheetV1, member: string, max = 3): MemberHabitsResult {
  if (!sheet.members.includes(member) || isRoleExemptMember(sheet, member)) {
    return { arms: [] };
  }

  const runs = collectArmRuns(sheet, [member]);
  const byKey = new Map<
    string,
    { side: ArmSide; from: SheetShape; to: SheetShape; runs: ArmSlipRun[]; bars: Set<number> }
  >();
  for (const run of runs) {
    const key = `${run.side}|${run.to}|${run.from}`;
    const entry = byKey.get(key) ?? {
      side: run.side,
      from: run.from,
      to: run.to,
      runs: [],
      bars: new Set<number>(),
    };
    entry.runs.push(run);
    entry.bars.add(run.bar);
    byKey.set(key, entry);
  }

  const built: { item: MemberArmHabit; totalCounts: number }[] = [];
  for (const entry of byKey.values()) {
    const bars = [...entry.bars].sort((a, b) => a - b);
    const spots = entry.runs.map((r) => {
      const c = sheet.counts[r.countIdxs[0]]!;
      return { t: c.t, bar: c.bar, count: c.count };
    });

    // Pick an example count that has a comparison teammate and visible member box when possible.
    let bestIdx = entry.runs[0]!.countIdxs[0]!;
    let bestRef: string | null = null;
    let bestScore = -1;
    const exclude = new Set([member]);
    for (const run of entry.runs) {
      for (const idx of run.countIdxs) {
        const cnt = sheet.counts[idx]!;
        const selfCentre = boxCentre(cnt.cells[member]?.box);
        const partSet = memberPartSet(sheet, cnt.bar, [member]);
        const ref = pickComparisonMember(sheet, cnt, entry.side, entry.to, exclude, selfCentre, partSet);
        const quality = (ref !== null ? 2 : 0) + (selfCentre !== null ? 1 : 0);
        if (quality > bestScore) {
          bestScore = quality;
          bestIdx = idx;
          bestRef = ref;
          if (quality === 3) break;
        }
      }
      if (bestScore === 3) break;
    }

    const exCnt = sheet.counts[bestIdx]!;
    const totalCounts = entry.runs.reduce((acc, r) => acc + r.countIdxs.length, 0);
    built.push({
      totalCounts,
      item: {
        recurring: bars.length >= 2,
        side: entry.side,
        from: entry.from,
        to: entry.to,
        bars,
        times: entry.runs.length,
        example: {
          t: exCnt.t,
          bar: exCnt.bar,
          count: exCnt.count,
          side: entry.side,
        },
        spots,
        refMember: bestRef,
        instruction: armInstruction(entry.side, entry.to),
        timing: majorityTiming(
          entry.runs.map((r) => (r.countIdxs.length === 1 ? singleCountArmTiming(sheet, r.countIdxs[0]!, member, entry.side) : null)),
        ),
      },
    });
  }

  const recurring = built
    .filter((b) => b.item.recurring)
    .sort(
      (a, b) =>
        b.item.bars.length - a.item.bars.length ||
        b.item.times - a.item.times ||
        b.totalCounts - a.totalCounts ||
        a.item.example.t - b.item.example.t,
    );
  const oneOff = built
    .filter((b) => !b.item.recurring)
    .sort(
      (a, b) =>
        b.item.times - a.item.times ||
        b.totalCounts - a.totalCounts ||
        a.item.example.t - b.item.example.t,
    );

  const limit = Math.max(0, max);
  const arms =
    recurring.length >= limit
      ? recurring.slice(0, limit).map((b) => b.item)
      : [...recurring, ...oneOff.slice(0, limit - recurring.length)].map((b) => b.item);

  // Optional recurring leg slips (`legGrade === 'off'`, >= 2 bars).
  const legByKey = new Map<
    string,
    { from: SheetLeg; to: SheetLeg; bars: Set<number>; runs: number[][] }
  >();
  for (const bar of barsOf(sheet)) {
    if (barPhase(sheet, bar.bar) !== null) continue;
    let k = 0;
    while (k < bar.idx.length) {
      const i = bar.idx[k];
      const cnt = sheet.counts[i];
      const cell = cnt?.phase ? undefined : cnt?.cells[member];
      if (cell?.legGrade === 'off' && cell.leg && cell.refLeg) {
        const from = cell.leg;
        const to = cell.refLeg;
        const idxs = [i];
        let e = k;
        while (e + 1 < bar.idx.length) {
          const ni = bar.idx[e + 1];
          const ncnt = sheet.counts[ni];
          const prevCnt = sheet.counts[bar.idx[e]];
          if (!ncnt || ncnt.phase || ncnt.count !== prevCnt.count + 1) break;
          const ncell = ncnt.cells[member];
          if (ncell?.legGrade === 'off' && ncell.leg === from && ncell.refLeg === to) {
            idxs.push(ni);
            e++;
          } else {
            break;
          }
        }
        const key = `${to}|${from}`;
        const entry = legByKey.get(key) ?? { from, to, bars: new Set<number>(), runs: [] };
        entry.bars.add(bar.bar);
        entry.runs.push(idxs);
        legByKey.set(key, entry);
        k = e + 1;
      } else {
        k++;
      }
    }
  }

  const legs: MemberLegHabit[] = [];
  for (const entry of legByKey.values()) {
    if (entry.bars.size < 2) continue;
    const bars = [...entry.bars].sort((a, b) => a - b);
    let bestIdx = entry.runs[0]![0]!;
    let bestRef: string | null = null;
    let bestQuality = -1;
    for (const run of entry.runs) {
      for (const idx of run) {
        const cnt = sheet.counts[idx]!;
        const selfCentre = boxCentre(cnt.cells[member]?.box);
        const partSet = memberPartSet(sheet, cnt.bar, [member]);
        const ref = pickLegComparisonMember(sheet, cnt, entry.to, member, selfCentre, partSet);
        const q = (ref !== null ? 2 : 0) + (selfCentre !== null ? 1 : 0);
        if (q > bestQuality) {
          bestQuality = q;
          bestIdx = idx;
          bestRef = ref;
          if (q === 3) break;
        }
      }
      if (bestQuality === 3) break;
    }
    const exCnt = sheet.counts[bestIdx]!;
    legs.push({
      from: entry.from,
      to: entry.to,
      bars,
      times: entry.runs.length,
      example: { t: exCnt.t, bar: exCnt.bar, count: exCnt.count },
      refMember: bestRef,
      text: legSlipText(entry.to, entry.from),
    });
  }
  legs.sort((a, b) => b.bars.length - a.bars.length || b.times - a.times || a.example.t - b.example.t);

  // Optional recurring formation slip (named in `worstOffender` across >= 2 non-phase bars).
  const formSlips = memberSlips(sheet, member).filter((s) => barPhase(sheet, s.bar) === null);
  const result: MemberHabitsResult = { arms };
  if (legs.length > 0) result.legs = legs;
  if (formSlips.length >= 2) {
    const bars = formSlips.map((s) => s.bar);
    result.formation = {
      bars,
      count: formSlips.length,
      text: `자리: ${formSlips.length}개 8카운트에서 어긋났어요 (${formSlips[0]!.short} 등)`,
      slips: formSlips,
    };
  }
  return result;
}

/**
 * One positive line for a member: best 8-count (highest share of `match` among judged, >= 6 judged arm-cells
 * and >= 75% of the bar's arm-cells judged so bars with many unsure arms are not praised) and/or most
 * consistent arm shape. Returns `null` when role-exempt or no positive evidence exists.
 */
export function memberDoneWell(sheet: KcSheetV1, member: string): MemberDoneWell | null {
  if (!sheet.members.includes(member) || isRoleExemptMember(sheet, member)) return null;

  let bestBar: MemberDoneWell['bestBar'] = null;
  let bestBarOff = Number.POSITIVE_INFINITY;
  let bestBarFull = false;
  const shapeStats = new Map<SheetShape, { judged: number; match: number; off: number }>();

  for (const bar of barsOf(sheet)) {
    if (barPhase(sheet, bar.bar) !== null) continue;
    let judged = 0;
    let match = 0;
    let off = 0;
    let totalArms = 0;
    for (const i of bar.idx) {
      const cnt = sheet.counts[i];
      if (!cnt || cnt.phase) continue;
      totalArms += 2;
      const cell = cnt.cells[member];
      if (!cell) continue;
      for (const side of ['L', 'R'] as const) {
        const rel = cellArmRel(cell, side);
        if (!rel) continue;
        judged++;
        if (rel === 'match') match++;
        if (rel === 'off') off++;

        const ref = cellArmRef(cell, side);
        if (ref && ref !== 'moving') {
          const st = shapeStats.get(ref) ?? { judged: 0, match: 0, off: 0 };
          st.judged++;
          if (rel === 'match') st.match++;
          if (rel === 'off') st.off++;
          shapeStats.set(ref, st);
        }
      }
    }
    if (judged >= 6 && totalArms > 0 && judged / totalArms >= 0.75 - 1e-9 && match > 0) {
      const share = match / judged;
      const better =
        !bestBar ||
        share > bestBar.share + 1e-9 ||
        (Math.abs(share - bestBar.share) <= 1e-9 &&
          (off < bestBarOff || (off === bestBarOff && judged > bestBar.judged)));
      if (better) {
        bestBar = { bar: bar.bar, match, judged, share };
        bestBarOff = off;
        bestBarFull = judged === totalArms;
      }
    }
  }

  let bestShape: MemberDoneWell['bestShape'] = null;
  let bestShapeOff = Number.POSITIVE_INFINITY;
  for (const [shape, st] of shapeStats.entries()) {
    if (st.judged < 4 || st.match === 0) continue;
    const share = st.match / st.judged;
    if (share < 0.75) continue;
    const better =
      !bestShape ||
      share > bestShape.share + 1e-9 ||
      (Math.abs(share - bestShape.share) <= 1e-9 &&
        (st.off < bestShapeOff || (st.off === bestShapeOff && st.match > bestShape.match)));
    if (better) {
      bestShape = { shape, match: st.match, judged: st.judged, share };
      bestShapeOff = st.off;
    }
  }

  if (!bestBar && !bestShape) return null;

  let text: string;
  if (bestBar && bestShape) {
    const pct = Math.round(bestBar.share * 100);
    text =
      bestBar.share >= 0.999
        ? bestBarFull
          ? `${bestBar.bar}번째 8카운트를 깔끔하게 맞췄고, '${shapeKo(bestShape.shape)}' 동작이 특히 안정적이에요.`
          : `${bestBar.bar}번째 8카운트에서 판정된 동작을 모두 맞췄고, '${shapeKo(bestShape.shape)}' 동작이 특히 안정적이에요.`
        : `${bestBar.bar}번째 8카운트가 가장 잘 맞았고(${pct}%), '${shapeKo(bestShape.shape)}' 동작이 안정적이에요.`;
  } else if (bestBar) {
    const pct = Math.round(bestBar.share * 100);
    text =
      bestBar.share >= 0.999
        ? bestBarFull
          ? `${bestBar.bar}번째 8카운트를 끝까지 정확하게 맞췄어요.`
          : `${bestBar.bar}번째 8카운트에서 판정된 동작을 모두 맞췄어요.`
        : `${bestBar.bar}번째 8카운트가 가장 잘 맞았어요 (${pct}%).`;
  } else {
    text = `'${shapeKo(bestShape!.shape)}' 동작이 가장 안정적이에요 (${bestShape!.match}/${bestShape!.judged}).`;
  }

  return { text, bestBar, bestShape };
}
