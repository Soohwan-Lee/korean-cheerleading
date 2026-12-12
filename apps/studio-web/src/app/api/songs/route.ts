import { NextResponse } from 'next/server';
import { listSongs, saveUpload } from '@/lib/server/songs';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ songs: await listSongs() });
}

/** Multipart upload (field `file`) into `$KC_MEDIA_ROOT/audio`. */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: '파일이 없어요.' }, { status: 400 });
  try {
    return NextResponse.json({ song: await saveUpload(file.name, new Uint8Array(await file.arrayBuffer())) }, { status: 201 });
  } catch (error) {
    const status = error instanceof RangeError ? 400 : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : '업로드에 실패했어요.' }, { status });
  }
}
