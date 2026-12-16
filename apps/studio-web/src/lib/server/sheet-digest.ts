import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseKcSheetV1 } from '@kc/shared-domain';
import { sheetDigest, type SheetDigest } from '@/lib/sheet/digest';
import { clipDir, type LibraryEntry } from './media';

/** The sheet's one-glance summary, or null when it is missing or does not parse (the video then stays in the list). */
export async function digestOf(entry: LibraryEntry): Promise<SheetDigest | null> {
  if (!entry.sheet) return null;
  try {
    return sheetDigest(parseKcSheetV1(JSON.parse(await readFile(path.join(clipDir(entry.clipId), 'sheet.json'), 'utf8'))));
  } catch {
    return null;
  }
}
