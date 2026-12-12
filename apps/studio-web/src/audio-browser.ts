import {
  BAR_COUNTS,
  parseAudioAnalysis,
  type AudioAnalysisResult,
  type AudioBarFeature,
  type SectionType,
} from '../../../packages/shared-domain/src/index.ts';

/**
 * In-browser music analysis for KC Studio.
 *
 * Heuristic, dependency-free MIR pipeline (proposal-grade, not a substitute for the
 * `services/audio-analyzer` Beat This! + All-In-One path):
 *   1. mono mixdown → ~22 kHz decimation
 *   2. STFT (1024 / hop 256, Hann) → log-compressed spectral flux onset envelope
 *   3. tempo: onset autocorrelation over 90–175 BPM with harmonic support, then a
 *      fine comb/phase search for BPM + beat phase
 *   4. downbeat: low-band flux on 4-periodic beat candidates after music onset
 *   5. per 8-count bar: RMS energy, onset flux, beat×band profile → section + chorus motif
 */

export const BPM_RANGE = { min: 90, max: 175 } as const;
export const MIN_AUDIO_BARS = 4;
export const MAX_AUDIO_BARS = 8;

const TARGET_SAMPLE_RATE = 22_050;
const FFT_SIZE = 1024;
const HOP_SIZE = 256;
const ANALYSIS_MAX_SECONDS = 150;
const BAND_EDGES_HZ = [0, 200, 800, 3000, Infinity] as const;
const CHORUS_RELATIVE_ENERGY = 0.86;
const MOTIF_SIMILARITY = 0.8;

export interface AudioAnalysisDiagnostics {
  bpmConfidence: number;
  musicStartSeconds: number;
  analyzedSeconds: number;
  sampleRate: number;
  chorusBars: number[];
}

export interface BrowserAudioAnalysis {
  analysis: AudioAnalysisResult;
  diagnostics: AudioAnalysisDiagnostics;
}

export interface AnalyzeSignalOptions {
  title: string;
  maxBars?: number;
}

function round(value: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function percentile(values: ArrayLike<number>, p: number): number {
  if (values.length === 0) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[idx];
}

function interp(arr: ArrayLike<number>, pos: number): number {
  if (pos < 0 || pos > arr.length - 1) return 0;
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < arr.length ? arr[i] * (1 - f) + arr[i + 1] * f : arr[i];
}

/** In-place iterative radix-2 FFT. `re.length` must be a power of two. */
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(ang);
    const wStepIm = Math.sin(ang);
    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const vRe = re[b] * wRe - im[b] * wIm;
        const vIm = re[b] * wIm + im[b] * wRe;
        re[b] = re[a] - vRe;
        im[b] = im[a] - vIm;
        re[a] += vRe;
        im[a] += vIm;
        const nextRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextRe;
      }
    }
  }
}

function decimate(samples: Float32Array, sampleRate: number, maxSeconds: number): { data: Float32Array; rate: number } {
  const factor = Math.max(1, Math.round(sampleRate / TARGET_SAMPLE_RATE));
  const rate = sampleRate / factor;
  const outLen = Math.min(Math.floor(samples.length / factor), Math.floor(maxSeconds * rate));
  const data = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    let sum = 0;
    const base = i * factor;
    for (let k = 0; k < factor; k++) sum += samples[base + k];
    data[i] = sum / factor;
  }
  return { data, rate };
}

interface FrameFeatures {
  frameRate: number;
  frameOffsetSeconds: number;
  rms: Float64Array;
  onset: Float64Array;
  lowOnset: Float64Array;
  bands: Float64Array[];
}

function computeFrameFeatures(data: Float32Array, rate: number): FrameFeatures {
  const nFrames = Math.floor((data.length - FFT_SIZE) / HOP_SIZE) + 1;
  if (nFrames < 64) {
    throw new RangeError('음원이 너무 짧아 박자를 분석할 수 없습니다.');
  }
  const hann = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));

  const binHz = rate / FFT_SIZE;
  const halfBins = FFT_SIZE / 2;
  const lowBinMax = Math.max(2, Math.round(150 / binHz));
  const bandOf = new Int8Array(halfBins);
  for (let b = 0; b < halfBins; b++) {
    const hz = b * binHz;
    let band = 0;
    while (band < BAND_EDGES_HZ.length - 2 && hz >= BAND_EDGES_HZ[band + 1]) band++;
    bandOf[b] = band;
  }

  const rms = new Float64Array(nFrames);
  const flux = new Float64Array(nFrames);
  const lowFlux = new Float64Array(nFrames);
  const bands = Array.from({ length: BAND_EDGES_HZ.length - 1 }, () => new Float64Array(nFrames));
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  let prev = new Float64Array(halfBins);
  let curr = new Float64Array(halfBins);

  for (let f = 0; f < nFrames; f++) {
    const offset = f * HOP_SIZE;
    let sq = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = data[offset + i];
      sq += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(sq / FFT_SIZE);
    fftInPlace(re, im);

    let fx = 0;
    let lowFx = 0;
    for (let b = 1; b < halfBins; b++) {
      const power = re[b] * re[b] + im[b] * im[b];
      const mag = Math.log1p(100 * Math.sqrt(power));
      curr[b] = mag;
      bands[bandOf[b]][f] += power;
      if (f > 0) {
        const d = mag - prev[b];
        if (d > 0) {
          fx += d;
          if (b <= lowBinMax) lowFx += d;
        }
      }
    }
    flux[f] = fx;
    lowFlux[f] = lowFx;
    [prev, curr] = [curr, prev];
  }

  const frameRate = rate / HOP_SIZE;
  const localMean = (src: Float64Array): Float64Array => {
    const win = Math.max(3, Math.round(frameRate * 0.4));
    const out = new Float64Array(src.length);
    let acc = 0;
    for (let i = 0; i < src.length; i++) {
      acc += src[i];
      if (i >= win) acc -= src[i - win];
      const mean = acc / Math.min(i + 1, win);
      out[i] = Math.max(0, src[i] - mean);
    }
    const peak = percentile(out, 0.995) || 1;
    for (let i = 0; i < out.length; i++) out[i] = Math.min(1.5, out[i] / peak);
    return out;
  };

  return {
    frameRate,
    frameOffsetSeconds: FFT_SIZE / 2 / rate,
    rms,
    onset: localMean(flux),
    lowOnset: localMean(lowFlux),
    bands,
  };
}

function estimateTempo(
  onset: Float64Array,
  lowOnset: Float64Array,
  frameRate: number,
): { bpm: number; phaseFrames: number; confidence: number } {
  const lagMin = Math.floor((60 * frameRate) / BPM_RANGE.max);
  const lagMax = Math.ceil((60 * frameRate) / BPM_RANGE.min);
  const n = onset.length;
  const ac = new Float64Array(2 * lagMax + 2);
  for (let lag = 1; lag < ac.length && lag < n; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += onset[i] * onset[i + lag];
    ac[lag] = s / (n - lag);
  }

  const scores: number[] = [];
  let bestLag = lagMin;
  let bestScore = -Infinity;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const bpm = (60 * frameRate) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    const score = (ac[lag] + 0.5 * ac[Math.min(ac.length - 1, 2 * lag)]) * (0.6 + 0.4 * prior);
    scores.push(score);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  // Parabolic refinement of the autocorrelation peak
  let lagF = bestLag;
  if (bestLag > lagMin && bestLag < lagMax) {
    const a = ac[bestLag - 1];
    const b = ac[bestLag];
    const c = ac[bestLag + 1];
    const denom = a - 2 * b + c;
    if (denom < 0) lagF = bestLag + (0.5 * (a - c)) / denom;
  }
  const coarseBpm = (60 * frameRate) / lagF;
  const median = percentile(scores, 0.5);
  const confidence = bestScore > 0 ? clamp01((bestScore - median) / bestScore) : 0;

  // Fine comb + phase search around the coarse estimate. Beat phase leans on low-band
  // (kick) flux so bright off-beat hats do not pull the grid half a beat early/late.
  const phaseEnv = new Float64Array(n);
  for (let i = 0; i < n; i++) phaseEnv[i] = onset[i] + 1.5 * lowOnset[i];
  let best = { bpm: coarseBpm, phase: 0, score: -Infinity };
  const lo = Math.max(BPM_RANGE.min, coarseBpm - 2);
  const hi = Math.min(BPM_RANGE.max, coarseBpm + 2);
  for (let bpm = lo; bpm <= hi + 1e-9; bpm += 0.05) {
    const period = (60 * frameRate) / bpm;
    for (let phase = 0; phase < period; phase += 0.5) {
      let s = 0;
      let count = 0;
      for (let pos = phase; pos < n - 1; pos += period) {
        s += interp(phaseEnv, pos);
        count++;
      }
      const score = count ? s / count : 0;
      if (score > best.score) best = { bpm, phase, score };
    }
  }

  return {
    bpm: Math.min(BPM_RANGE.max, Math.max(BPM_RANGE.min, round(best.bpm, 1))),
    phaseFrames: best.phase,
    confidence: round(confidence, 2),
  };
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

function assignSections(energies: readonly number[]): { sections: SectionType[]; chorus: boolean[] } {
  const n = energies.length;
  const maxE = Math.max(...energies, 1e-9);
  const rel = energies.map((e) => e / maxE);
  let chorus = rel.map((r) => r >= CHORUS_RELATIVE_ENERGY);
  const maxChorus = Math.max(1, Math.ceil(n / 2));
  if (chorus.filter(Boolean).length > maxChorus) {
    const keep = new Set(
      rel
        .map((r, i) => ({ r, i }))
        .sort((a, b) => b.r - a.r)
        .slice(0, maxChorus)
        .map(({ i }) => i),
    );
    chorus = chorus.map((_, i) => keep.has(i));
  }

  const sections: SectionType[] = rel.map((r, i) => {
    if (chorus[i]) return 'chorus';
    if (i + 1 < n && chorus[i + 1]) return i === 0 && r < 0.55 ? 'intro' : 'pre-chorus';
    if (i === 0 && r < 0.55) return 'intro';
    if (i === n - 1 && n >= 5 && r < 0.7 && (chorus[i - 1] || r < rel[i - 1])) return 'outro';
    return 'verse';
  });
  return { sections, chorus };
}

/**
 * Pure analysis on a mono PCM signal. Exposed for Node tests; the browser entry point is
 * {@link analyzeAudioFile}.
 */
export function analyzeMonoSignal(
  samples: Float32Array,
  sampleRate: number,
  options: AnalyzeSignalOptions,
): BrowserAudioAnalysis {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('sampleRate must be positive');
  const maxBars = Math.min(MAX_AUDIO_BARS, Math.max(MIN_AUDIO_BARS, options.maxBars ?? MAX_AUDIO_BARS));
  const durationSeconds = samples.length / sampleRate;
  const { data, rate } = decimate(samples, sampleRate, ANALYSIS_MAX_SECONDS);
  const features = computeFrameFeatures(data, rate);
  const { frameRate, frameOffsetSeconds, rms, onset, lowOnset, bands } = features;
  const frameTime = (frame: number) => frame / frameRate + frameOffsetSeconds;
  const analyzedSeconds = data.length / rate;

  const tempo = estimateTempo(onset, lowOnset, frameRate);
  const periodFrames = (60 * frameRate) / tempo.bpm;
  const beatSeconds = 60 / tempo.bpm;

  const rmsP95 = percentile(rms, 0.95) || 1e-9;
  const startFrame = rms.findIndex((v) => v >= rmsP95 * 0.12);
  const musicStartSeconds = startFrame < 0 ? 0 : frameTime(startFrame);

  // First beat at/after music onset, then choose the strongest 4-periodic low-band downbeat
  let k0 = 0;
  while (frameTime(tempo.phaseFrames + k0 * periodFrames) < musicStartSeconds - beatSeconds * 0.25) k0++;
  let bestShift = 0;
  let bestShiftScore = -Infinity;
  for (let shift = 0; shift < 4; shift++) {
    let s = 0;
    let count = 0;
    for (let k = k0 + shift; ; k += 4) {
      const pos = tempo.phaseFrames + k * periodFrames;
      if (pos >= lowOnset.length - 1) break;
      s += interp(lowOnset, pos) + 0.35 * interp(onset, pos);
      count++;
    }
    const score = count ? s / count : -Infinity;
    if (score > bestShiftScore + 1e-9) {
      bestShiftScore = score;
      bestShift = shift;
    }
  }
  const startSeconds = round(Math.max(0, frameTime(tempo.phaseFrames + (k0 + bestShift) * periodFrames)), 3);

  const barSeconds = BAR_COUNTS * beatSeconds;
  const coverEnd = Math.min(durationSeconds, analyzedSeconds);
  const available = Math.floor((coverEnd - startSeconds) / barSeconds + 1e-6);
  if (available < MIN_AUDIO_BARS) {
    throw new RangeError(
      `음원에서 ${MIN_AUDIO_BARS}마디(8카운트×${MIN_AUDIO_BARS}, 약 ${Math.ceil(barSeconds * MIN_AUDIO_BARS)}초) 이상을 찾지 못했습니다.`,
    );
  }
  const barCount = Math.min(maxBars, available);

  interface BarRaw {
    start: number;
    end: number;
    rmsEnergy: number;
    onsetMean: number;
    profile: number[];
  }
  const raw: BarRaw[] = Array.from({ length: barCount }, (_, i) => {
    const start = startSeconds + i * barSeconds;
    const end = start + barSeconds;
    const f0 = Math.max(0, Math.ceil((start - frameOffsetSeconds) * frameRate));
    const f1 = Math.min(rms.length, Math.ceil((end - frameOffsetSeconds) * frameRate));
    let sq = 0;
    let on = 0;
    const profile = Array<number>(BAR_COUNTS * bands.length).fill(0);
    for (let f = f0; f < f1; f++) {
      sq += rms[f] * rms[f];
      on += onset[f];
      const beat = Math.min(BAR_COUNTS - 1, Math.floor((frameTime(f) - start) / beatSeconds));
      for (let b = 0; b < bands.length; b++) profile[beat * bands.length + b] += Math.sqrt(bands[b][f]);
    }
    const count = Math.max(1, f1 - f0);
    return { start, end, rmsEnergy: Math.sqrt(sq / count), onsetMean: on / count, profile };
  });

  const energies = raw.map((b) => clamp01(b.rmsEnergy / (rmsP95 * 0.92)));
  const maxOnset = Math.max(...raw.map((b) => b.onsetMean), 1e-9);
  const { sections, chorus } = assignSections(energies);

  const chorusIdx = chorus.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
  const anchor = chorusIdx.reduce((best, i) => (energies[i] > energies[best] ? i : best), chorusIdx[0] ?? 0);
  const motifIds = raw.map((bar, i) =>
    chorus[i] && (i === anchor || cosine(bar.profile, raw[anchor].profile) >= MOTIF_SIMILARITY) ? 'M1' : null,
  );

  const bars: AudioBarFeature[] = raw.map((bar, i) => ({
    barIndex: i,
    startSeconds: round(bar.start),
    endSeconds: round(bar.end),
    section: sections[i],
    energy: round(energies[i]),
    onsetDensity: round(clamp01(bar.onsetMean / maxOnset)),
    motifId: motifIds[i],
  }));

  const analysis = parseAudioAnalysis({
    schema: 'kc-audio-analysis-v1',
    title: options.title.trim() || '업로드 음원',
    bpm: tempo.bpm,
    startSeconds,
    durationSeconds: round(Math.max(durationSeconds, bars[bars.length - 1].endSeconds), 3),
    bars,
  });

  return {
    analysis,
    diagnostics: {
      bpmConfidence: tempo.confidence,
      musicStartSeconds: round(musicStartSeconds),
      analyzedSeconds: round(analyzedSeconds, 1),
      sampleRate: round(rate, 1),
      chorusBars: chorusIdx,
    },
  };
}

export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, '').replace(/[_]+/g, ' ').trim();
  return (base || '업로드 음원').slice(0, 60);
}

export function mixToMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  if (channels === 1) return buffer.getChannelData(0).slice();
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < channels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels;
  }
  return out;
}

export async function decodeAudioBlob(blob: Blob): Promise<AudioBuffer> {
  const bytes = await blob.arrayBuffer();
  const Offline =
    globalThis.OfflineAudioContext ??
    (globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Offline) throw new Error('이 브라우저는 Web Audio 디코딩을 지원하지 않습니다.');
  const ctx = new Offline(1, 1, 44_100);
  try {
    return await ctx.decodeAudioData(bytes);
  } catch {
    throw new Error('음원을 디코딩할 수 없습니다. MP3/WAV/M4A 파일인지 확인하세요.');
  }
}

export async function analyzeAudioFile(file: File, maxBars = MAX_AUDIO_BARS): Promise<BrowserAudioAnalysis> {
  const buffer = await decodeAudioBlob(file);
  // Yield once so the UI can paint the "analyzing" state before the CPU-bound pass
  await new Promise((resolve) => setTimeout(resolve, 0));
  return analyzeMonoSignal(mixToMono(buffer), buffer.sampleRate, {
    title: titleFromFileName(file.name),
    maxBars,
  });
}

/** Thin wrapper that keeps an <audio> element aligned to the 8-count beat grid. */
export class AudioTransport {
  readonly element: HTMLAudioElement;
  private url: string | null = null;

  constructor(element: HTMLAudioElement) {
    this.element = element;
  }

  get loaded(): boolean {
    return this.url !== null;
  }

  get playing(): boolean {
    return this.loaded && !this.element.paused && !this.element.ended;
  }

  load(file: Blob): void {
    this.unload();
    this.url = URL.createObjectURL(file);
    this.element.preload = 'auto';
    this.element.src = this.url;
    this.element.load();
  }

  unload(): void {
    this.element.pause();
    if (this.url) {
      this.element.removeAttribute('src');
      this.element.load();
      URL.revokeObjectURL(this.url);
    }
    this.url = null;
  }

  static timeForBeat(beat: number, analysis: Pick<AudioAnalysisResult, 'bpm' | 'startSeconds'>): number {
    return analysis.startSeconds + (beat * 60) / analysis.bpm;
  }

  beatAt(analysis: Pick<AudioAnalysisResult, 'bpm' | 'startSeconds'>): number {
    return ((this.element.currentTime - analysis.startSeconds) * analysis.bpm) / 60;
  }

  seekToBeat(beat: number, analysis: Pick<AudioAnalysisResult, 'bpm' | 'startSeconds'>): void {
    if (!this.loaded) return;
    const target = AudioTransport.timeForBeat(beat, analysis);
    const max = Number.isFinite(this.element.duration) ? this.element.duration : target;
    this.element.currentTime = Math.max(0, Math.min(max, target));
  }

  async play(): Promise<boolean> {
    if (!this.loaded) return false;
    try {
      await this.element.play();
      return true;
    } catch {
      return false;
    }
  }

  pause(): void {
    this.element.pause();
  }
}
