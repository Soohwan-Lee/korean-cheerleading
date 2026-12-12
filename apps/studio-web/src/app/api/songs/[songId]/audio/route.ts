import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { mimeFor, parseRange } from '@/lib/server/range';
import { audioMime, findSong, songFilePath } from '@/lib/server/songs';

export const dynamic = 'force-dynamic';

async function serve(req: Request, params: Promise<{ songId: string }>, head: boolean): Promise<Response> {
  const { songId } = await params;
  const song = await findSong(songId);
  if (!song) return new Response(null, { status: 404 });
  const file = songFilePath(song);
  const { size } = await stat(file);
  const range = parseRange(req.headers.get('range'), size);
  const base = { 'Content-Type': audioMime(file) || mimeFor(file), 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
  if (range.kind === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } });
  const start = range.kind === 'partial' ? range.start : 0;
  const end = range.kind === 'partial' ? range.end : size - 1;
  const headers: Record<string, string> = { ...base, 'Content-Length': String(end - start + 1) };
  if (range.kind === 'partial') headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const status = range.kind === 'partial' ? 206 : 200;
  if (head || size === 0) return new Response(null, { status, headers });
  return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, { status, headers });
}

export async function GET(req: Request, { params }: { params: Promise<{ songId: string }> }) {
  return serve(req, params, false);
}

export async function HEAD(req: Request, { params }: { params: Promise<{ songId: string }> }) {
  return serve(req, params, true);
}
