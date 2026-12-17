import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { clipDir, isValidClipId } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

const BAR_NUM = /^\d{1,5}$/;

export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string; bar: string }> }) {
  const { clipId, bar } = await params;
  if (!isValidClipId(clipId) || !BAR_NUM.test(bar)) return new Response(null, { status: 400 });
  const cropsDir = path.resolve(clipDir(clipId), 'crops');
  const file = path.resolve(cropsDir, `bar-${bar}.jpg`);
  if (path.dirname(file) !== cropsDir) return new Response(null, { status: 400 });
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Response(null, { status: 404 });
    return new Response(null, { status: 500 });
  }
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(size),
      'Cache-Control': 'private, max-age=60',
    },
  });
}
