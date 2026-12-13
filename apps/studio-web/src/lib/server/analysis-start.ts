import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { FloorInput } from '../analysis/floor-calib.ts';
import type { AnalysisJobView } from '../analysis/job-types.ts';
import { DuplicateJobError } from './analysis-queue.ts';
import { analysisQueue, corpusDir, ffprobeMissing, probeVideo, VIDEO_EXT } from './analysis-runtime';
import { isValidClipId, libraryDir } from './media';
import { UploadError } from './upload';

export interface StartOptions {
  /** absolute path of the video file (already inside the corpus folder) */
  videoPath: string;
  clipId: string;
  title?: string | null;
  members?: number | null;
  /** delete the video again when it turns out not to be usable (used for fresh uploads) */
  removeOnFailure?: boolean;
}

export function parseMembers(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 40) throw new UploadError(400, '멤버 수는 1~40 사이의 정수로 적어 주세요.');
  return n;
}

export function videoExtOk(fileName: string): boolean {
  return VIDEO_EXT.has(path.extname(fileName).toLowerCase());
}

export const clipTaken = (clipId: string) => existsSync(path.join(libraryDir(), clipId));

/** Checks the clip id and the video, then queues `kc-analyze video` for it. */
export async function enqueueVideo(opts: StartOptions): Promise<AnalysisJobView> {
  const fail = async (status: number, message: string): Promise<never> => {
    if (opts.removeOnFailure) await rm(opts.videoPath, { force: true });
    throw new UploadError(status, message);
  };
  if (!isValidClipId(opts.clipId)) return fail(400, '클립 ID에는 영문, 숫자, - _ . 만 쓸 수 있어요.');
  if (existsSync(path.join(libraryDir(), opts.clipId, 'analysis.json'))) return fail(409, `"${opts.clipId}"는 이미 분석된 영상이에요. 다른 ID를 쓰세요.`);
  if (await ffprobeMissing()) return fail(500, 'ffprobe를 찾지 못했어요. ffmpeg를 설치하거나 KC_FFPROBE에 경로를 지정해 주세요.');
  const probe = await probeVideo(opts.videoPath);
  if (!probe) return fail(415, '영상 파일이 아니거나 읽을 수 없어요. mp4, mov, webm 영상을 올려 주세요.');
  const title = (opts.title ?? '').trim() || opts.clipId;
  try {
    return (await analysisQueue()).enqueue({
      clipId: opts.clipId,
      title,
      fileName: path.basename(opts.videoPath),
      videoPath: opts.videoPath,
      durationSec: probe.durationSec,
      members: opts.members ?? null,
    });
  } catch (e) {
    if (e instanceof DuplicateJobError) return fail(409, e.message);
    throw e;
  }
}

export { corpusDir };

/** Queues `kc-analyze reapply` for an analysed clip: re-reads ids.json and recomputes the judgements (no pose run). */
export async function enqueueReapply(clipId: string, floor?: FloorInput | 'auto'): Promise<AnalysisJobView> {
  if (!isValidClipId(clipId)) throw new UploadError(400, '클립 ID에는 영문, 숫자, - _ . 만 쓸 수 있어요.');
  if (!existsSync(path.join(libraryDir(), clipId, 'poses.raw.json'))) throw new UploadError(409, '이 영상은 포즈 캐시(poses.raw.json)가 없어서 다시 계산할 수 없어요. 영상을 다시 분석해 주세요.');
  try {
    return (await analysisQueue()).enqueue({ kind: 'reapply', clipId, title: clipId, fileName: 'ids.json', videoPath: '', durationSec: null, members: null, ...(floor ? { floor } : {}) });
  } catch (e) {
    if (e instanceof DuplicateJobError) throw new UploadError(409, e.message);
    throw e;
  }
}
