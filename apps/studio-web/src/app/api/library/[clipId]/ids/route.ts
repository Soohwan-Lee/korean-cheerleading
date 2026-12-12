import { parseIdsV1 } from '@kc/shared-domain';
import { clipExists, isValidClipId, readIds, writeIds } from '@/lib/server/media';

export const dynamic = 'force-dynamic';
const MAX_BODY = 1_000_000;

export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  if (!isValidClipId(clipId)) return Response.json({ error: 'invalid clip id' }, { status: 400 });
  return Response.json(await readIds(clipId), { headers: { 'Cache-Control': 'no-store' } });
}

export async function PUT(req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  if (!isValidClipId(clipId)) return Response.json({ error: 'invalid clip id' }, { status: 400 });
  if (!(await clipExists(clipId))) return Response.json({ error: 'clip not found' }, { status: 404 });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return Response.json({ error: 'body too large' }, { status: 413 });
  try {
    const ids = parseIdsV1(JSON.parse(raw));
    await writeIds(clipId, ids);
    return Response.json({ ok: true, ids });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'invalid ids.json' }, { status: 400 });
  }
}
