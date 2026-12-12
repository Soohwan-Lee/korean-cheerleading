import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { findThumbFile, isValidClipId } from '@/lib/server/media';
import { mimeFor } from '@/lib/server/range';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  if (!isValidClipId(clipId)) return new Response(null, { status: 400 });
  const file = await findThumbFile(clipId);
  if (!file) return new Response(null, { status: 404 });
  const { size } = await stat(file);
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: { 'Content-Type': mimeFor(file), 'Content-Length': String(size), 'Cache-Control': 'private, max-age=60' },
  });
}
