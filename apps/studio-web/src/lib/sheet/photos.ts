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

/**
 * Whose photo shows the move of a part in this 8-count: the member who matches the part on the most counts
 * (the sheet's reference member wins ties), so one person carries the row and the photos read as one dancer.
 */
export function exemplarOfBar(sheet: KcSheetV1, bar: Bar, members: string[]): string | null {
  let best: string | null = null;
  let bestScore = -1;
  for (const m of members) {
    let ok = 0;
    for (const i of bar.idx) if (cellMark(sheet.counts[i].cells[m]) === 'ok') ok++;
    const score = ok * 2 + (m === sheet.refMember ? 1 : 0);
    if (score > bestScore) {
      best = m;
      bestScore = score;
    }
  }
  return best;
}

/** For one count: the bar's exemplar if they match there, else another member of the part who does, else the exemplar. */
export function exemplarAt(sheet: KcSheetV1, countIdx: number, members: string[], barExemplar: string | null): string | null {
  const cells = sheet.counts[countIdx]?.cells ?? {};
  if (barExemplar && cellMark(cells[barExemplar]) === 'ok') return barExemplar;
  return members.find((m) => cellMark(cells[m]) === 'ok') ?? barExemplar;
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
