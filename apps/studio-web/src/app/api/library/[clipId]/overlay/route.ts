import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { clipDir, isValidClipId } from '@/lib/server/media';
import { OverlayParseError, parseOverlayHeader } from '@/lib/sheet/overlay';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  if (!isValidClipId(clipId)) return Response.json({ error: 'invalid clip id' }, { status: 400 });
  let text: string;
  try {
    text = await readFile(path.join(clipDir(clipId), 'overlay.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return Response.json({ error: 'overlay not found' }, { status: 404 });
    }
    return Response.json({ error: 'failed to read overlay' }, { status: 500 });
  }
  try {
    const header = parseOverlayHeader(JSON.parse(text));
    return Response.json(header, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof OverlayParseError ? error.message : error instanceof Error ? error.message : 'invalid overlay.json';
    return Response.json({ error: message }, { status: 422 });
  }
}
