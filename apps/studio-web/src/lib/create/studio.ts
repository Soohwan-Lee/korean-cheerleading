/**
 * Pure helpers and shared UI types for the `/create` choreography studio page.
 *
 * Keeps non-React domain glue (song selection, count-1 phase math, waveform slice
 * calculation, keyboard seek stepping, and stage status messaging) testable outside
 * the browser.
 */

import { BAR_COUNTS, type AnalysisAudio, type MotionLibrary } from '@kc/shared-domain';
import type { SongBlock } from '@kc/gen';
import { peaksPerSlice, type DecodedSong } from './decode.ts';

export interface SongInfo {
  songId: string;
  title: string;
  hasBeats: boolean;
  command: string;
}

export type BeatGridState =
  | { status: 'loading' }
  | { status: 'ready'; audio: AnalysisAudio; source: 'analyzer' | 'estimate' }
  | { status: 'missing' }
  | { status: 'error'; message: string };

export type MotionLibState =
  | { status: 'loading' }
  | { status: 'ready'; library: MotionLibrary; provisional: boolean; curated: boolean }
  | { status: 'missing'; command: string; message: string }
  | { status: 'error'; message: string };

export interface CountSelection {
  bar: number;
  count: number;
  track: 'upper' | 'lower';
}

export type Looseness = 'tight' | 'mid' | 'loose';

/** Realizer member-variation spread mapped from the three UI looseness presets. */
export const SPREAD: Record<Looseness, number> = { tight: 0.1, mid: 0.5, loose: 1 };

export const LOOSENESS_LABEL: Record<Looseness, string> = {
  tight: '칼군무',
  mid: '보통',
  loose: '느슨',
};

export const PLAYBACK_RATES = [0.5, 0.75, 1] as const;

/**
 * Chooses which song should be active after `/api/songs` loads:
 * explicit request > existing selection > URL query match > first song with beats > first song.
 */
export function pickInitialSongId(
  songs: readonly SongInfo[],
  current: string | null,
  wanted: string | null,
  explicit?: string,
): string | null {
  if (explicit) return explicit;
  if (current) return current;
  return (
    songs.find((s) => s.songId === wanted)?.songId ??
    (songs.find((s) => s.hasBeats) ?? songs[0])?.songId ??
    null
  );
}

/** Shifts a count-1 beat offset (0..7) by `delta`, wrapping negative steps cleanly. */
export function shiftCountOffset(currentOffset: number, delta: number): number {
  return (((currentOffset + delta) % BAR_COUNTS) + BAR_COUNTS) % BAR_COUNTS;
}

/**
 * Computes 4 waveform peak slices per count so the audio timeline reads as a continuous
 * waveform instead of one coarse block per beat.
 */
export function computeFinePeaks(
  decoded: DecodedSong | null,
  blocks: readonly Pick<SongBlock, 'end'>[],
  countTimes: readonly number[],
): number[] | null {
  if (!decoded || !blocks.length) return null;
  const end = blocks[blocks.length - 1].end;
  const fine = countTimes.flatMap((t, k) => {
    const next = countTimes[k + 1] ?? end;
    return [0, 1, 2, 3].map((j) => t + ((next - t) * j) / 4);
  });
  return peaksPerSlice(decoded.samples, decoded.sampleRate, fine, end);
}

/**
 * Computes the target playback time for Left/Right arrow shortcuts (1 count, or 1 full
 * 8-count bar when Shift is held). Returns `null` when there are no count timestamps.
 */
export function nextSeekTarget(
  currentIndex: number,
  key: 'ArrowLeft' | 'ArrowRight',
  shiftKey: boolean,
  countTimes: readonly number[],
): number | null {
  if (!countTimes.length) return null;
  const step = (key === 'ArrowRight' ? 1 : -1) * (shiftKey ? BAR_COUNTS : 1);
  const target = Math.max(0, currentIndex) + step;
  return countTimes[Math.min(Math.max(0, target), countTimes.length - 1)];
}

/**
 * Returns the centered status overlay copy for the stage while songs, beats, or the
 * motion library are still loading, or `null` once the stage can render silhouettes.
 */
export function stageStatusMessage(params: {
  motionStatus: MotionLibState['status'];
  hasAudioGrid: boolean;
  ready: boolean;
  hasSong: boolean;
  gridStatus: BeatGridState['status'];
  hasRealization: boolean;
}): string | null {
  const { motionStatus, hasAudioGrid, ready, hasSong, gridStatus, hasRealization } = params;
  if (motionStatus === 'loading' || (hasAudioGrid && !ready)) return '박자와 동작 데이터를 불러오는 중…';
  if (!hasSong) return '위에서 노래를 올리면 8카운트 안무가 만들어져요';
  if (gridStatus === 'loading') return '박자를 불러오는 중…';
  if (hasAudioGrid && !hasRealization && motionStatus === 'ready') return '안무를 만드는 중…';
  return null;
}

/** Triggers a client-side file download from an in-memory text payload. */
export function downloadTextFile(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
