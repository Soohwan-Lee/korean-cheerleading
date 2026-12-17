import type { KcSheetV1, SheetCell } from '@kc/shared-domain';
import type { CropsManifest } from './overlay.ts';
import { instruction } from './grade.ts';
import { cellMark, shapeKo, type Bar, type CellMark } from './shapes.ts';

/**
 * Real photos instead of drawn figures: every member, cut out of the video at each count of an 8-count, comes in one
 * sprite per 8-count (`crops/bar-<n>.jpg`, rows = members, columns = counts). These helpers pick which photo shows
 * the move (the exemplar) and where a photo sits in its sprite.
 */

/** CSS that shows one sprite cell scaled to the element (any size, 3:5 cells). `null` when there is no photo. */
export function spriteStyle(manifest: CropsManifest | null, clipId: string, bar: number, member: string, count: number): Record<string, string> | null {
  if (!manifest) return null;
  const b = manifest.bars[String(bar)];
  if (!b) return null;
  const row = manifest.rows.indexOf(member);
  const col = count - 1;
  if (row < 0 || col < 0 || col >= manifest.cols) return null;
  if (b.empty.some(([r, c]) => r === row && c === col)) return null;
  const rows = manifest.rows.length;
  const cols = manifest.cols;
  return {
    backgroundImage: `url(/api/library/${encodeURIComponent(clipId)}/crops/${bar})`,
    backgroundSize: `${cols * 100}% ${rows * 100}%`,
    backgroundPosition: `${cols > 1 ? (col / (cols - 1)) * 100 : 0}% ${rows > 1 ? (row / (rows - 1)) * 100 : 0}%`,
  };
}

/** True when the cell has at least one judged matching arm and no slip/unsure/unseen mark. */
export function isJudgedMatch(c: SheetCell | undefined): boolean {
  return cellMark(c) === 'ok' && (c?.relL === 'match' || c?.relR === 'match');
}

/**
 * Whose photo shows the move of a part in this 8-count: the member who matches the part on the most counts
 * (the sheet's reference member wins ties), so one person carries the row and the photos read as one dancer.
 * Returns `null` when nobody matched any count in this bar.
 */
export function exemplarOfBar(sheet: KcSheetV1, bar: Bar, members: string[]): string | null {
  let best: string | null = null;
  let bestOk = 0;
  let bestScore = -1;
  for (const m of members) {
    let ok = 0;
    for (const i of bar.idx) if (isJudgedMatch(sheet.counts[i]?.cells[m])) ok++;
    if (ok === 0) continue;
    const score = ok * 2 + (m === sheet.refMember ? 1 : 0);
    if (score > bestScore) {
      best = m;
      bestOk = ok;
      bestScore = score;
    }
  }
  return bestOk > 0 ? best : null;
}

/** For one count: the bar's exemplar if they match there, else another member of the part who does, else `null`. */
export function exemplarAt(sheet: KcSheetV1, countIdx: number, members: string[], barExemplar: string | null): string | null {
  const cells = sheet.counts[countIdx]?.cells ?? {};
  if (barExemplar && isJudgedMatch(cells[barExemplar])) return barExemplar;
  return members.find((m) => isJudgedMatch(cells[m])) ?? null;
}

/** What the part does at this count, short: "T / 손허리", or one shape when both arms agree. */
export function moveName(c: SheetCell | undefined): string {
  const L = c?.refL ?? c?.L ?? null;
  const R = c?.refR ?? c?.R ?? null;
  if (!L && !R) return '';
  if (L === 'moving' && R === 'moving') return '움직이는 중';
  if (L === R) return `양팔 ${shapeKo(L)}`;
  return `${shapeKo(L)} / ${shapeKo(R)}`;
}

/** The part's reference move name at one count, without falling back to an unmatched member's own arms. */
export function refMoveName(cells: Record<string, SheetCell | undefined>, members: string[]): string {
  let refL: SheetCell['refL'] = null;
  let refR: SheetCell['refR'] = null;
  for (const m of members) {
    const c = cells[m];
    if (!c) continue;
    if (!refL && c.refL) refL = c.refL;
    if (!refR && c.refR) refR = c.refR;
    if (refL && refR) break;
  }
  if (!refL && !refR) return '';
  if (refL === refR) return `양팔 ${shapeKo(refL)}`;
  return `${shapeKo(refL)} / ${shapeKo(refR)}`;
}

export interface BarMemberPartition {
  /** Members with at least one off or near count in this 8-count (shown as photo rows). */
  rows: string[];
  /** Members with no off/near counts and at least one judged matching count. */
  clean: string[];
  /** Members unseen on every count of this 8-count. */
  unseen: string[];
}

/** Partition a part's members in one 8-count into rows (slips), clean (judged matches), and unseen-all. */
export function partitionBarMembers(sheet: KcSheetV1, bar: Bar, members: string[]): BarMemberPartition {
  const rows: string[] = [];
  const clean: string[] = [];
  const unseen: string[] = [];
  for (const m of members) {
    const cells = bar.idx.map((i) => sheet.counts[i]?.cells[m]);
    const marks = cells.map((c) => cellMark(c));
    if (marks.some((mk) => mk === 'off' || mk === 'near')) {
      rows.push(m);
    } else if (bar.idx.length > 0 && marks.every((mk) => mk === 'unseen')) {
      unseen.push(m);
    } else if (cells.some((c) => isJudgedMatch(c))) {
      clean.push(m);
    }
  }
  return { rows, clean, unseen };
}

export interface ModelCell {
  /** Index into `sheet.counts`. */
  countIdx: number;
  /** Matching member whose photo shows the move, or `null` when nobody matched (empty cell). */
  member: string | null;
  /** Small cell label (e.g. `"2번"`) when this cell shows a different member than the row's primary exemplar. */
  badge: string | null;
  /** Move name shown under the cell, preserved even when `member` is `null`. */
  name: string;
}

export interface ModelRow {
  /** Primary exemplar carrying this row, or `null` when nobody matched any count in the bar. */
  exemplar: string | null;
  /** Row sub-label under "이렇게": `"1번 사진"`, `"주로 1번"`, or `null` when there is no exemplar. */
  label: string | null;
  cells: ModelCell[];
}

/** Build the model ("이렇게") row for one part in an 8-count. */
export function modelRowOfBar(sheet: KcSheetV1, bar: Bar, members: string[]): ModelRow {
  const exemplar = exemplarOfBar(sheet, bar, members);
  let hasOther = false;
  const cells: ModelCell[] = bar.idx.map((countIdx) => {
    const c = sheet.counts[countIdx];
    const member = exemplarAt(sheet, countIdx, members, exemplar);
    const badge = member && exemplar && member !== exemplar ? `${member}번` : null;
    if (badge) hasOther = true;
    const name = member ? moveName(c?.cells[member]) : refMoveName(c?.cells ?? {}, members);
    return { countIdx, member, badge, name };
  });
  const label = exemplar ? (hasOther ? `주로 ${exemplar}번` : `${exemplar}번 사진`) : null;
  return { exemplar, label, cells };
}

export interface CellNote {
  mark: CellMark;
  /** One line under the photo: what to change ("왼팔 T로"), or nothing when it matches. */
  text: string;
}

/** The line under a member's photo. Only a slip gets words; a match stays quiet. */
export function cellNote(c: SheetCell | undefined): CellNote {
  const mark = cellMark(c);
  if (mark === 'unseen') return { mark, text: '안 보임' };
  if (mark === 'off' || mark === 'near') {
    const parts = (['L', 'R'] as const)
      .filter((side) => {
        const r = side === 'L' ? c?.relL : c?.relR;
        return r === 'off' || r === 'near';
      })
      .map((side) => `${side === 'L' ? '왼팔' : '오른팔'} ${instruction(side === 'L' ? c?.refL : c?.refR)}`);
    return { mark, text: parts.join(', ') };
  }
  if (mark === 'unsure') return { mark, text: c?.L === 'moving' || c?.R === 'moving' ? '움직이는 중' : '' };
  return { mark, text: '' };
}

/** The first 8-count with all eight counts: a half 8-count at the start of a window is not where to begin. */
export function firstFullBar(bars: Bar[]): Bar | undefined {
  return bars.find((b) => b.idx.length >= 8) ?? bars[0];
}
