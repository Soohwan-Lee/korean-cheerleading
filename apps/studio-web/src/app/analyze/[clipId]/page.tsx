import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { KcSheetV1 } from '@kc/shared-domain';
import { PlayerClient } from '@/components/player/PlayerClient';
import { SheetView } from '@/components/sheet/SheetView';
import { clipDir, isValidClipId } from '@/lib/server/media';
import { loadClipSheet } from '@/lib/server/sheet-roles';

export const dynamic = 'force-dynamic';

async function readJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The count-sheet view when the clip has a kc-sheet-v1 export, otherwise (or with ?view=classic) the older player. */
export default async function AnalyzePage({ params, searchParams }: { params: Promise<{ clipId: string }>; searchParams: Promise<{ view?: string }> }) {
  const clipId = decodeURIComponent((await params).clipId);
  const { view } = await searchParams;
  if (view !== 'classic' && isValidClipId(clipId)) {
    let sheet: KcSheetV1 | null = null;
    try {
      sheet = (await loadClipSheet(clipId))?.sheet ?? null;
    } catch {
      sheet = null;
    }
    if (sheet) {
      const analysis = (await readJson(path.join(clipDir(clipId), 'analysis.json'))) as { source?: { title?: string } } | null;
      return <SheetView clipId={clipId} sheet={sheet} title={analysis?.source?.title ?? null} />;
    }
  }
  return <PlayerClient clipId={clipId} />;
}
