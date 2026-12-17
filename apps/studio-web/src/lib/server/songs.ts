import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AnalysisAudio } from '@kc/shared-domain';
import { mediaRoot } from './media.ts';
import { fitBpm } from '../create/grid.ts';
import { isValidSongId, parseBeats, slugify, songIdWithSuffix } from './songs-core.ts';

export { isValidSongId, parseBeats, slugify, songIdWithSuffix };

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

export const beatsPath = (songId: string) => path.join(songsDir(), songId, 'beats.json');

function shellQuote(value: string): string {
  return `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
}

/** `kc-analyze audio` command for this song (run from the repo root); paths are shown as they are on this machine. */
export function beatsCommand(songId: string, file: string): string {
  return `uv run --project services/analyzer kc-analyze audio ${shellQuote(file)} --out ${shellQuote(beatsPath(songId))}`;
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

export async function readBeats(songId: string): Promise<AnalysisAudio | null> {
  if (!isValidSongId(songId)) return null;
  try {
    const audio = parseBeats(JSON.parse(await readFile(beatsPath(songId), 'utf8')));
    const bpm = fitBpm(audio.beats);
    return bpm === null ? audio : { ...audio, bpm };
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

let uploadChain: Promise<unknown> = Promise.resolve();

function withUploadLock<T>(task: () => Promise<T>): Promise<T> {
  const run = uploadChain.then(task, task);
  uploadChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function sameFileBytes(file: string, data: Uint8Array): Promise<boolean> {
  try {
    const existing = await readFile(file);
    return existing.byteLength === data.byteLength && Buffer.compare(existing, data) === 0;
  } catch {
    return false;
  }
}

export async function saveUpload(fileName: string, data: Uint8Array): Promise<SongEntry> {
  const ext = path.extname(fileName).toLowerCase();
  if (!AUDIO_EXT.has(ext)) throw new RangeError('mp3, m4a, wav, ogg, flac 파일만 올릴 수 있어요.');
  if (data.byteLength === 0 || data.byteLength > MAX_UPLOAD_BYTES) throw new RangeError('파일 크기는 80MB 이하여야 해요.');
  const stem = path.basename(fileName, ext);
  const base = slugify(stem);

  return withUploadLock(async () => {
    await mkdir(audioDir(), { recursive: true });
    const existing = await listSongs();
    const byId = new Map<string, SongEntry[]>();
    for (const entry of existing) {
      const list = byId.get(entry.songId);
      if (list) list.push(entry);
      else byId.set(entry.songId, [entry]);
    }

    let songId: string | null = null;
    for (let n = 1; n < 1000; n++) {
      const candidate = songIdWithSuffix(base, n);
      const matches = byId.get(candidate);
      if (matches && matches.length > 0) {
        for (const entry of matches) {
          if (entry.bytes === data.byteLength && (await sameFileBytes(songFilePath(entry), data))) {
            return entry;
          }
        }
        continue;
      }
      // Never reuse an orphaned songs/<id>/beats.json directory for a newly uploaded audio file.
      if (await exists(beatsPath(candidate))) continue;
      songId = candidate;
      break;
    }

    if (!songId) throw new RangeError('같은 이름의 곡이 너무 많아요.');

    const target = path.join(audioDir(), `${songId}${ext}`);
    const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    try {
      await writeFile(tmp, data);
      await rename(tmp, target);
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
    await mkdir(path.join(songsDir(), songId), { recursive: true });
    const metaFile = path.join(songsDir(), songId, 'meta.json');
    await writeFile(metaFile, JSON.stringify({ title: stem }, null, 1));
    const song = await findSong(songId);
    if (!song) throw new Error('업로드한 파일을 찾지 못했어요.');
    return song;
  });
}

export const MAX_UPLOAD_MB = MAX_UPLOAD_BYTES / 1024 / 1024;

export async function writeBeats(songId: string, audio: AnalysisAudio): Promise<void> {
  if (!isValidSongId(songId)) throw new RangeError('invalid song id');
  const target = beatsPath(songId);
  const tmp = `${target}.${process.pid}.tmp`;
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(tmp, JSON.stringify(audio, null, 1));
  await rename(tmp, target);
}
