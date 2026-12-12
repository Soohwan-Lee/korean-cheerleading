import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { emptyCuration, parseMotionCuration, type MotionCuration } from '@kc/shared-domain';
import { mediaRoot } from '@/lib/server/media';

/** `$KC_MEDIA_ROOT/motion-curation.json` (`kc-motion-curation-v1`): derived from club videos, local only. */
export function curationFile(): string {
  return path.join(mediaRoot(), 'motion-curation.json');
}

/** The saved review, or an empty one when nothing has been reviewed yet. Throws when the file is unreadable/invalid. */
export async function readCuration(): Promise<MotionCuration> {
  try {
    return parseMotionCuration(JSON.parse(await readFile(curationFile(), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyCuration();
    throw error;
  }
}

/** Atomic write (temp file + rename) so a crash never leaves half a review behind. */
export async function writeCuration(curation: MotionCuration): Promise<MotionCuration> {
  const saved: MotionCuration = { ...curation, updatedAt: new Date().toISOString() };
  const file = curationFile();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(saved, null, 2) + '\n');
  await rename(tmp, file);
  return saved;
}
