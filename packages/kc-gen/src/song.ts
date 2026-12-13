import {
  BAR_COUNTS,
  type AnalysisAudio,
  type AudioSection,
  type AudioAnalysisResult,
  type AudioBarFeature,
  type Routine,
  type SectionType,
} from "../../shared-domain/src/index.ts";
import type { Difficulty } from "./generate.ts";
import { MAX_SONG_BARS, generateRoutineFromAudio } from "./routine.ts";

/**
 * Song-grid layer: turns a measured beat grid (`kc-analysis-v3.audio`) plus a per-block
 * loudness curve into a routine whose 8-counts sit exactly on the song's real counts.
 * Everything here is rule-based and deterministic; no learned model is involved.
 */

export interface SongBlock {
  /** 0-based 8-count block index on the song grid. */
  index: number;
  /** Time (s) of each of the 8 counts. Missing tail counts are extrapolated at the local period. */
  counts: number[];
  start: number;
  end: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Group `audio.counts` into complete 8-count blocks; a block needs at least 4 measured counts. */
export function songBlocks(
  audio: Pick<AnalysisAudio, "bpm" | "counts">,
  maxBars: number = MAX_SONG_BARS,
): SongBlock[] {
  const byBar = new Map<number, Map<number, number>>();
  for (const entry of audio.counts) {
    let bar = byBar.get(entry.bar);
    if (!bar) byBar.set(entry.bar, (bar = new Map()));
    bar.set(entry.count, entry.t);
  }

  const all = [...audio.counts].sort((a, b) => a.t - b.t);
  const gaps = all.slice(1).map((c, i) => c.t - all[i].t).filter((g) => g > 0.05 && g < 2);
  const period = median(gaps) || 60 / audio.bpm;

  const blocks: SongBlock[] = [];
  for (const barIndex of [...byBar.keys()].sort((a, b) => a - b)) {
    const bar = byBar.get(barIndex)!;
    if (bar.size < BAR_COUNTS / 2) continue;
    const firstCount = Math.min(...bar.keys());
    // A block must start on count 1 (count 2-8 would shift every later 8-count).
    if (blocks.length === 0 && firstCount !== 1) continue;
    const counts: number[] = [];
    for (let c = 1; c <= BAR_COUNTS; c++) {
      const measured = bar.get(c);
      counts.push(measured ?? (counts.length ? counts[counts.length - 1] + period : 0));
    }
    blocks.push({ index: blocks.length, counts, start: counts[0], end: counts[BAR_COUNTS - 1] + period });
    if (blocks.length >= maxBars) break;
  }
  for (let i = 0; i < blocks.length - 1; i++) blocks[i].end = blocks[i + 1].start;
  return blocks;
}

/** Flattened time of every count of every block (`length = blocks * 8`). */
export function songCountTimes(blocks: readonly SongBlock[]): number[] {
  return blocks.flatMap((block) => block.counts);
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export interface BlockLabel {
  section: SectionType;
  motifId: string | null;
}

/**
 * Energy -> section labels. Loud runs (>= 2 blocks) become choruses, the block before a chorus
 * is a pre-chorus, the first quiet block an intro and the last quiet block an outro.
 * Chorus blocks alternate motifs M1/M2 inside a run and every run reuses them, so repeated
 * choruses get identical upper-body phrases.
 */
export function classifyBlocks(energy: readonly number[]): BlockLabel[] {
  const n = energy.length;
  if (n === 0) return [];
  const smooth = energy.map((e, i) => {
    const prev = energy[Math.max(0, i - 1)];
    const next = energy[Math.min(n - 1, i + 1)];
    return (prev + 4 * e + next) / 6;
  });
  const sorted = [...smooth].sort((a, b) => a - b);
  const high = quantile(sorted, 0.55);

  const isHigh = smooth.map((e) => e >= high && e > 0.05);
  // Drop single-block spikes: a chorus has to last at least two blocks.
  if (n >= 4) {
    for (let i = 0; i < n; i++) {
      if (!isHigh[i]) continue;
      const left = i > 0 && isHigh[i - 1];
      const right = i < n - 1 && isHigh[i + 1];
      if (!left && !right) isHigh[i] = false;
    }
  }

  const labels: BlockLabel[] = Array.from({ length: n }, () => ({ section: "verse" as SectionType, motifId: null }));
  let runPosition = 0;
  for (let i = 0; i < n; i++) {
    if (isHigh[i]) {
      labels[i] = { section: "chorus", motifId: runPosition % 2 === 0 ? "M1" : "M2" };
      runPosition++;
    } else {
      runPosition = 0;
    }
  }
  for (let i = 1; i < n; i++) {
    if (labels[i].section === "verse" && isHigh[i + 1]) labels[i] = { section: "pre-chorus", motifId: null };
  }
  if (labels[0].section !== "chorus") labels[0] = { section: "intro", motifId: null };
  if (n >= 6 && labels[n - 1].section === "verse") labels[n - 1] = { section: "outro", motifId: null };
  return labels;
}

/** Per-block loudness (0..1) from mono samples: RMS per block, rank-normalised so quiet songs still spread. */
export function blockEnergy(
  samples: ArrayLike<number>,
  sampleRate: number,
  blocks: readonly SongBlock[],
): number[] {
  const rms = blocks.map((block) => {
    const from = Math.max(0, Math.floor(block.start * sampleRate));
    const to = Math.min(samples.length, Math.floor(block.end * sampleRate));
    if (to <= from) return 0;
    let sum = 0;
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / (to - from));
  });
  const lo = Math.min(...rms);
  const hi = Math.max(...rms);
  if (!(hi > lo)) return rms.map(() => 0.5);
  return rms.map((v) => (v - lo) / (hi - lo));
}

/**
 * Stand-in loudness per 8-count for songs whose audio is not available (or could not be decoded): the analyzer's
 * structural sections (`audio.sections`, anonymous labels) are read so that the label that fills most of the song
 * is the "main" part (loud), labels of comparable length are mid, short ones quiet. Without sections the song
 * alternates two quiet and two loud 8-counts. A proposal, not a measurement: it is only used when no audio energy exists.
 */
export function fallbackBlockEnergy(blocks: readonly SongBlock[], sections?: readonly AudioSection[]): number[] {
  const usable = (sections ?? []).filter((s) => s.end > s.start);
  const total = new Map<string, number>();
  for (const s of usable) total.set(s.label, (total.get(s.label) ?? 0) + (s.end - s.start));
  if (total.size >= 2) {
    const longest = Math.max(...total.values());
    const level = (label: string) => {
      const d = total.get(label) ?? 0;
      return d >= 0.95 * longest ? 0.9 : d >= 0.5 * longest ? 0.7 : 0.3;
    };
    return blocks.map((b) => {
      const mid = (b.start + b.end) / 2;
      const hit = usable.find((s) => mid >= s.start && mid < s.end) ?? usable[usable.length - 1];
      return level(hit.label);
    });
  }
  return blocks.map((_, i) => (Math.floor(i / 2) % 2 === 0 ? 0.3 : 0.85));
}

export interface SongAnalysisOptions {
  title: string;
  /** Per-block loudness 0..1; defaults to a flat 0.5 (all verses). */
  energy?: readonly number[];
  /** Per-block onset density 0..1; defaults to a loudness-derived value. */
  onsetDensity?: readonly number[];
}

export function songToAudioAnalysis(
  audio: Pick<AnalysisAudio, "bpm" | "counts">,
  blocks: readonly SongBlock[],
  options: SongAnalysisOptions,
): AudioAnalysisResult {
  if (blocks.length === 0) throw new RangeError("노래에서 8카운트 마디를 찾지 못했습니다.");
  const energy = blocks.map((_, i) => clamp01(options.energy?.[i] ?? 0.5));
  const labels = classifyBlocks(energy);
  const bars: AudioBarFeature[] = blocks.map((block, i) => ({
    barIndex: i,
    startSeconds: block.start,
    endSeconds: Math.max(block.end, block.start + 0.1),
    section: labels[i].section,
    energy: energy[i],
    onsetDensity: clamp01(options.onsetDensity?.[i] ?? 0.3 + 0.5 * energy[i]),
    motifId: labels[i].motifId,
  }));
  return {
    schema: "kc-audio-analysis-v1",
    title: options.title,
    bpm: audio.bpm,
    startSeconds: blocks[0].start,
    durationSeconds: Math.max(blocks[blocks.length - 1].end - blocks[0].start, 0.1),
    bars,
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

export interface SongRoutineOptions extends SongAnalysisOptions {
  seed: number | string;
  members: readonly string[];
  difficulty?: Difficulty;
  maxBars?: number;
}

export interface SongRoutine {
  routine: Routine;
  blocks: SongBlock[];
  /** Time (s) of each count of the routine (`length = bars * 8`). */
  countTimes: number[];
  analysis: AudioAnalysisResult;
}

/** Real-grid generation: block i of the song becomes bar i of the routine. */
export function generateSongRoutine(
  audio: Pick<AnalysisAudio, "bpm" | "counts">,
  options: SongRoutineOptions,
): SongRoutine {
  const blocks = songBlocks(audio, options.maxBars ?? MAX_SONG_BARS);
  const analysis = songToAudioAnalysis(audio, blocks, options);
  const routine = generateRoutineFromAudio(analysis, {
    seed: options.seed,
    members: options.members,
    difficulty: options.difficulty,
    title: options.title,
    maxBars: blocks.length,
  });
  return { routine, blocks, countTimes: songCountTimes(blocks), analysis };
}
