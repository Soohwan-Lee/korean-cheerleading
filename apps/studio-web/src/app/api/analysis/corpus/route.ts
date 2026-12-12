import { NextResponse } from 'next/server';
import { listCorpus } from '@/lib/server/analysis-runtime';

export const dynamic = 'force-dynamic';

/** Videos already in `$KC_MEDIA_ROOT/corpus` that can be analysed without uploading. */
export async function GET() {
  return NextResponse.json({ files: await listCorpus() }, { headers: { 'cache-control': 'no-store' } });
}
