import { readFile } from 'node:fs/promises';
import { isValidGenJobId } from '@/lib/create/gen-params';
import { genResultFile } from '@/lib/server/create-gen-runtime';

export const dynamic = 'force-dynamic';

/** Serves plain-text `sheet.txt` from `<KC_MEDIA_ROOT>/posebench/gen/<jobId>/sheet.txt`. */
export async function GET(_req: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  if (!isValidGenJobId(jobId)) return new Response('invalid jobId', { status: 400 });

  let file: string;
  try {
    file = genResultFile(jobId, 'sheet.txt');
  } catch {
    return new Response('invalid jobId', { status: 400 });
  }

  try {
    const text = await readFile(file, 'utf8');
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return new Response('not found', { status: 404 });
    }
    return new Response('failed to read sheet', { status: 500 });
  }
}
