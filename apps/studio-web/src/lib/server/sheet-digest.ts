import { sheetDigest, type SheetDigest } from '@/lib/sheet/digest';
import type { LibraryEntry } from './media';
import { loadClipSheet } from './sheet-roles';

/** The sheet's one-glance summary, or null when it is missing or does not parse (the video then stays in the list). */
export async function digestOf(entry: LibraryEntry): Promise<SheetDigest | null> {
  if (!entry.sheet) return null;
  try {
    const loaded = await loadClipSheet(entry.clipId);
    return loaded ? sheetDigest(loaded.sheet) : null;
  } catch {
    return null;
  }
}
