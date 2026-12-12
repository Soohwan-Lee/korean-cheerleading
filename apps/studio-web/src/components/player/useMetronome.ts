'use client';

import { useEffect, useRef, type RefObject } from 'react';

interface Options {
  enabled: boolean;
  playing: boolean;
  rate: number;
  beats: number[];
  /** Beat times that are count 1 (accented). */
  downbeats: number[];
  timeRef: RefObject<number>;
}

/** WebAudio click scheduled ahead of time from the analysed beat grid (not from setTimeout jitter). */
export function useMetronome({ enabled, playing, rate, beats, downbeats, timeRef }: Options) {
  const ctxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!enabled || !playing || beats.length === 0) return;
    const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    const ctx = (ctxRef.current ??= new AudioCtor());
    void ctx.resume();
    const accents = new Set(downbeats.map((d) => Math.round(d * 1000)));
    let lastScheduled = timeRef.current - 0.001;
    const LOOKAHEAD = 0.14;

    const click = (when: number, accent: boolean) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = accent ? 1760 : 1175;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(accent ? 0.28 : 0.16, when + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
      osc.connect(gain).connect(ctx.destination);
      osc.start(when);
      osc.stop(when + 0.06);
    };

    const timer = window.setInterval(() => {
      const now = timeRef.current;
      if (now < lastScheduled - 0.3 || now > lastScheduled + 1) lastScheduled = now - 0.001; // seek or loop jump
      for (const b of beats) {
        if (b <= lastScheduled) continue;
        if (b > now + LOOKAHEAD * rate) break;
        if (b < now - 0.02) continue;
        click(ctx.currentTime + Math.max(0, (b - now) / rate), accents.has(Math.round(b * 1000)));
        lastScheduled = b;
      }
    }, 25);
    return () => window.clearInterval(timer);
  }, [enabled, playing, rate, beats, downbeats, timeRef]);

  useEffect(() => () => void ctxRef.current?.close().catch(() => undefined), []);
}
