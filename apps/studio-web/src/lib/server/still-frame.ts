import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { parseKcSheetV1, type KcSheetV1 } from '@kc/shared-domain';
import { clipDir, findVideoFile, isValidClipId } from './media.ts';
import { armBoneRatios, type BodyBones } from '../sheet/ghost-arm.ts';
import { decodeOverlay, parseOverlayHeader, type DecodedOverlay, type OverlayPoint } from '../sheet/overlay.ts';
import {
  choosePortraitCandidate,
  chooseSharpestFrame,
  computePortraitCrop,
  ffmpegSeekArgs,
  isSafeStillMemberId,
  parseStillCrop,
  parseStillHeight,
  parseStillSide,
  portraitCacheFilename,
  stillCacheFilename,
  stillOutputSize,
  type PixelCrop,
  type StillCropMode,
  type StillSide,
} from '../sheet/still.ts';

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

export interface StillMeta {
  t: number;
  crop: PixelCrop;
  video: { width: number; height: number };
  out: { width: number; height: number };
  joints: string[];
  points: OverlayPoint[];
  /** The member's typical arm proportions over the whole clip (`null` without overlay keypoints). */
  bones: BodyBones | null;
}

export type StillMetaResult =
  | { ok: true; meta: StillMeta }
  | { ok: false; status: number; error: string };

export interface ResolvedMemberStill {
  extractT: number;
  fi: number | null;
  crop: PixelCrop;
  video: { width: number; height: number };
  out: { width: number; height: number };
  joints: string[];
  points: OverlayPoint[];
  t: number;
  member: string;
  height: number;
  cropMode: StillCropMode;
  side: StillSide | undefined;
  dir: string;
  videoFile: string;
  sourceMtimeMs: number;
  overlay: DecodedOverlay | null;
  bones: BodyBones | null;
}

export type ResolveStillResult =
  | { ok: true; data: ResolvedMemberStill }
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

const MAX_SHEET_CACHE = 12;
const MAX_OVERLAY_CACHE = 4;
const MAX_DURATION_CACHE = 32;

const sheetCache = new Map<string, CachedSheet>();
const sheetInflight = new Map<string, Promise<{ sheet: KcSheetV1; mtimeMs: number } | null>>();
const overlayCache = new Map<string, CachedOverlay>();
const overlayInflight = new Map<string, Promise<{ overlay: DecodedOverlay; mtimeMs: number } | null>>();
const durationCache = new Map<string, CachedDuration>();
const durationInflight = new Map<string, Promise<number | null>>();
const inflight = new Map<string, Promise<StillResult>>();
const bonesCache = new WeakMap<DecodedOverlay, Map<string, BodyBones>>();

function setBounded<K, V>(cache: Map<K, V>, key: K, value: V, max: number): void {
  cache.delete(key);
  if (cache.size >= max) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

/** Clip-wide arm bone ratios for one member, cached per decoded overlay. */
function memberBones(overlay: DecodedOverlay, member: string): BodyBones | null {
  const mIdx = overlay.memberIndex(member);
  if (mIdx < 0) return null;
  let perMember = bonesCache.get(overlay);
  if (!perMember) {
    perMember = new Map();
    bonesCache.set(overlay, perMember);
  }
  const hit = perMember.get(member);
  if (hit) return hit;
  function* frames() {
    for (let fi = 0; fi < overlay.frames; fi++) yield overlay.memberFrame(fi, mIdx);
  }
  const bones = armBoneRatios(frames(), overlay.joints, overlay.header.video);
  perMember.set(member, bones);
  return bones;
}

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
  if (hit && hit.mtimeMs === mtimeMs) {
    setBounded(sheetCache, dir, hit, MAX_SHEET_CACHE);
    return hit;
  }
  const inflightKey = `${dir}|${mtimeMs}`;
  const pending = sheetInflight.get(inflightKey);
  if (pending) return pending;

  const task = (async () => {
    try {
      const sheet = parseKcSheetV1(JSON.parse(await readFile(/*turbopackIgnore: true*/ file, 'utf8')));
      const entry = { mtimeMs, sheet };
      setBounded(sheetCache, dir, entry, MAX_SHEET_CACHE);
      return entry;
    } catch {
      return null;
    }
  })().finally(() => {
    sheetInflight.delete(inflightKey);
  });

  sheetInflight.set(inflightKey, task);
  return task;
}

async function loadOverlay(dir: string): Promise<{ overlay: DecodedOverlay; mtimeMs: number } | null> {
  const headerFile = path.join(/*turbopackIgnore: true*/ dir, 'overlay.json');
  const binFile = path.join(/*turbopackIgnore: true*/ dir, 'overlay.bin');
  const [headerMtimeMs, binMtimeMs] = await Promise.all([mtimeOf(headerFile), mtimeOf(binFile)]);
  if (headerMtimeMs === null || binMtimeMs === null) return null;
  const hit = overlayCache.get(dir);
  if (hit && hit.headerMtimeMs === headerMtimeMs && hit.binMtimeMs === binMtimeMs) {
    setBounded(overlayCache, dir, hit, MAX_OVERLAY_CACHE);
    return { overlay: hit.overlay, mtimeMs: Math.max(headerMtimeMs, binMtimeMs) };
  }
  const inflightKey = `${dir}|${headerMtimeMs}|${binMtimeMs}`;
  const pending = overlayInflight.get(inflightKey);
  if (pending) return pending;

  const task = (async () => {
    try {
      const [headerText, binBuf] = await Promise.all([
        readFile(/*turbopackIgnore: true*/ headerFile, 'utf8'),
        readFile(/*turbopackIgnore: true*/ binFile),
      ]);
      const header = parseOverlayHeader(JSON.parse(headerText));
      const overlay = decodeOverlay(binBuf, header);
      setBounded(overlayCache, dir, { headerMtimeMs, binMtimeMs, overlay }, MAX_OVERLAY_CACHE);
      return { overlay, mtimeMs: Math.max(headerMtimeMs, binMtimeMs) };
    } catch {
      return null;
    }
  })().finally(() => {
    overlayInflight.delete(inflightKey);
  });

  overlayInflight.set(inflightKey, task);
  return task;
}

async function videoDurationSec(dir: string, videoFile: string, sheet: KcSheetV1, overlay: DecodedOverlay | null): Promise<number | null> {
  const analysisFile = path.join(/*turbopackIgnore: true*/ dir, 'analysis.json');
  const [aMtime, vMtime] = await Promise.all([mtimeOf(analysisFile), mtimeOf(videoFile)]);

  if (aMtime !== null) {
    const hit = durationCache.get(analysisFile);
    if (hit && hit.mtimeMs === aMtime) {
      setBounded(durationCache, analysisFile, hit, MAX_DURATION_CACHE);
      return hit.duration;
    }
  }
  if (vMtime !== null) {
    const hit = durationCache.get(videoFile);
    if (hit && hit.mtimeMs === vMtime) {
      setBounded(durationCache, videoFile, hit, MAX_DURATION_CACHE);
      return hit.duration;
    }
  }

  let probed: number | null = null;
  if (aMtime !== null || vMtime !== null) {
    const inflightKey = `${dir}|${aMtime ?? 'none'}|${videoFile}|${vMtime ?? 'none'}`;
    let task = durationInflight.get(inflightKey);
    if (!task) {
      task = (async (): Promise<number | null> => {
        // 1) Fast path: `analysis.json` `source.duration`
        if (aMtime !== null) {
          try {
            const raw = JSON.parse(await readFile(/*turbopackIgnore: true*/ analysisFile, 'utf8')) as {
              source?: { duration?: unknown };
            };
            const dur = raw.source?.duration;
            if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
              setBounded(durationCache, analysisFile, { mtimeMs: aMtime, duration: dur }, MAX_DURATION_CACHE);
              return dur;
            }
          } catch {
            // fall through to ffprobe
          }
        }
        // 2) Probe the video file directly (cached by file mtime)
        if (vMtime !== null) {
          try {
            const out = await runExec(
              ffprobeBin(),
              ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoFile],
              10_000,
            );
            const dur = Number.parseFloat(out.trim());
            if (Number.isFinite(dur) && dur > 0) {
              setBounded(durationCache, videoFile, { mtimeMs: vMtime, duration: dur }, MAX_DURATION_CACHE);
              return dur;
            }
          } catch {
            // fall through to metadata estimate
          }
        }
        return null;
      })().finally(() => {
        durationInflight.delete(inflightKey);
      });
      durationInflight.set(inflightKey, task);
    }
    probed = await task;
  }

  if (probed !== null) return probed;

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
 * Shared validation, sharpest-frame selection, portrait-crop calculation, and keypoint lookup
 * used by both the JPEG still route and the JSON still-meta route.
 */
export async function resolveMemberStill(
  clipId: string,
  tRaw: string | null,
  member: string | null,
  hRaw: string | null,
  cropRaw?: string | null,
  sideRaw?: string | null,
): Promise<ResolveStillResult> {
  if (!isValidClipId(clipId)) return { ok: false, status: 400, error: 'invalid clip id' };
  if (!member || !isSafeStillMemberId(member)) return { ok: false, status: 400, error: 'invalid member id' };
  if (tRaw === null || tRaw.trim() === '') return { ok: false, status: 400, error: 'missing t parameter' };
  const t = Number(tRaw);
  if (!Number.isFinite(t) || t < 0) return { ok: false, status: 400, error: 'invalid t parameter' };
  const height = parseStillHeight(hRaw);
  if (height === null) return { ok: false, status: 400, error: 'invalid h parameter' };
  const cropMode = parseStillCrop(cropRaw);
  if (cropMode === null) return { ok: false, status: 400, error: 'invalid crop parameter' };
  const side = parseStillSide(sideRaw);
  if (side === null) return { ok: false, status: 400, error: 'invalid side parameter' };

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

  let extractT = t;
  let fi: number | null = null;
  let points: OverlayPoint[] | null = null;
  const videoDims = overlay?.header.video ?? sheet.video;
  if (overlay) {
    const pick = chooseSharpestFrame(overlay, member, t, 2);
    if (pick) {
      const mIdx = overlay.memberIndex(member);
      const framePts = mIdx >= 0 ? overlay.memberFrame(pick.fi, mIdx) : null;
      if (framePts && framePts.filter((p) => p !== null).length >= 2) {
        extractT = pick.t;
        fi = pick.fi;
        points = framePts;
      }
    }
  }
  if (duration !== null) {
    extractT = Math.min(Math.max(0, extractT), Math.max(0, duration - 0.02));
  }

  const bones = overlay ? memberBones(overlay, member) : null;
  const fallbackBox = points ? null : nearestSheetBox(sheet, member, t);
  const crop = computePortraitCrop(points, overlay?.joints ?? [], videoDims, fallbackBox, {
    mode: cropMode,
    side: side ?? null,
    bones,
  });
  if (!crop) {
    return { ok: false, status: 404, error: 'member keypoints not visible at this time' };
  }

  const out = stillOutputSize(crop, height);
  const sourceMtimeMs = Math.max(loadedSheet.mtimeMs, loadedOverlay?.mtimeMs ?? 0);

  return {
    ok: true,
    data: {
      extractT,
      fi,
      crop,
      video: { width: videoDims.width, height: videoDims.height },
      out,
      joints: overlay ? [...overlay.joints] : [],
      points: points ? [...points] : [],
      t,
      member,
      height,
      cropMode,
      side,
      dir,
      videoFile,
      sourceMtimeMs,
      overlay,
      bones,
    },
  };
}

/**
 * Extracts (or serves from disk cache) a sharp portrait JPEG for `member` around time `t`.
 */
export async function getMemberStill(
  clipId: string,
  tRaw: string | null,
  member: string | null,
  hRaw: string | null,
  cropRaw?: string | null,
  sideRaw?: string | null,
): Promise<StillResult> {
  const resolved = await resolveMemberStill(clipId, tRaw, member, hRaw, cropRaw, sideRaw);
  if (!resolved.ok) return resolved;

  const { dir, t, member: safeMember, height, cropMode, side, sourceMtimeMs, videoFile, extractT, crop } = resolved.data;
  const stillsDir = path.resolve(dir, 'stills');
  const outFile = path.resolve(stillsDir, stillCacheFilename(t, safeMember, height, cropMode, side));
  if (path.dirname(outFile) !== stillsDir) return { ok: false, status: 400, error: 'invalid cache path' };

  if (await isCacheFresh(outFile, sourceMtimeMs)) {
    return { ok: true, file: outFile, cached: true };
  }

  return renderStillToCache(videoFile, extractT, crop, height, outFile);
}

/**
 * Returns exact frame, crop, output dimensions, and normalised keypoints for a member still
 * (cheap, in-memory cached sheet/overlay only; writes nothing to disk).
 */
export async function getMemberStillMeta(
  clipId: string,
  tRaw: string | null,
  member: string | null,
  hRaw: string | null,
  cropRaw?: string | null,
  sideRaw?: string | null,
): Promise<StillMetaResult> {
  const resolved = await resolveMemberStill(clipId, tRaw, member, hRaw, cropRaw, sideRaw);
  if (!resolved.ok) return resolved;

  const { extractT, crop, video, out, joints, points, bones } = resolved.data;
  return {
    ok: true,
    meta: {
      t: extractT,
      crop,
      video,
      out,
      joints,
      points,
      bones,
    },
  };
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
