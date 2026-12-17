import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { parseKcSheetV1, type KcSheetV1 } from '@kc/shared-domain';
import { clipDir, findVideoFile, isValidClipId } from '@/lib/server/media';
import { decodeOverlay, parseOverlayHeader, type DecodedOverlay } from '@/lib/sheet/overlay';
import {
  choosePortraitCandidate,
  chooseSharpestFrame,
  computePortraitCrop,
  ffmpegSeekArgs,
  isSafeStillMemberId,
  parseStillHeight,
  portraitCacheFilename,
  stillCacheFilename,
  type PixelCrop,
} from '@/lib/sheet/still';

/**
 * Server-side sharp portrait still extraction for `/api/library/[clipId]/still` and
 * `/api/library/[clipId]/portrait`.
 *
 * Uses `overlay.bin` keypoints when available to choose the sharpest frame within ±2 frames and
 * compute a tight portrait crop (hands included, capped at 2x shoulder-to-hip box), then cuts a
 * single native-resolution frame via ffmpeg and caches the JPEG under
 * `$KC_MEDIA_ROOT/library/<clipId>/stills/`.
 */

export type StillResult =
  | { ok: true; file: string; cached: boolean }
  | { ok: false; status: number; error: string };

interface CachedSheet {
  mtimeMs: number;
  sheet: KcSheetV1;
}

interface CachedOverlay {
  headerMtimeMs: number;
  binMtimeMs: number;
  overlay: DecodedOverlay;
}

interface CachedDuration {
  mtimeMs: number;
  duration: number;
}

const sheetCache = new Map<string, CachedSheet>();
const overlayCache = new Map<string, CachedOverlay>();
const durationCache = new Map<string, CachedDuration>();
const inflight = new Map<string, Promise<StillResult>>();

const MAX_FFMPEG_JOBS = 4;
let runningJobs = 0;
const jobQueue: (() => void)[] = [];

async function withFfmpegSlot<T>(job: () => Promise<T>): Promise<T> {
  if (runningJobs >= MAX_FFMPEG_JOBS) {
    await new Promise<void>((resolve) => jobQueue.push(resolve));
  }
  runningJobs++;
  try {
    return await job();
  } finally {
    runningJobs--;
    jobQueue.shift()?.();
  }
}

function ffmpegBin(): string {
  return process.env.KC_FFMPEG || 'ffmpeg';
}

function ffprobeBin(): string {
  if (process.env.KC_FFPROBE) return process.env.KC_FFPROBE;
  if (process.env.KC_FFMPEG) {
    const dir = path.dirname(process.env.KC_FFMPEG);
    const base = path.basename(process.env.KC_FFMPEG).replace(/ffmpeg/i, 'ffprobe');
    if (base !== path.basename(process.env.KC_FFMPEG)) return path.join(dir, base);
  }
  return 'ffprobe';
}

function runExec(bin: string, args: string[], timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(/*turbopackIgnore: true*/ bin, args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        const msg = error.message.includes('ENOENT')
          ? `${bin}를 찾지 못했어요. 설치하거나 환경 변수에 경로를 지정해 주세요.`
          : (stderr || error.message).trim();
        reject(new Error(msg));
      } else {
        resolve(stdout);
      }
    });
  });
}

async function mtimeOf(file: string): Promise<number | null> {
  try {
    return (await stat(/*turbopackIgnore: true*/ file)).mtimeMs;
  } catch {
    return null;
  }
}

async function loadSheet(dir: string): Promise<{ sheet: KcSheetV1; mtimeMs: number } | null> {
  const file = path.join(/*turbopackIgnore: true*/ dir, 'sheet.json');
  const mtimeMs = await mtimeOf(file);
  if (mtimeMs === null) return null;
  const hit = sheetCache.get(dir);
  if (hit && hit.mtimeMs === mtimeMs) return hit;
  try {
    const sheet = parseKcSheetV1(JSON.parse(await readFile(/*turbopackIgnore: true*/ file, 'utf8')));
    const entry = { mtimeMs, sheet };
    sheetCache.set(dir, entry);
    return entry;
  } catch {
    return null;
  }
}

async function loadOverlay(dir: string): Promise<{ overlay: DecodedOverlay; mtimeMs: number } | null> {
  const headerFile = path.join(/*turbopackIgnore: true*/ dir, 'overlay.json');
  const binFile = path.join(/*turbopackIgnore: true*/ dir, 'overlay.bin');
  const [headerMtimeMs, binMtimeMs] = await Promise.all([mtimeOf(headerFile), mtimeOf(binFile)]);
  if (headerMtimeMs === null || binMtimeMs === null) return null;
  const hit = overlayCache.get(dir);
  if (hit && hit.headerMtimeMs === headerMtimeMs && hit.binMtimeMs === binMtimeMs) {
    return { overlay: hit.overlay, mtimeMs: Math.max(headerMtimeMs, binMtimeMs) };
  }
  try {
    const [headerText, binBuf] = await Promise.all([
      readFile(/*turbopackIgnore: true*/ headerFile, 'utf8'),
      readFile(/*turbopackIgnore: true*/ binFile),
    ]);
    const header = parseOverlayHeader(JSON.parse(headerText));
    const overlay = decodeOverlay(binBuf, header);
    overlayCache.set(dir, { headerMtimeMs, binMtimeMs, overlay });
    return { overlay, mtimeMs: Math.max(headerMtimeMs, binMtimeMs) };
  } catch {
    return null;
  }
}

async function videoDurationSec(dir: string, videoFile: string, sheet: KcSheetV1, overlay: DecodedOverlay | null): Promise<number | null> {
  // 1) Fast path: `analysis.json` `source.duration`
  const analysisFile = path.join(/*turbopackIgnore: true*/ dir, 'analysis.json');
  const aMtime = await mtimeOf(analysisFile);
  if (aMtime !== null) {
    const hit = durationCache.get(analysisFile);
    if (hit && hit.mtimeMs === aMtime) return hit.duration;
    try {
      const raw = JSON.parse(await readFile(/*turbopackIgnore: true*/ analysisFile, 'utf8')) as {
        source?: { duration?: unknown };
      };
      const dur = raw.source?.duration;
      if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
        durationCache.set(analysisFile, { mtimeMs: aMtime, duration: dur });
        return dur;
      }
    } catch {
      // fall through to ffprobe
    }
  }

  // 2) Probe the video file directly (cached by file mtime)
  const vMtime = await mtimeOf(videoFile);
  if (vMtime !== null) {
    const hit = durationCache.get(videoFile);
    if (hit && hit.mtimeMs === vMtime) return hit.duration;
    try {
      const out = await runExec(
        ffprobeBin(),
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoFile],
        10_000,
      );
      const dur = Number.parseFloat(out.trim());
      if (Number.isFinite(dur) && dur > 0) {
        durationCache.set(videoFile, { mtimeMs: vMtime, duration: dur });
        return dur;
      }
    } catch {
      // fall through to metadata estimate
    }
  }

  // 3) Fallback to overlay/sheet span
  const ovEnd = overlay ? overlay.header.t0 + overlay.frames / overlay.header.fps : 0;
  const shEnd = sheet.counts.length ? sheet.counts[sheet.counts.length - 1]!.t + 1 : 0;
  const est = Math.max(ovEnd, shEnd);
  return est > 0 ? est : null;
}

function nearestSheetBox(sheet: KcSheetV1, member: string, t: number, maxGapSec = 0.75): [number, number, number, number] | null {
  let bestBox: [number, number, number, number] | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const cnt of sheet.counts) {
    const box = cnt.cells[member]?.box;
    if (!box) continue;
    const d = Math.abs(cnt.t - t);
    if (d < bestDist) {
      bestDist = d;
      bestBox = box;
    }
  }
  return bestDist <= maxGapSec ? bestBox : null;
}

async function isCacheFresh(file: string, sourceMtimeMs: number): Promise<boolean> {
  const mtime = await mtimeOf(file);
  return mtime !== null && mtime >= sourceMtimeMs;
}

async function renderStillToCache(
  videoFile: string,
  extractT: number,
  crop: PixelCrop,
  height: number,
  outFile: string,
): Promise<StillResult> {
  const existing = inflight.get(outFile);
  if (existing) return existing;

  const task = (async (): Promise<StillResult> => {
    await mkdir(/*turbopackIgnore: true*/ path.dirname(outFile), { recursive: true });
    const tmp = `${outFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp.jpg`;
    const { preInput, postInput } = ffmpegSeekArgs(extractT);
    const vf = `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y},scale=-2:${height}:flags=lanczos`;
    const args = [
      '-v',
      'error',
      ...preInput,
      '-i',
      videoFile,
      ...postInput,
      '-frames:v',
      '1',
      '-an',
      '-vf',
      vf,
      '-q:v',
      '4',
      '-y',
      tmp,
    ];
    try {
      await withFfmpegSlot(() => runExec(ffmpegBin(), args, 30_000));
      await rename(/*turbopackIgnore: true*/ tmp, /*turbopackIgnore: true*/ outFile);
      return { ok: true, file: outFile, cached: false };
    } catch (error) {
      await unlink(/*turbopackIgnore: true*/ tmp).catch(() => {});
      return {
        ok: false,
        status: 500,
        error: error instanceof Error ? error.message : '프레임을 추출하지 못했어요.',
      };
    } finally {
      inflight.delete(outFile);
    }
  })();

  inflight.set(outFile, task);
  return task;
}

/**
 * Extracts (or serves from disk cache) a sharp portrait JPEG for `member` around time `t`.
 */
export async function getMemberStill(
  clipId: string,
  tRaw: string | null,
  member: string | null,
  hRaw: string | null,
): Promise<StillResult> {
  if (!isValidClipId(clipId)) return { ok: false, status: 400, error: 'invalid clip id' };
  if (!member || !isSafeStillMemberId(member)) return { ok: false, status: 400, error: 'invalid member id' };
  if (tRaw === null || tRaw.trim() === '') return { ok: false, status: 400, error: 'missing t parameter' };
  const t = Number(tRaw);
  if (!Number.isFinite(t) || t < 0) return { ok: false, status: 400, error: 'invalid t parameter' };
  const height = parseStillHeight(hRaw);
  if (height === null) return { ok: false, status: 400, error: 'invalid h parameter' };

  const dir = clipDir(clipId);
  const loadedSheet = await loadSheet(dir);
  if (!loadedSheet) return { ok: false, status: 404, error: 'sheet not found' };
  const { sheet } = loadedSheet;
  if (!sheet.members.includes(member)) {
    return { ok: false, status: 400, error: 'member is not in sheet' };
  }

  const videoFile = await findVideoFile(clipId);
  if (!videoFile) return { ok: false, status: 404, error: 'source video not found' };

  const loadedOverlay = await loadOverlay(dir);
  const overlay = loadedOverlay?.overlay ?? null;
  const duration = await videoDurationSec(dir, videoFile, sheet, overlay);
  if (duration !== null && t > duration) {
    return { ok: false, status: 400, error: `t (${t}) exceeds video duration (${duration.toFixed(2)}s)` };
  }

  const stillsDir = path.resolve(dir, 'stills');
  const outFile = path.resolve(stillsDir, stillCacheFilename(t, member, height));
  if (path.dirname(outFile) !== stillsDir) return { ok: false, status: 400, error: 'invalid cache path' };

  const sourceMtimeMs = Math.max(loadedSheet.mtimeMs, loadedOverlay?.mtimeMs ?? 0);
  if (await isCacheFresh(outFile, sourceMtimeMs)) {
    return { ok: true, file: outFile, cached: true };
  }

  let extractT = t;
  let points = null;
  const videoDims = overlay?.header.video ?? sheet.video;
  if (overlay) {
    const pick = chooseSharpestFrame(overlay, member, t, 2);
    if (pick) {
      const mIdx = overlay.memberIndex(member);
      const framePts = mIdx >= 0 ? overlay.memberFrame(pick.fi, mIdx) : null;
      if (framePts && framePts.filter((p) => p !== null).length >= 2) {
        extractT = pick.t;
        points = framePts;
      }
    }
  }
  if (duration !== null) {
    extractT = Math.min(Math.max(0, extractT), Math.max(0, duration - 0.02));
  }

  const fallbackBox = points ? null : nearestSheetBox(sheet, member, t);
  const crop = computePortraitCrop(points, overlay?.joints ?? [], videoDims, fallbackBox);
  if (!crop) {
    return { ok: false, status: 404, error: 'member keypoints not visible at this time' };
  }

  return renderStillToCache(videoFile, extractT, crop, height, outFile);
}

/**
 * Extracts (or serves from disk cache) one clear front-facing picker portrait JPEG for `member`.
 */
export async function getMemberPortrait(
  clipId: string,
  member: string | null,
  hRaw: string | null,
): Promise<StillResult> {
  if (!isValidClipId(clipId)) return { ok: false, status: 400, error: 'invalid clip id' };
  if (!member || !isSafeStillMemberId(member)) return { ok: false, status: 400, error: 'invalid member id' };
  const height = parseStillHeight(hRaw);
  if (height === null) return { ok: false, status: 400, error: 'invalid h parameter' };

  const dir = clipDir(clipId);
  const loadedSheet = await loadSheet(dir);
  if (!loadedSheet) return { ok: false, status: 404, error: 'sheet not found' };
  const { sheet } = loadedSheet;
  if (!sheet.members.includes(member)) {
    return { ok: false, status: 400, error: 'member is not in sheet' };
  }

  const videoFile = await findVideoFile(clipId);
  if (!videoFile) return { ok: false, status: 404, error: 'source video not found' };

  const loadedOverlay = await loadOverlay(dir);
  const overlay = loadedOverlay?.overlay ?? null;

  const stillsDir = path.resolve(dir, 'stills');
  const outFile = path.resolve(stillsDir, portraitCacheFilename(member, height));
  if (path.dirname(outFile) !== stillsDir) return { ok: false, status: 400, error: 'invalid cache path' };

  const sourceMtimeMs = Math.max(loadedSheet.mtimeMs, loadedOverlay?.mtimeMs ?? 0);
  if (await isCacheFresh(outFile, sourceMtimeMs)) {
    return { ok: true, file: outFile, cached: true };
  }

  const candidate = choosePortraitCandidate(sheet, overlay, member);
  if (!candidate) return { ok: false, status: 404, error: 'no visible held count for member' };

  let extractT = candidate.t;
  let points = null;
  const videoDims = overlay?.header.video ?? sheet.video;
  if (overlay) {
    const sharp = chooseSharpestFrame(overlay, member, candidate.t, 2);
    const fi = sharp?.fi ?? candidate.fi;
    if (fi !== null && fi >= 0) {
      const mIdx = overlay.memberIndex(member);
      const framePts = mIdx >= 0 ? overlay.memberFrame(fi, mIdx) : null;
      if (framePts && framePts.filter((p) => p !== null).length >= 2) {
        extractT = overlay.frameTime(fi);
        points = framePts;
      }
    }
  }

  const fallbackBox = points ? null : nearestSheetBox(sheet, member, candidate.t);
  const crop = computePortraitCrop(points, overlay?.joints ?? [], videoDims, fallbackBox);
  if (!crop) return { ok: false, status: 404, error: 'member portrait crop unavailable' };

  return renderStillToCache(videoFile, extractT, crop, height, outFile);
}
