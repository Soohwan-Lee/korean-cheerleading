import { findVideoFile, isValidClipId, readAnalysisText } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  if (!isValidClipId(clipId)) return Response.json({ error: 'invalid clip id' }, { status: 400 });
  const body = await readAnalysisText(clipId);
  if (body === null) return Response.json({ error: 'analysis not found' }, { status: 404 });
  return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-KC-Has-Video': (await findVideoFile(clipId)) ? '1' : '0' } });
}
