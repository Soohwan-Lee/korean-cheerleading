import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { clipDir, isValidClipId } from '@/lib/server/media';
import { OverlayParseError, parseCropsManifest } from '@/lib/sheet/overlay';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  if (!isValidClipId(clipId)) return Response.json({ error: 'invalid clip id' }, { status: 400 });
  let text: string;
  try {
    text = await readFile(path.join(clipDir(clipId), 'crops.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return Response.json({ error: 'crops not found' }, { status: 404 });
    }
    return Response.json({ error: 'failed to read crops' }, { status: 500 });
  }
  try {
    const manifest = parseCropsManifest(JSON.parse(text));
    return Response.json(manifest, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof OverlayParseError ? error.message : error instanceof Error ? error.message : 'invalid crops.json';
    return Response.json({ error: message }, { status: 422 });
  }
}
