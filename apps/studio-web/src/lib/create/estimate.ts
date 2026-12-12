import type { AnalysisAudio } from '@kc/shared-domain';

/**
 * Quick in-browser onset/tempo estimate used ONLY when `kc-analyze audio` output is missing.
 * It is a rough fallback (autocorrelation of an onset envelope, one global tempo, no tempo changes)
 * and the UI labels it "임시 추정". The analyzer's beat-this result is the intended source.
 */
export function estimateBeats(samples: ArrayLike<number>, sampleRate: number): AnalysisAudio | null {
  const hop = Math.max(1, Math.round(sampleRate * 0.01));
  const frames = Math.floor((samples.length - 1) / hop);
  if (frames < 300) return null;

  // high-emphasis energy: RMS of the first difference per hop, then log-compressed positive flux
  const energy = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const from = f * hop;
    for (let i = from + 1; i < from + hop; i++) {
      const d = samples[i] - samples[i - 1];
      sum += d * d;
    }
    energy[f] = Math.sqrt(sum / hop);
  }
  const onset = new Float64Array(frames);
  let prev = Math.log(energy[0] + 1e-5);
  for (let f = 1; f < frames; f++) {
    const cur = Math.log(energy[f] + 1e-5);
    onset[f] = Math.max(0, cur - prev);
    prev = cur;
  }
  // remove slow trend so quiet and loud passages weigh the same
  const smooth = new Float64Array(frames);
  const half = 50;
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    let n = 0;
    for (let i = Math.max(0, f - half); i < Math.min(frames, f + half); i++) {
      sum += onset[i];
      n++;
    }
    smooth[f] = Math.max(0, onset[f] - sum / n);
  }

  const lagMin = 30; // 200 BPM at 10 ms hop
  const lagMax = 86; // ~70 BPM
  let best = -Infinity;
  let bestLag = 0;
  const scores: number[] = [];
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let sum = 0;
    for (let f = lag; f < frames; f++) sum += smooth[f] * smooth[f - lag];
    const bpm = 6000 / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 140) / 0.6) ** 2); // cheer counts sit around 120-170
    const score = (sum / (frames - lag)) * prior;
    scores.push(score);
    if (score > best) {
      best = score;
      bestLag = lag;
    }
  }
  if (bestLag === 0 || best <= 0) return null;
  const i = bestLag - lagMin;
  const l = scores[i - 1] ?? scores[i];
  const r = scores[i + 1] ?? scores[i];
  const denom = l - 2 * scores[i] + r;
  const lag = bestLag + (denom !== 0 ? (0.5 * (l - r)) / denom : 0);

  // phase: best offset of a comb of period `lag`
  let bestPhase = 0;
  let bestComb = -Infinity;
  for (let phase = 0; phase < lag; phase += 0.5) {
    let sum = 0;
    for (let t = phase; t < frames - 1; t += lag) {
      const f = Math.floor(t);
      sum += Math.max(smooth[f], smooth[f + 1] * 0.8);
    }
    if (sum > bestComb) {
      bestComb = sum;
      bestPhase = phase;
    }
  }

  const period = (lag * hop) / sampleRate;
  const first = (bestPhase * hop) / sampleRate;
  const duration = samples.length / sampleRate;
  const beats: number[] = [];
  for (let t = first; t < duration - 0.05; t += period) beats.push(Math.round(t * 1000) / 1000);
  if (beats.length < 16) return null;

  // which beat is count 1: strongest summed onset on every 8th beat
  let bestOffset = 0;
  let bestOffsetScore = -Infinity;
  for (let offset = 0; offset < 8; offset++) {
    let sum = 0;
    for (let k = offset; k < beats.length; k += 8) {
      const f = Math.min(frames - 1, Math.round((beats[k] * sampleRate) / hop));
      sum += smooth[f];
    }
    if (sum > bestOffsetScore) {
      bestOffsetScore = sum;
      bestOffset = offset;
    }
  }
  const counts = beats.slice(bestOffset).map((t, k) => ({ t, bar: Math.floor(k / 8), count: (k % 8) + 1 }));
  return {
    bpm: Math.round((60 / period) * 100) / 100,
    beats,
    downbeats: counts.filter((c) => c.count === 1).map((c) => c.t),
    countOffset: bestOffset,
    counts,
  };
}
