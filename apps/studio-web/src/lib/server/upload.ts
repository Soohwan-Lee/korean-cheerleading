import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, statfs } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

export const MAX_VIDEO_BYTES = 4 * 1024 ** 3;

export class UploadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'UploadError';
  }
}

/**
 * A clip id from a file name: letters, digits, `.`, `_`, `-` only (Korean and other characters become `-`),
 * at most 64 characters, never starting with `.`; falls back to `clip-<stamp>` when nothing is left.
 */
export function clipIdFromFileName(fileName: string, stamp: () => string = () => new Date().toISOString().replace(/\D/g, '').slice(2, 14)): string {
  const stem = fileName.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  let id = stem
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64)
    .replace(/[.-]+$/g, '');
  if (!id || id.includes('..')) id = `clip-${stamp()}`;
  return id;
}

/** `base`, else `base-2`, `base-3`, ... until `taken` says no. */
export function uniqueId(base: string, taken: (id: string) => boolean): string {
  if (!taken(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const id = `${base.slice(0, 58)}-${n}`;
    if (!taken(id)) return id;
  }
  throw new UploadError(409, '같은 이름의 영상이 너무 많아요.');
}

/** Refuses an upload that cannot fit on the disk (keeps 1 GiB free). Unknown sizes pass. */
export async function assertDiskSpace(dir: string, bytes: number | null): Promise<void> {
  if (!bytes) return;
  try {
    await mkdir(dir, { recursive: true });
    const fs = await statfs(dir);
    const free = fs.bavail * fs.bsize;
    if (free < bytes + 1024 ** 3) throw new UploadError(507, `디스크 공간이 부족해요 (남은 공간 ${(free / 1024 ** 3).toFixed(1)}GB).`);
  } catch (e) {
    if (e instanceof UploadError) throw e;
    // statfs unsupported: skip the check
  }
}

/**
 * Streams a request body to `<dir>/<name>` through a `.part` file: nothing is buffered in memory, the size limit is
 * enforced while streaming, and the final file only appears (atomically) when the whole body arrived.
 */
export async function saveStream(body: ReadableStream<Uint8Array>, dir: string, name: string, maxBytes: number): Promise<number> {
  await mkdir(dir, { recursive: true });
  const final = path.join(dir, name);
  const part = `${final}.${process.pid}.part`;
  let bytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > maxBytes) cb(new UploadError(413, `파일이 너무 커요 (최대 ${(maxBytes / 1024 ** 3).toFixed(0)}GB).`));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream), counter, createWriteStream(part));
    if (bytes === 0) throw new UploadError(400, '빈 파일이에요.');
    await rename(part, final);
    return bytes;
  } catch (e) {
    await rm(part, { force: true });
    if (e instanceof UploadError) throw e;
    throw new UploadError(400, '업로드가 중간에 끊겼어요. 다시 시도해 주세요.');
  }
}
