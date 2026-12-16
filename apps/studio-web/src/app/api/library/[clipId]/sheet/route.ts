import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { SheetParseError, parseKcSheetV1 } from '@kc/shared-domain';
import { clipDir, isValidClipId } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  if (!isValidClipId(clipId)) return Response.json({ error: 'invalid clip id' }, { status: 400 });
  let text: string;
  try {
    text = await readFile(path.join(clipDir(clipId), 'sheet.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return Response.json({ error: 'sheet not found' }, { status: 404 });
    }
    return Response.json({ error: 'failed to read sheet' }, { status: 500 });
  }
  try {
    const sheet = parseKcSheetV1(JSON.parse(text));
    return Response.json(sheet, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof SheetParseError ? error.message : error instanceof Error ? error.message : 'invalid sheet.json';
    return Response.json({ error: message }, { status: 422 });
  }
}
