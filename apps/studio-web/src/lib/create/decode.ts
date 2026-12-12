/** Browser-only: fetch + decode a song into mono samples (used for loudness-per-8-count and the waveform lane). */
export interface DecodedSong {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
}

export async function decodeSong(url: string, signal?: AbortSignal): Promise<DecodedSong> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`audio ${response.status}`);
  const data = await response.arrayBuffer();
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctor();
  try {
    const buffer = await ctx.decodeAudioData(data);
    const mono = new Float32Array(buffer.length);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const channel = buffer.getChannelData(c);
      for (let i = 0; i < channel.length; i++) mono[i] += channel[i] / buffer.numberOfChannels;
    }
    return { samples: mono, sampleRate: buffer.sampleRate, duration: buffer.duration };
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

/** Max |sample| per slice, scaled 0..1 against the loudest slice. */
export function peaksPerSlice(samples: Float32Array, sampleRate: number, times: readonly number[], endTime: number): number[] {
  const peaks = times.map((start, i) => {
    const from = Math.max(0, Math.floor(start * sampleRate));
    const to = Math.min(samples.length, Math.floor((times[i + 1] ?? endTime) * sampleRate));
    let max = 0;
    for (let s = from; s < to; s++) max = Math.max(max, Math.abs(samples[s]));
    return max;
  });
  const top = Math.max(...peaks, 1e-6);
  return peaks.map((p) => p / top);
}

/** Waveform columns for a time-linear axis: one normalised peak per pixel (sqrt-compressed so quiet parts stay visible). */
export function waveformColumns(samples: Float32Array, sampleRate: number, pxPerSec: number, widthPx: number): Float32Array {
  const out = new Float32Array(widthPx);
  const perPx = sampleRate / pxPerSec;
  let top = 1e-6;
  for (let x = 0; x < widthPx; x++) {
    const from = Math.floor(x * perPx);
    const to = Math.min(samples.length, Math.floor((x + 1) * perPx));
    let max = 0;
    for (let i = from; i < to; i++) {
      const v = Math.abs(samples[i]);
      if (v > max) max = v;
    }
    out[x] = max;
    if (max > top) top = max;
  }
  for (let x = 0; x < widthPx; x++) out[x] = Math.sqrt(out[x] / top);
  return out;
}
