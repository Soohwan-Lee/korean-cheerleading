import assert from 'node:assert/strict';
import test from 'node:test';

import { parseAudioAnalysis } from '../../../packages/shared-domain/src/index.ts';
import { generateRoutineFromAudio } from '../../../packages/kc-gen/src/index.ts';
import { AudioTransport, analyzeMonoSignal, titleFromFileName } from '../src/audio-browser.ts';

/** Deterministic synthetic club track: kick on every beat (accented downbeats) + hats, with per-bar loudness. */
function synthTrack(bpm: number, seconds: number, sampleRate: number, leadIn: number, barGains: readonly number[]): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  const beat = 60 / bpm;
  let seed = 7;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  for (let k = 0; ; k++) {
    const t0 = leadIn + k * beat;
    if (t0 >= seconds) break;
    const bar = Math.floor(k / 8);
    const gain = barGains[Math.min(bar, barGains.length - 1)];
    const accent = k % 4 === 0 ? 1 : 0.55;
    const start = Math.round(t0 * sampleRate);
    for (let i = 0; i < Math.round(0.12 * sampleRate) && start + i < out.length; i++) {
      const t = i / sampleRate;
      out[start + i] += gain * accent * 0.8 * Math.sin(2 * Math.PI * 58 * t) * Math.exp(-t * 28);
    }
    const hat = Math.round((t0 + beat / 2) * sampleRate);
    for (let i = 0; i < Math.round(0.03 * sampleRate) && hat + i < out.length; i++) {
      out[hat + i] += gain * 0.25 * noise() * Math.exp(-(i / sampleRate) * 120);
    }
    // Sustained pad so loud bars also differ in RMS, not only in transients
    if (gain > 0.8) {
      for (let i = 0; i < Math.round(beat * sampleRate) && start + i < out.length; i++) {
        out[start + i] += 0.18 * Math.sin(2 * Math.PI * 440 * (i / sampleRate));
      }
    }
  }
  return out;
}

test('analyzeMonoSignal recovers tempo, beat grid, and chorus motif from a synthetic track', () => {
  const sampleRate = 22_050;
  const bpm = 128;
  const leadIn = 0.5;
  const gains = [0.35, 0.4, 0.6, 1, 0.4, 0.6, 1, 0.35, 0.35, 0.35];
  const signal = synthTrack(bpm, leadIn + (10 * 8 * 60) / bpm, sampleRate, leadIn, gains);
  const { analysis, diagnostics } = analyzeMonoSignal(signal, sampleRate, { title: '테스트 트랙' });

  assert.ok(Math.abs(analysis.bpm - bpm) <= 1, `bpm ${analysis.bpm}`);
  assert.equal(analysis.bars.length, 8);
  assert.ok(Math.abs(analysis.startSeconds - leadIn) < 0.06, `start ${analysis.startSeconds}`);
  assert.deepEqual(parseAudioAnalysis(analysis), analysis);
  assert.ok(diagnostics.chorusBars.includes(3) && diagnostics.chorusBars.includes(6));
  assert.equal(analysis.bars[3].section, 'chorus');
  assert.equal(analysis.bars[3].motifId, 'M1');
  assert.equal(analysis.bars[6].motifId, 'M1');
  assert.equal(analysis.bars[2].section, 'pre-chorus');
  assert.ok(analysis.bars[3].energy > analysis.bars[0].energy);

  const routine = generateRoutineFromAudio(analysis, { seed: 'test', members: ['가', '나', '다', '라'] });
  assert.equal(routine.bars.length, 8);
  assert.deepEqual(routine.bars[3].upper, routine.bars[6].upper);
});

test('analyzeMonoSignal stays within the 90–175 BPM band without octave errors', () => {
  const sampleRate = 22_050;
  for (const bpm of [96, 150, 172]) {
    const signal = synthTrack(bpm, 0.3 + (6 * 8 * 60) / bpm, sampleRate, 0.3, [0.5, 0.7, 1, 0.6, 1, 0.5]);
    const { analysis } = analyzeMonoSignal(signal, sampleRate, { title: `t${bpm}` });
    assert.ok(Math.abs(analysis.bpm - bpm) <= 1.5, `expected ${bpm}, got ${analysis.bpm}`);
    assert.ok(Math.abs(analysis.startSeconds - 0.3) < 0.06, `start ${analysis.startSeconds} @ ${bpm}`);
  }
});

test('analyzeMonoSignal rejects clips shorter than four 8-count bars', () => {
  const sampleRate = 22_050;
  const signal = synthTrack(120, 8, sampleRate, 0.2, [1]);
  assert.throws(() => analyzeMonoSignal(signal, sampleRate, { title: 'short' }), RangeError);
});

test('beat/time mapping and file titles', () => {
  const grid = { bpm: 120, startSeconds: 1.5 };
  assert.equal(AudioTransport.timeForBeat(0, grid), 1.5);
  assert.equal(AudioTransport.timeForBeat(8, grid), 5.5);
  assert.equal(titleFromFileName('My_Fight_Song.final.mp3'), 'My Fight Song.final');
  assert.equal(titleFromFileName('.mp3'), '업로드 음원');
});
