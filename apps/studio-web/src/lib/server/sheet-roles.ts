import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseKcSheetV1, type KcSheetV1 } from '@kc/shared-domain';
import { clipDir, isValidClipId, mediaRoot } from './media.ts';

const LEGACY_MEMBER_RE = /^(?:[mM])?0*([1-9]\d*)$/;

export function posebenchRolesPath(): string {
  return path.join(mediaRoot(), 'posebench', 'roles.json');
}

function sortMemberIds(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort((a, b) => {
    const ad = /^\d+$/.test(a);
    const bd = /^\d+$/.test(b);
    if (ad && bd) return Number(a) - Number(b);
    if (ad !== bd) return ad ? -1 : 1;
    return a.localeCompare(b);
  });
}

function normalizeRoleId(raw: unknown): { id: string; legacy: boolean } | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
    return { id: String(raw), legacy: false };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const m = LEGACY_MEMBER_RE.exec(trimmed);
    if (!m) return null;
    const id = String(Number(m[1]));
    return { id, legacy: trimmed !== id };
  }
  return null;
}

/**
 * Safely read posebench `roleExempt` IDs for `windowId` from `$KC_MEDIA_ROOT/posebench/roles.json`.
 * Empty or malformed files warn and return `[]`; legacy IDs (`"m3"`, `"03"`) normalise to `"3"`.
 */
export async function readPosebenchRoleExempt(windowId: string, rolesFile?: string): Promise<string[]> {
  if (!windowId) return [];
  const file = rolesFile ?? posebenchRolesPath();
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    console.warn(`[sheet-roles] failed to read ${file}: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
  if (!text.trim()) {
    console.warn(`[sheet-roles] empty roles.json at ${file}; treating as no exemptions`);
    return [];
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    console.warn(`[sheet-roles] malformed roles.json at ${file}: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    console.warn(`[sheet-roles] ${file}: expected JSON object keyed by window id; treating as no exemptions`);
    return [];
  }
  const entry = (doc as Record<string, unknown>)[windowId];
  if (entry === undefined || entry === null) return [];
  if (typeof entry !== 'object' || Array.isArray(entry)) {
    console.warn(`[sheet-roles] ${file}[${windowId}]: expected object with roleExempt list`);
    return [];
  }
  const rawList = (entry as Record<string, unknown>).roleExempt ?? [];
  if (!Array.isArray(rawList)) {
    console.warn(`[sheet-roles] ${file}[${windowId}].roleExempt: expected list`);
    return [];
  }
  const ids: string[] = [];
  for (const item of rawList) {
    const norm = normalizeRoleId(item);
    if (!norm) {
      console.warn(`[sheet-roles] ${file}[${windowId}].roleExempt: ignoring invalid member id ${JSON.stringify(item)}`);
      continue;
    }
    if (norm.legacy) {
      console.warn(`[sheet-roles] ${file}[${windowId}].roleExempt: normalised legacy member id ${JSON.stringify(item)} -> ${JSON.stringify(norm.id)}`);
    }
    ids.push(norm.id);
  }
  return sortMemberIds(ids);
}

/**
 * Compare `sheet.roleExempt` with current `roles.json` exemptions for `sheet.window`.
 * When they differ, returns `stale: true` and applies any newly added exemptions in memory so
 * newly exempt members are not shown as graded while waiting for `sheet_export.py` to re-run.
 */
export function reconcileSheetWithRoles(
  sheet: KcSheetV1,
  expectedExempt: readonly string[],
): { sheet: KcSheetV1; stale: boolean } {
  const memberSet = new Set(sheet.members);
  const current = sortMemberIds(sheet.roleExempt ?? []);
  const expected = sortMemberIds(expectedExempt.filter((id) => memberSet.has(id)));
  const stale = current.length !== expected.length || current.some((id, i) => id !== expected[i]);
  if (!stale) return { sheet, stale: false };

  const expectedSet = new Set(expected);
  const nextSummary: KcSheetV1['summary'] = {};
  for (const [id, sm] of Object.entries(sheet.summary)) {
    if (!expectedSet.has(id)) nextSummary[id] = sm;
  }
  const nextCounts = sheet.counts.map((cnt) => {
    const cells: KcSheetV1['counts'][number]['cells'] = {};
    for (const [id, cell] of Object.entries(cnt.cells)) {
      if (expectedSet.has(id)) {
        cells[id] = {
          ...cell,
          refL: null,
          refR: null,
          relL: null,
          relR: null,
          ...(cell.refLeg !== undefined ? { refLeg: null } : {}),
          ...(cell.legGrade !== undefined ? { legGrade: 'none' } : {}),
        };
      } else {
        cells[id] = cell;
      }
    }
    return { ...cnt, cells };
  });

  const next: KcSheetV1 = {
    ...sheet,
    refMember: sheet.refMember && expectedSet.has(sheet.refMember) ? null : sheet.refMember,
    counts: nextCounts,
    summary: nextSummary,
  };
  if (expected.length > 0) {
    next.roleExempt = sheet.members.filter((id) => expectedSet.has(id));
  } else {
    delete next.roleExempt;
  }
  return { sheet: next, stale: true };
}

export interface LoadedClipSheet {
  sheet: KcSheetV1;
  rolesStale: boolean;
  expectedRoleExempt: string[];
}

/**
 * Load and validate `library/<clipId>/sheet.json` and check it against posebench `roles.json`.
 * Returns `null` when `sheet.json` does not exist; throws on parse errors.
 */
export async function loadClipSheet(clipId: string, rolesFile?: string): Promise<LoadedClipSheet | null> {
  if (!isValidClipId(clipId)) return null;
  let text: string;
  try {
    text = await readFile(path.join(clipDir(clipId), 'sheet.json'), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  const parsed = parseKcSheetV1(JSON.parse(text));
  const expected = await readPosebenchRoleExempt(parsed.window, rolesFile);
  const { sheet, stale } = reconcileSheetWithRoles(parsed, expected);
  if (stale) {
    console.warn(
      `[sheet-roles] sheet.json for ${clipId} (${parsed.window}) is stale vs roles.json ` +
        `(sheet=${JSON.stringify(parsed.roleExempt ?? [])}, roles.json=${JSON.stringify(expected)}); ` +
        're-run sheet_export.py to refresh team majorities and formation.',
    );
  }
  return { sheet, rolesStale: stale, expectedRoleExempt: expected };
}
