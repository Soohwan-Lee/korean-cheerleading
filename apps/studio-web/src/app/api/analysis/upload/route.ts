import path from 'node:path';
import { NextResponse } from 'next/server';
import { corpusDir, refreshTypical, VIDEO_EXT } from '@/lib/server/analysis-runtime';
import { clipTaken, enqueueVideo, parseMembers, videoExtOk } from '@/lib/server/analysis-start';
import { isValidClipId } from '@/lib/server/media';
import { assertDiskSpace, clipIdFromFileName, MAX_VIDEO_BYTES, saveStream, UploadError, uniqueId } from '@/lib/server/upload';
import { existsSync } from 'node:fs';

export const dynamic = 'force-dynamic';

/**
 * `PUT /api/analysis/upload?clipId=&title=&members=` with the raw video as the body and the original file name in the
 * `x-kc-filename` header (URI-encoded). The body is streamed to `$KC_MEDIA_ROOT/corpus/<clipId>.<ext>` (never held in
 * memory), probed with ffprobe, and queued for `kc-analyze video`.
 */
export async function PUT(req: Request) {
  try {
    const url = new URL(req.url);
    let fileName = 'video.mp4';
    try {
      fileName = decodeURIComponent(req.headers.get('x-kc-filename') ?? '') || fileName;
    } catch {
      /* keep default */
    }
    fileName = path.basename(fileName.replace(/\\/g, '/'));
    if (!videoExtOk(fileName)) throw new UploadError(415, `지원하는 영상 형식은 ${[...VIDEO_EXT].join(' ')} 이에요.`);
    if (!req.body) throw new UploadError(400, '업로드할 파일이 없어요.');
    const wanted = url.searchParams.get('clipId')?.trim();
    if (wanted && !isValidClipId(wanted)) throw new UploadError(400, '클립 ID에는 영문, 숫자, - _ . 만 쓸 수 있어요.');
    const ext = path.extname(fileName).toLowerCase();
    const taken = (id: string) => clipTaken(id) || [...VIDEO_EXT].some((e) => existsSync(path.join(corpusDir(), `${id}${e}`)));
    const clipId = wanted ? wanted : uniqueId(clipIdFromFileName(fileName), taken);
    if (wanted && taken(wanted)) throw new UploadError(409, `"${wanted}"는 이미 있는 저장 이름이에요. 다른 이름을 쓰세요.`);
    const members = parseMembers(url.searchParams.get('members'));
    const length = Number(req.headers.get('content-length'));
    await assertDiskSpace(corpusDir(), Number.isFinite(length) && length > 0 ? length : null);
    const target = `${clipId}${ext}`;
    await saveStream(req.body, corpusDir(), target, MAX_VIDEO_BYTES);
    await refreshTypical();
    const job = await enqueueVideo({ videoPath: path.join(corpusDir(), target), clipId, title: url.searchParams.get('title'), members, removeOnFailure: true });
    return NextResponse.json({ job }, { status: 202 });
  } catch (error) {
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : '업로드하지 못했어요.' }, { status: 500 });
  }
}
