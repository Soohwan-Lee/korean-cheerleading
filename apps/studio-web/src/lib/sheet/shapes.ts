import { gradedMembers, isRoleExemptMember, type KcSheetV1, type SheetCell, type SheetCount, type SheetCountPhase, type SheetLeg, type SheetShape } from '@kc/shared-domain';
import { symmetrize } from './grade.ts';
import { waveBarNote, waveOf } from './wave.ts';

/** Korean names of the arm shapes, as a coach would say them. */
export const SHAPE_KO: Record<string, string> = {
  up: '위로',
  'high diagonal out': '위 대각',
  'T side': 'T',
  'low diagonal out': '아래 대각',
  down: '아래',
  'front high': '앞 위',
  front: '앞',
  'front low': '앞 아래',
  'across high': '반대 위',
  across: '반대 옆',
  'across low': '반대 아래',
  'hand on hip': '손허리',
  'hand on opposite shoulder': '반대 어깨',
  'hand at neck': '목 옆',
  'hand beside own ear / back of head': '귀 옆',
  'hand beside opposite ear / back of head': '반대 귀 옆',
  'over face': '얼굴 앞',
  'fist at chest': '가슴 주먹',
  moving: '이동 중',
};

export const shapeKo = (s: SheetShape | null | undefined) => (s ? (SHAPE_KO[s] ?? s) : '-');

/** Korean names of the coarse leg classes, for the part top row and member report. */
export const LEG_KO: Record<string, string> = {
  stand: '서기',
  kneel: '무릎 꿇기',
  squat: '앉기',
  lunge: '런지',
  'heel kick L': '왼발 차기',
  'heel kick R': '오른발 차기',
  jump: '점프',
};

export const legKo = (leg: SheetLeg | null | undefined): string => (leg ? (LEG_KO[leg] ?? '') : '');

const LEG_REF_CLAUSE: Record<string, string> = {
  stand: '다들 서 있는데',
  kneel: '다들 무릎 꿇는데',
  squat: '다들 앉는데',
  lunge: '다들 런지하는데',
  jump: '다들 점프하는데',
  'heel kick L': '왼발 차기인데',
  'heel kick R': '오른발 차기인데',
};

const LEG_MINE_CLAUSE: Record<string, string> = {
  stand: '서 있어요',
  kneel: '무릎 꿇고 있어요',
  squat: '앉아 있어요',
  lunge: '런지하고 있어요',
  jump: '점프했어요',
  'heel kick L': '왼발을 찼어요',
  'heel kick R': '오른발을 찼어요',
};

/** One short Korean line describing a coarse leg slip against the part majority. */
export function legSlipText(refLeg: SheetLeg | null | undefined, mine: SheetLeg | null | undefined): string {
  if (!refLeg || !mine) return '';
  const refClause = LEG_REF_CLAUSE[refLeg];
  const mineClause = LEG_MINE_CLAUSE[mine];
  if (refClause && mineClause) return `다리: ${refClause} ${mineClause}`;
  const r = legKo(refLeg);
  const m = legKo(mine);
  return r && m ? `다리: ${r}인데 ${m}` : '';
}

/** Straight arms: [elevation deg, heading deg] (0 = out to the side, 90 = to the front, 180 = across the body). */
const STRAIGHT: Record<string, [number, number]> = {
  up: [90, 0],
  'high diagonal out': [45, 0],
  'T side': [0, 0],
  'low diagonal out': [-45, 0],
  down: [-90, 0],
  'front high': [45, 90],
  front: [0, 90],
  'front low': [-45, 90],
  'across high': [45, 180],
  across: [0, 180],
  'across low': [-45, 180],
};

/** Folded arms: shoulder -> elbow -> hand offsets, x pointing away from the body (mirrored for the other arm). */
const FOLD: Record<string, [[number, number], [number, number]]> = {
  'hand on hip': [[8, 10], [-8, 6]],
  'hand on opposite shoulder': [[1, 10], [-17, -9]],
  'hand at neck': [[8, 4], [-12, -9]],
  'hand beside own ear / back of head': [[9, -5], [-8, -8]],
  'hand beside opposite ear / back of head': [[3, -10], [-16, -1]],
  'over face': [[6, 3], [-10, -10]],
  'fist at chest': [[7, 9], [-9, -4]],
};

/** Pictogram geometry (60x56 box): body centre line, shoulder joints, arm length (folded arms scale with it). */
export const FIG = { cx: 30, shoulderX: 8, shoulderY: 22, arm: 19 } as const;

/**
 * SVG path data of one arm in the 60x56 pictogram (front view). "L" is the dancer's left arm, which the viewer
 * sees on the right. Returns the line path and, for arms pointing at the camera, the hand dot.
 */
export function armPath(shape: SheetShape | null, side: 'L' | 'R'): { d: string; dot?: [number, number] } | null {
  if (!shape || shape === 'moving') return null;
  const s = side === 'L' ? 1 : -1;
  const sx = FIG.cx + s * FIG.shoulderX;
  const sy = FIG.shoulderY;
  const len = FIG.arm;
  const st = STRAIGHT[shape];
  if (st) {
    const r = (st[0] * Math.PI) / 180;
    let dx = Math.cos(r) * len;
    const dy = -Math.sin(r) * len;
    if (st[1] === 90) {
      dx *= 0.35;
      const end: [number, number] = [sx + s * dx, sy + dy];
      return { d: `M${sx} ${sy} L${end[0].toFixed(1)} ${end[1].toFixed(1)}`, dot: end };
    }
    if (st[1] === 180) dx = -dx * 0.9;
    return { d: `M${sx} ${sy} l${(s * dx).toFixed(1)} ${dy.toFixed(1)}` };
  }
  const f = FOLD[shape];
  if (!f) return null;
  const k = len / 16;
  const n = (v: number) => (v * k).toFixed(1);
  // a folded arm ends in a hand placed somewhere (hip, chest, ear): the dot shows where, so it never reads as an arrow
  const hand: [number, number] = [+(sx + s * (f[0][0] + f[1][0]) * k).toFixed(1), +(sy + (f[0][1] + f[1][1]) * k).toFixed(1)];
  return { d: `M${sx} ${sy} l${n(s * f[0][0])} ${n(f[0][1])} l${n(s * f[1][0])} ${n(f[1][1])}`, dot: hand };
}

/** unseen: the member was not found in the frame at this count (no box), so nothing is judged or drawn */
export type CellMark = 'off' | 'near' | 'unsure' | 'unseen' | 'ok';

/** How a cell is marked: off (differs from the member's part), near (one grid step or a camera look-alike), unsure (not judged). */
export function cellMark(c: SheetCell | undefined): CellMark {
  if (!c || !c.box) return 'unseen';
  const rel = [c.relL, c.relR];
  if (rel.includes('off')) return 'off';
  if (rel.includes('near')) return 'near';
  const held = (x: SheetShape | null) => x !== null && x !== 'moving';
  if ((held(c.L) && !c.relL) || (held(c.R) && !c.relR) || c.L === 'moving' || c.R === 'moving') return 'unsure';
  return 'ok';
}

export interface Bar {
  bar: number;
  /** indices into sheet.counts */
  idx: number[];
}

export function barsOf(sheet: KcSheetV1): Bar[] {
  const out: Bar[] = [];
  sheet.counts.forEach((c, i) => {
    const last = out[out.length - 1];
    if (last && last.bar === c.bar) last.idx.push(i);
    else out.push({ bar: c.bar, idx: [i] });
  });
  return out;
}

export interface Fix {
  member: string;
  side: 'L' | 'R';
  /** first and last count index (into sheet.counts) of the run */
  from: number;
  to: number;
  mine: SheetShape | null;
  ref: SheetShape | null;
  near: boolean;
}

/** Runs of counts in one bar where a member's arm differs from their part, longest and clearest first. */
export function fixesInBar(sheet: KcSheetV1, bar: Bar): Fix[] {
  const fixes: Fix[] = [];
  for (const m of gradedMembers(sheet)) {
    for (const side of ['L', 'R'] as const) {
      const rel = (i: number) => (sheet.counts[i].phase ? null : (sheet.counts[i].cells[m]?.[side === 'L' ? 'relL' : 'relR'] ?? null));
      const mine = (i: number) => sheet.counts[i].cells[m]?.[side] ?? null;
      let k = 0;
      while (k < bar.idx.length) {
        const i = bar.idx[k];
        const r = rel(i);
        if (r === 'off' || r === 'near') {
          let e = k;
          while (e + 1 < bar.idx.length && rel(bar.idx[e + 1]) === r && mine(bar.idx[e + 1]) === mine(i)) e++;
          const c = sheet.counts[i].cells[m];
          fixes.push({
            member: m,
            side,
            from: i,
            to: bar.idx[e],
            mine: mine(i),
            ref: c ? (side === 'L' ? c.refL : c.refR) : null,
            near: r === 'near',
          });
          k = e + 1;
        } else k++;
      }
    }
  }
  return fixes.sort((a, b) => Number(a.near) - Number(b.near) || b.to - b.from - (a.to - a.from));
}

/** The graded members of a bar in display order: by part (largest first), then anyone not in a part. */
export function rowsOfBar(sheet: KcSheetV1, bar: number): { label: string | null; members: string[] }[] {
  const graded = gradedMembers(sheet);
  const p = sheet.parts[String(bar)];
  if (!p) return [{ label: null, members: graded }];
  const parts = p.parts.map((ms) => ms.filter((m) => !isRoleExemptMember(sheet, m))).filter((ms) => ms.length > 0);
  if (!parts.length) return [{ label: null, members: graded }];
  const seen = new Set(parts.flat());
  const rest = graded.filter((m) => !seen.has(m));
  const groups = parts.map((members, i) => ({ label: `파트 ${i + 1}`, members }));
  if (rest.length) groups.push({ label: '파트 밖', members: rest });
  return groups;
}

/** The shape a part mostly holds in this bar, e.g. "아래 대각 / 아래 대각". */
export function partGist(sheet: KcSheetV1, bar: Bar, members: string[]): string {
  const votes = new Map<string, number>();
  for (const i of bar.idx)
    for (const m of members) {
      const c = sheet.counts[i].cells[m];
      if (!c || !c.refL || !c.refR) continue;
      const key = `${shapeKo(c.refL)} / ${shapeKo(c.refR)}`;
      votes.set(key, (votes.get(key) ?? 0) + 1);
    }
  const top = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  if (!top.length) return '판단할 수 있는 칸이 적어요';
  const share = top[0][1] / [...votes.values()].reduce((a, b) => a + b, 0);
  return share > 0.6 ? `주로 ${top[0][0]}` : '여러 동작을 오가요';
}

export function barPhase(sheet: KcSheetV1, barNum: number): SheetCountPhase | null {
  const counts = sheet.counts.filter((c) => c.bar === barNum);
  if (!counts.length) return null;
  const ent = counts.filter((c) => c.phase === 'entrance').length;
  if (ent * 2 >= counts.length) return 'entrance';
  const ext = counts.filter((c) => c.phase === 'exit').length;
  if (ext * 2 >= counts.length) return 'exit';
  return null;
}

/** One sentence about how the squad is organised in this bar. */
export function barLead(sheet: KcSheetV1, bar: number): string {
  const ph = barPhase(sheet, bar);
  if (ph === 'entrance') return '단원들이 들어오는 구간이에요. 채점하지 않아요.';
  if (ph === 'exit') return '단원들이 나가는 구간이에요. 채점하지 않아요.';
  const w = waveOf(sheet, bar);
  if (w) return waveBarNote(w);
  const p = sheet.parts[String(bar)];
  if (!p) return '모두 같은 동작을 하는 8카운트예요.';
  const names = (ms: string[]) => `${ms.join('·')}번`;
  const sentences = p.relations.map((r, k) => {
    const a = p.parts[0];
    const b = p.parts[k + 1];
    if (r.kind === 'canon' && r.counts_later) {
      const n = Math.abs(r.counts_later);
      return r.counts_later > 0
        ? `${names(b)}이 ${names(a)}보다 ${n}카운트 늦게 같은 동작을 해요(캐논).`
        : `${names(b)}이 ${names(a)}보다 ${n}카운트 먼저 같은 동작을 해요(캐논).`;
    }
    if (r.kind === 'mirror') return `${names(b)}은 ${names(a)}과 좌우를 바꿔서 해요.`;
    return `${names(a)}과 ${names(b)}이 서로 다른 팔동작을 해요.`;
  });
  return `파트가 나뉘어요. ${sentences.join(' ')}`;
}

export const countAt = (sheet: KcSheetV1, t: number): number => {
  let lo = 0;
  let hi = sheet.counts.length - 1;
  if (hi < 0 || t < sheet.counts[0].t) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sheet.counts[mid].t <= t + 1e-3) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

export type { SheetCount };

/** Members left to right as they stand in the video (median horizontal centre of their boxes). */
export function stageOrder(sheet: KcSheetV1): string[] {
  const x = (m: string) => {
    const xs = sheet.counts.flatMap((c) => (c.cells[m]?.box ? [(c.cells[m].box![0] + c.cells[m].box![2]) / 2] : [])).sort((a, b) => a - b);
    return xs.length ? xs[Math.floor(xs.length / 2)] : 1;
  };
  return [...sheet.members].sort((a, b) => x(a) - x(b));
}

/** Arm-counts marked off in one bar, for one member or (null) everyone. */
export function offInBar(sheet: KcSheetV1, bar: Bar, member: string | null): number {
  if (member && isRoleExemptMember(sheet, member)) return 0;
  let n = 0;
  const targets = member ? [member] : gradedMembers(sheet);
  for (const i of bar.idx) {
    if (sheet.counts[i].phase) continue;
    for (const m of targets) {
      const c = sheet.counts[i].cells[m];
      n += Number(c?.relL === 'off') + Number(c?.relR === 'off');
    }
  }
  return n;
}

/** Where each member mostly stands in the frame: median box centre x and feet y, scaled to 0..1 across the squad. */
export function stagePositions(sheet: KcSheetV1): Record<string, [number, number]> {
  const med = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : 0.5);
  const raw: Record<string, [number, number]> = {};
  for (const m of sheet.members) {
    const boxes = sheet.counts.flatMap((c) => (c.cells[m]?.box ? [c.cells[m].box!] : []));
    raw[m] = [med(boxes.map((b) => (b[0] + b[2]) / 2)), med(boxes.map((b) => b[3]))];
  }
  const xs = Object.values(raw).map((p) => p[0]);
  const ys = Object.values(raw).map((p) => p[1]);
  const span = (v: number[]) => Math.max(1e-6, Math.max(...v) - Math.min(...v));
  const out: Record<string, [number, number]> = {};
  for (const m of sheet.members)
    out[m] = [(raw[m][0] - Math.min(...xs)) / span(xs), ys.length > 1 && span(ys) > 0.04 ? (raw[m][1] - Math.min(...ys)) / span(ys) : 0.5];
  // squads stand mirror-wise; snap graded members only so a role-exempt member at a line edge never breaks symmetry
  const graded = gradedMembers(sheet);
  if (graded.length >= 3) {
    const gxs = graded.map((m) => out[m][0]);
    const gMin = Math.min(...gxs);
    const gSpan = span(gxs);
    const gPos: Record<string, [number, number]> = {};
    for (const m of graded) gPos[m] = [(out[m][0] - gMin) / gSpan, out[m][1]];
    const sym = symmetrize(
      gPos,
      [...graded].sort((a, b) => gPos[a][0] - gPos[b][0]),
    );
    for (const m of graded) out[m] = [gMin + sym[m][0] * gSpan, sym[m][1]];
  }
  // keep neighbours far enough apart that their discs never overlap, then fit back into 0..1 (order is kept)
  const gap = Math.min(0.09, 1 / Math.max(1, sheet.members.length - 1));
  const byX = [...sheet.members].sort((a, b) => out[a][0] - out[b][0]);
  for (let i = 1; i < byX.length; i++) out[byX[i]][0] = Math.max(out[byX[i]][0], out[byX[i - 1]][0] + gap);
  const hi = Math.max(1, out[byX[byX.length - 1]]?.[0] ?? 1);
  for (const m of byX) out[m][0] /= hi;
  return out;
}
