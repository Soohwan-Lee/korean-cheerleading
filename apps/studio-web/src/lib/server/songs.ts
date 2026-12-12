import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AnalysisAudio } from '@kc/shared-domain';
import { mediaRoot } from './media';

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.aac']);
const MAX_UPLOAD_BYTES = 80 * 1024 * 1024;

export interface SongEntry {
  songId: string;
  title: string;
  file: string;
  bytes: number;
  hasBeats: boolean;
  /** exact shell command that produces the beats file, shown when it is missing */
  command: string;
}

export const audioDir = () => path.join(mediaRoot(), 'audio');
export const songsDir = () => path.join(mediaRoot(), 'songs');

/** File stem -> URL-safe id (keeps Hangul so Korean file names stay readable). */
export function slugify(stem: string): string {
  const slug = stem
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9\u3131-\u318e\uac00-\ud7a3]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'song';
}

export const isValidSongId = (id: string) => /^[a-z0-9\u3131-\u318e\uac00-\ud7a3-]{1,80}$/.test(id) && !id.includes('..');

export const beatsPath = (songId: string) => path.join(songsDir(), songId, 'beats.json');

function shellQuote(value: string): string {
  return `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
}

/** `kc-analyze audio` command for this song; paths are shown as they are on this machine. */
export function beatsCommand(songId: string, file: string): string {
  return `cd services/analyzer && uv run kc-analyze audio ${shellQuote(file)} --out ${shellQuote(beatsPath(songId))}`;
}

async function readTitle(songId: string, fallback: string): Promise<string> {
  try {
    const meta = JSON.parse(await readFile(path.join(songsDir(), songId, 'meta.json'), 'utf8')) as { title?: unknown };
    if (typeof meta.title === 'string' && meta.title.trim()) return meta.title.trim();
  } catch {
    /* no meta file */
  }
  return fallback;
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

export async function listSongs(): Promise<SongEntry[]> {
  let names: string[] = [];
  try {
    names = await readdir(audioDir());
  } catch {
    return [];
  }
  const songs: SongEntry[] = [];
  for (const name of names.sort()) {
    const ext = path.extname(name).toLowerCase();
    if (!AUDIO_EXT.has(ext) || name.startsWith('.')) continue;
    const file = path.join(audioDir(), name);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) continue;
    const songId = slugify(path.basename(name, ext));
    songs.push({
      songId,
      title: await readTitle(songId, path.basename(name, ext)),
      file: name,
      bytes: info.size,
      hasBeats: await exists(beatsPath(songId)),
      command: beatsCommand(songId, file),
    });
  }
  return songs;
}

export async function findSong(songId: string): Promise<SongEntry | null> {
  if (!isValidSongId(songId)) return null;
  return (await listSongs()).find((song) => song.songId === songId) ?? null;
}

export const songFilePath = (song: SongEntry) => path.join(audioDir(), song.file);

/** Checks the fields the generator needs; the file comes from `kc-analyze audio` (same fields as `kc-analysis-v3.audio`). */
export function parseBeats(value: unknown): AnalysisAudio {
  const o = value as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') throw new TypeError('beats.json must be an object');
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!finite(o.bpm) || o.bpm <= 0) throw new TypeError('beats.json: bpm must be a positive number');
  if (!Array.isArray(o.beats) || !o.beats.every(finite)) throw new TypeError('beats.json: beats must be numbers');
  if (!Array.isArray(o.counts) || o.counts.length === 0) throw new TypeError('beats.json: counts is empty');
  const counts = o.counts.map((c, i) => {
    const e = c as Record<string, unknown>;
    if (!e || !finite(e.t) || !Number.isInteger(e.bar) || !Number.isInteger(e.count) || (e.count as number) < 1 || (e.count as number) > 8) {
      throw new TypeError(`beats.json: counts[${i}] is invalid`);
    }
    return { t: e.t, bar: e.bar as number, count: e.count as number };
  });
  const sections = Array.isArray(o.sections)
    ? o.sections.flatMap((s) => {
        const e = s as Record<string, unknown>;
        return finite(e?.start) && finite(e?.end) && typeof e?.label === 'string' ? [{ start: e.start, end: e.end, label: e.label }] : [];
      })
    : undefined;
  return {
    bpm: o.bpm,
    beats: o.beats as number[],
    downbeats: Array.isArray(o.downbeats) ? (o.downbeats as unknown[]).filter(finite) : [],
    countOffset: finite(o.countOffset) ? o.countOffset : 0,
    counts,
    ...(sections ? { sections } : {}),
  };
}

export async function readBeats(songId: string): Promise<AnalysisAudio | null> {
  if (!isValidSongId(songId)) return null;
  try {
    return parseBeats(JSON.parse(await readFile(beatsPath(songId), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function audioMime(file: string): string {
  switch (path.extname(file).toLowerCase()) {
    case '.mp3': return 'audio/mpeg';
    case '.m4a': case '.aac': return 'audio/mp4';
    case '.wav': return 'audio/wav';
    case '.ogg': return 'audio/ogg';
    case '.flac': return 'audio/flac';
    default: return 'application/octet-stream';
  }
}

export async function saveUpload(fileName: string, data: Uint8Array): Promise<SongEntry> {
  const ext = path.extname(fileName).toLowerCase();
  if (!AUDIO_EXT.has(ext)) throw new RangeError('mp3, m4a, wav, ogg, flac 파일만 올릴 수 있어요.');
  if (data.byteLength === 0 || data.byteLength > MAX_UPLOAD_BYTES) throw new RangeError('파일 크기는 80MB 이하여야 해요.');
  const stem = path.basename(fileName, ext);
  const songId = slugify(stem);
  await mkdir(audioDir(), { recursive: true });
  const target = path.join(audioDir(), `${songId}${ext}`);
  const tmp = `${target}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, target);
  await mkdir(path.join(songsDir(), songId), { recursive: true });
  const metaFile = path.join(songsDir(), songId, 'meta.json');
  if (!(await exists(metaFile))) await writeFile(metaFile, JSON.stringify({ title: stem }, null, 1));
  const song = await findSong(songId);
  if (!song) throw new Error('업로드한 파일을 찾지 못했어요.');
  return song;
}

export const MAX_UPLOAD_MB = MAX_UPLOAD_BYTES / 1024 / 1024;
