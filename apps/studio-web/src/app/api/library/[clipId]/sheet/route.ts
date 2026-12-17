import { SheetParseError } from '@kc/shared-domain';
import { isValidClipId } from '@/lib/server/media';
import { loadClipSheet } from '@/lib/server/sheet-roles';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ clipId: string }> }) {
  const { clipId } = await params;
  if (!isValidClipId(clipId)) return Response.json({ error: 'invalid clip id' }, { status: 400 });
  try {
    const loaded = await loadClipSheet(clipId);
    if (!loaded) return Response.json({ error: 'sheet not found' }, { status: 404 });
    const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
    if (loaded.rolesStale) headers['X-KC-Roles-Stale'] = '1';
    return Response.json(loaded.sheet, { headers });
  } catch (error) {
    if (error instanceof SheetParseError || error instanceof SyntaxError) {
      return Response.json({ error: error.message }, { status: 422 });
    }
    return Response.json({ error: 'failed to read sheet' }, { status: 500 });
  }
}
