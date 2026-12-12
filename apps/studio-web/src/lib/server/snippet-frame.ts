import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { libraryDir, mediaRoot } from '@/lib/server/media';

/**
 * A cropped still of one member from the source video, for the snippet review page.
 * The jpeg is cut with ffmpeg (seek + crop around the member's keypoints) and cached under
 * `$KC_MEDIA_ROOT/cache/curation-frames/` — it shows club members, so it stays local and is never committed.
 */

const SIZE = 288;
const MEMBER_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
// Unlike the shared `isValidClipId`, this accepts ids that start with `-` or `_` (YouTube ids do). That is safe
// here because the clip only ever becomes a directory name below the library root, never a command-line option.
const CLIP_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;

function reviewClipDir(clipId: string): string | null {
  if (!CLIP_ID.test(clipId) || clipId.includes('..')) return null;
  const root = path.resolve(libraryDir());
  const dir = path.resolve(root, clipId);
  return path.dirname(dir) === root ? dir : null;
}

const VIDEO_NAMES = ['video.mp4', 'video.mov', 'video.webm', 'video.mkv', 'video.m4v'];
async function videoOf(dir: string): Promise<string | null> {
  for (const name of VIDEO_NAMES) {
    const file = path.join(/*turbopackIgnore: true*/ dir, name);
    try {
      await stat(/*turbopackIgnore: true*/ file);
      return file;
    } catch {
      // try the next name
    }
  }
  return null;
}

export function isValidMemberId(id: string): boolean {
  return MEMBER_ID.test(id) && !id.includes('..');
}

interface BoxSample {
  t: number;
  /** normalised image coordinates */
  box: [number, number, number, number];
}
interface ClipBoxes {
  width: number;
  height: number;
  byMember: Map<string, BoxSample[]>;
}

const boxCache = new Map<string, { mtimeMs: number; boxes: ClipBoxes }>();

/** Per-member bounding boxes over time, read from `analysis.json` with the bare minimum of parsing. */
async function clipBoxes(dir: string): Promise<ClipBoxes | null> {
  const file = path.join(dir, 'analysis.json');
  let mtimeMs: number;
  try {
    mtimeMs = (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
  const hit = boxCache.get(dir);
  if (hit && hit.mtimeMs === mtimeMs) return hit.boxes;
  const raw = JSON.parse(await readFile(file, 'utf8')) as {
    source?: { width?: number; height?: number };
    frames?: { t: number; people?: { id: string; kp: number[][]; occluded?: boolean }[] }[];
  };
  const width = raw.source?.width ?? 0;
  const height = raw.source?.height ?? 0;
  if (!(width > 0 && height > 0)) return null;
  const byMember = new Map<string, BoxSample[]>();
  for (const frame of raw.frames ?? []) {
    for (const person of frame.people ?? []) {
      const pts = (person.kp ?? []).filter((k) => k.length >= 3 && k[2] >= 0.2);
      if (pts.length < 5) continue;
      const xs = pts.map((k) => k[0]);
      const ys = pts.map((k) => k[1]);
      const list = byMember.get(person.id) ?? [];
      list.push({ t: frame.t, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
      byMember.set(person.id, list);
    }
  }
  const boxes = { width, height, byMember };
  boxCache.set(dir, { mtimeMs, boxes });
  return boxes;
}

/** Square crop (pixels) around the member at time t; the nearest sample within 0.5 s is used. */
function cropFor(boxes: ClipBoxes, member: string, t: number): { x: number; y: number; size: number } | null {
  const list = boxes.byMember.get(member);
  if (!list?.length) return null;
  let best = list[0];
  for (const s of list) if (Math.abs(s.t - t) < Math.abs(best.t - t)) best = s;
  if (Math.abs(best.t - t) > 0.5) return null;
  const [x0, y0, x1, y1] = best.box;
  const cx = ((x0 + x1) / 2) * boxes.width;
  const cy = ((y0 + y1) / 2) * boxes.height;
  const want = Math.max((x1 - x0) * boxes.width, (y1 - y0) * boxes.height) * 1.2;
  const size = Math.round(Math.min(Math.max(want, 120), Math.min(boxes.width, boxes.height)));
  const x = Math.round(Math.min(Math.max(cx - size / 2, 0), boxes.width - size));
  const y = Math.round(Math.min(Math.max(cy - size / 2, 0), boxes.height - size));
  return { x, y, size };
}

function ffmpegBin(): string {
  return process.env.KC_FFMPEG || 'ffmpeg';
}

// at most a few ffmpeg processes at once: a review grid asks for dozens of stills together
const MAX_JOBS = 4;
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_JOBS) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function run(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(/*turbopackIgnore: true*/ ffmpegBin(), args, { timeout: 30_000 }, (error, _out, stderr) => {
      if (error) reject(new Error(error.message.includes('ENOENT') ? 'ffmpeg를 찾지 못했어요. 설치하거나 KC_FFMPEG에 경로를 지정해 주세요.' : stderr || error.message));
      else resolve();
    });
  });
}

export type FrameResult = { ok: true; file: string } | { ok: false; status: number; error: string };

export async function snippetFrame(clipId: string, member: string, t: number): Promise<FrameResult> {
  const dir = reviewClipDir(clipId);
  if (!dir || !isValidMemberId(member) || !Number.isFinite(t) || t < 0 || t > 36_000) return { ok: false, status: 400, error: '요청 값이 올바르지 않아요.' };
  const tMs = Math.round(t * 1000);
  const cacheDir = path.join(mediaRoot(), 'cache', 'curation-frames', clipId);
  const out = path.join(cacheDir, `${member}_${tMs}.jpg`);
  try {
    await stat(out);
    return { ok: true, file: out };
  } catch {
    // not cached yet
  }
  const video = await videoOf(dir);
  if (!video) return { ok: false, status: 404, error: '원본 영상이 없어요.' };
  const boxes = await clipBoxes(dir);
  const crop = boxes ? cropFor(boxes, member, t) : null;
  if (!crop) return { ok: false, status: 404, error: '이 시점에 그 멤버가 보이지 않아요.' };
  await mkdir(cacheDir, { recursive: true });
  const tmp = `${out}.${process.pid}.${Date.now()}.tmp.jpg`;
  try {
    await slot(() =>
      run(['-v', 'error', '-ss', (tMs / 1000).toFixed(3), '-i', video, '-frames:v', '1', '-an', '-vf', `crop=${crop.size}:${crop.size}:${crop.x}:${crop.y},scale=${SIZE}:${SIZE}`, '-q:v', '5', '-y', tmp]),
    );
    await rename(tmp, out);
  } catch (error) {
    return { ok: false, status: 500, error: error instanceof Error ? error.message : '프레임을 만들지 못했어요.' };
  }
  return { ok: true, file: out };
}
