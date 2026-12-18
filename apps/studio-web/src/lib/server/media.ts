import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { emptyIds, makeDemoAnalysis, parseAnalysisV3, parseIdsV1, type AnalysisV3, type IdsV1 } from '@kc/shared-domain';

export const DEMO_CLIP_ID = 'demo';

export interface LibraryEntry {
  clipId: string;
  title: string;
  school: string | null;
  song: string | null;
  duration: number | null;
  members: number | null;
  total: number | null;
  /** when the analysis was last written (ms since epoch); null for the demo or when unknown */
  modified?: number | null;
  demo?: boolean;
  /** a kc-sheet-v1 count sheet exists for this clip */
  sheet?: boolean;
}

export function mediaRoot(): string {
  return process.env.KC_MEDIA_ROOT || path.join(os.homedir(), 'Desktop', 'KC-local');
}

export function libraryDir(): string {
  return path.join(mediaRoot(), 'library');
}

// YouTube ids may start with `-` or `_`. That is safe because a clip id only ever becomes a directory name below the
// library root; code that hands it to a command line must still pass it as `--flag=value` or after `--`.
const CLIP_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;

/** True for ids that cannot escape the library directory (no `..`, separators, NUL, or leading dot). */
export function isValidClipId(clipId: string): boolean {
  return CLIP_ID.test(clipId) && !clipId.includes('..');
}

/** Absolute directory of a clip; throws on invalid ids and double-checks containment. */
export function clipDir(clipId: string): string {
  if (!isValidClipId(clipId)) throw new Error('invalid clip id');
  const root = path.resolve(libraryDir());
  const dir = path.resolve(root, clipId);
  if (path.dirname(dir) !== root) throw new Error('invalid clip id');
  return dir;
}

let demoCache: AnalysisV3 | null = null;
export function demoAnalysis(): AnalysisV3 {
  demoCache ??= makeDemoAnalysis();
  return demoCache;
}

function demoEntry(): LibraryEntry {
  const a = demoAnalysis();
  return { clipId: DEMO_CLIP_ID, title: a.source.title ?? '데모', school: 'KC 스튜디오', song: '합성 시연 데이터', duration: a.source.duration, members: a.members.length, total: a.summary.total, demo: true };
}

function splitTitle(title: string): { school: string | null; song: string | null } {
  const parts = title.split(/\s+[—–-]\s+/);
  return parts.length >= 2 ? { school: parts[0].trim(), song: parts.slice(1).join(' — ').trim() } : { school: null, song: null };
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

function normalizeEntry(raw: unknown): LibraryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const clipId = text(r.clipId);
  if (!clipId || !isValidClipId(clipId)) return null;
  const title = text(r.title) ?? clipId;
  const guess = splitTitle(title);
  return {
    clipId,
    title,
    school: text(r.school) ?? guess.school,
    song: text(r.song) ?? guess.song,
    duration: num(r.duration),
    members: typeof r.members === 'number' ? num(r.members) : Array.isArray(r.members) ? r.members.length : null,
    total: num(r.total),
  };
}

async function scanLibrary(dir: string): Promise<LibraryEntry[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const entries: LibraryEntry[] = [];
  for (const name of names.sort()) {
    if (!isValidClipId(name)) continue;
    const file = path.join(dir, name, 'analysis.json');
    try {
      const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<AnalysisV3>;
      const title = raw.source?.title ?? name;
      const guess = splitTitle(title);
      entries.push({
        clipId: name,
        title,
        school: guess.school,
        song: guess.song,
        duration: num(raw.source?.duration),
        members: Array.isArray(raw.members) ? raw.members.length : null,
        total: num(raw.summary?.total),
      });
    } catch {
      // not an analyzed clip (or unreadable); skip
    }
  }
  return entries;
}

/** Library listing: `library/index.json`, else a scan of `library/*\/analysis.json`, else the built-in demo. */
export async function readLibrary(): Promise<LibraryEntry[]> {
  const dir = libraryDir();
  let entries: LibraryEntry[] = [];
  try {
    const raw: unknown = JSON.parse(await readFile(path.join(dir, 'index.json'), 'utf8'));
    if (Array.isArray(raw)) entries = raw.map(normalizeEntry).filter((e): e is LibraryEntry => e !== null);
  } catch {
    entries = [];
  }
  if (entries.length === 0) entries = await scanLibrary(dir);
  if (entries.length === 0) return [demoEntry()];
  return Promise.all(
    entries.map(async (e) => {
      const sheet = await stat(path.join(dir, e.clipId, 'sheet.json')).then(
        () => true,
        () => false,
      );
      try {
        return { ...e, sheet, modified: (await stat(path.join(dir, e.clipId, 'analysis.json'))).mtimeMs };
      } catch {
        return { ...e, sheet, modified: null };
      }
    }),
  );
}

/** Raw `analysis.json` text for a clip, or null. The built-in demo is served when no real clip has that id. */
export async function readAnalysisText(clipId: string): Promise<string | null> {
  if (!isValidClipId(clipId)) return null;
  try {
    return await readFile(path.join(clipDir(clipId), 'analysis.json'), 'utf8');
  } catch {
    return clipId === DEMO_CLIP_ID ? JSON.stringify(demoAnalysis()) : null;
  }
}

/** Parsed analysis (server-side use, e.g. to find the video filename). */
export async function readAnalysis(clipId: string): Promise<AnalysisV3 | null> {
  const t = await readAnalysisText(clipId);
  if (t === null) return null;
  try {
    return parseAnalysisV3(JSON.parse(t));
  } catch {
    return null;
  }
}

const VIDEO_FALLBACKS = ['video.mp4', 'video.mov', 'video.webm', 'video.mkv', 'video.m4v'];

interface CachedVideoFile {
  analysisMtimeMs: number | null;
  file: string;
}
const MAX_VIDEO_FILE_CACHE = 32;
const videoFileCache = new Map<string, CachedVideoFile>();
const videoFileInflight = new Map<string, Promise<string | null>>();

async function mtimeOrNull(file: string): Promise<number | null> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
}

/** Absolute path of the clip's video file, or null (the demo has none). Cached by `analysis.json` mtime. */
export async function findVideoFile(clipId: string): Promise<string | null> {
  if (!isValidClipId(clipId)) return null;
  const dir = clipDir(clipId);
  const analysisFile = path.join(dir, 'analysis.json');
  const analysisMtimeMs = await mtimeOrNull(analysisFile);

  const hit = videoFileCache.get(dir);
  if (hit && hit.analysisMtimeMs === analysisMtimeMs && (await exists(hit.file))) {
    // Refresh insertion order for LRU eviction.
    videoFileCache.delete(dir);
    videoFileCache.set(dir, hit);
    return hit.file;
  }

  const inflightKey = `${dir}|${analysisMtimeMs ?? 'none'}`;
  const pending = videoFileInflight.get(inflightKey);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    const candidates: string[] = [];
    if (analysisMtimeMs !== null) {
      try {
        const raw = JSON.parse(await readFile(analysisFile, 'utf8')) as { source?: { videoFile?: unknown } };
        const name = raw.source?.videoFile;
        if (typeof name === 'string' && name) candidates.push(path.basename(name.replace(/\\/g, '/')));
      } catch {
        // fall through to defaults
      }
    }
    const named = candidates[0];
    candidates.push(...VIDEO_FALLBACKS);
    let found: string | null = null;
    for (const name of candidates) {
      const file = path.join(dir, name);
      if (path.dirname(file) === dir && (await exists(file))) {
        found = file;
        break;
      }
    }
    if (!found) {
      // analysed elsewhere: the source video may still sit in `$KC_MEDIA_ROOT/corpus` under its own name
      const corpus = path.join(mediaRoot(), 'corpus');
      for (const name of [named, ...['.mp4', '.mov', '.webm', '.mkv', '.m4v'].map((ext) => `${clipId}${ext}`)]) {
        if (!name) continue;
        const file = path.join(corpus, name);
        if (path.dirname(file) === corpus && (await exists(file))) {
          found = file;
          break;
        }
      }
    }
    if (found) {
      videoFileCache.delete(dir);
      if (videoFileCache.size >= MAX_VIDEO_FILE_CACHE) {
        const oldest = videoFileCache.keys().next().value;
        if (oldest !== undefined) videoFileCache.delete(oldest);
      }
      videoFileCache.set(dir, { analysisMtimeMs, file: found });
    } else {
      videoFileCache.delete(dir);
    }
    return found;
  })().finally(() => {
    videoFileInflight.delete(inflightKey);
  });

  videoFileInflight.set(inflightKey, task);
  return task;
}

export async function findThumbFile(clipId: string): Promise<string | null> {
  if (!isValidClipId(clipId)) return null;
  const dir = clipDir(clipId);
  for (const name of ['thumb.jpg', 'thumb.jpeg', 'thumb.png']) {
    const file = path.join(dir, name);
    if (await exists(file)) return file;
  }
  return null;
}

function idsFile(clipId: string): string {
  // The built-in demo has no clip directory; keep its overrides next to the library instead.
  return clipId === DEMO_CLIP_ID && !existsSync(clipDir(clipId)) ? path.join(mediaRoot(), 'demo.ids.json') : path.join(clipDir(clipId), 'ids.json');
}

export async function readIds(clipId: string): Promise<IdsV1> {
  if (!isValidClipId(clipId)) return emptyIds();
  try {
    return parseIdsV1(JSON.parse(await readFile(idsFile(clipId), 'utf8')));
  } catch {
    return emptyIds();
  }
}

export async function writeIds(clipId: string, ids: IdsV1): Promise<void> {
  const file = idsFile(clipId);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(ids, null, 2) + '\n');
  await rename(tmp, file);
}

export async function clipExists(clipId: string): Promise<boolean> {
  if (!isValidClipId(clipId)) return false;
  if (clipId === DEMO_CLIP_ID) return true;
  return exists(path.join(clipDir(clipId), 'analysis.json'));
}
