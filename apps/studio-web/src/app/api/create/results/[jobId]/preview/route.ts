import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { isValidGenJobId } from '@/lib/create/gen-params';
import { genResultFile } from '@/lib/server/create-gen-runtime';
import { parseRange } from '@/lib/server/range';

export const dynamic = 'force-dynamic';

async function serve(req: Request, params: Promise<{ jobId: string }>, head: boolean): Promise<Response> {
  const { jobId } = await params;
  if (!isValidGenJobId(jobId)) return new Response(null, { status: 400 });

  let file: string;
  try {
    file = genResultFile(jobId, 'preview.mp4');
  } catch {
    return new Response(null, { status: 400 });
  }

  let size: number;
  try {
    const info = await stat(file);
    if (!info.isFile()) return new Response(null, { status: 404 });
    size = info.size;
  } catch {
    return new Response(null, { status: 404 });
  }

  const range = parseRange(req.headers.get('range'), size);
  const base = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  };

  if (range.kind === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } });
  }
  const start = range.kind === 'partial' ? range.start : 0;
  const end = range.kind === 'partial' ? range.end : size - 1;
  const headers: Record<string, string> = { ...base, 'Content-Length': String(end - start + 1) };
  if (range.kind === 'partial') headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const status = range.kind === 'partial' ? 206 : 200;
  if (head || size === 0) return new Response(null, { status, headers });
  const stream = createReadStream(file, { start, end });
  return new Response(Readable.toWeb(stream) as ReadableStream, { status, headers });
}

export async function GET(req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  return serve(req, params, false);
}

export async function HEAD(req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  return serve(req, params, true);
}
