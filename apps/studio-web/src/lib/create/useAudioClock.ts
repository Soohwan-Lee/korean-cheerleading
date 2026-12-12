'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export interface AudioClock {
  audioRef: RefObject<HTMLAudioElement | null>;
  /** Song time (s), refreshed every animation frame from the <audio> element; read this in rAF loops. */
  timeRef: RefObject<number>;
  /**
   * Runs `fn(t)` in the clock's own animation frame, right after `timeRef` is refreshed, so everything
   * driven this way (count HUD, playhead) is computed from the same sample of `audio.currentTime`.
   */
  subscribe: (fn: (t: number) => void) => () => void;
  /** Same time as React state, throttled to ~10 Hz. */
  time: number;
  playing: boolean;
  duration: number;
  rate: number;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (t: number) => void;
  setRate: (rate: number) => void;
}

/**
 * Single clock for the whole /create page: `audio.currentTime` is the only source of truth.
 * Between its (coarse) updates the value is extended with the wall clock for at most 100 ms, and it is
 * re-synced to the element whenever the element reports a new time, so the preview cannot drift.
 */
export function useAudioClock(): AudioClock {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timeRef = useRef(0);
  const subscribers = useRef(new Set<(t: number) => void>());
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [rate, setRateState] = useState(1);

  useEffect(() => {
    let raf = 0;
    let lastAudio = -1;
    let lastWall = performance.now();
    let lastPush = 0;
    let previous = 0;
    const tick = () => {
      const audio = audioRef.current;
      const now = performance.now();
      if (audio) {
        const ct = audio.currentTime;
        if (ct !== lastAudio) {
          lastAudio = ct;
          lastWall = now;
        }
        let t = ct;
        if (!audio.paused && !audio.ended) {
          t = ct + Math.min(0.1, ((now - lastWall) / 1000) * audio.playbackRate);
          if (t < previous && previous - t < 0.2) t = previous; // never run backwards between two nearby frames
        }
        previous = t;
        timeRef.current = t;
        for (const fn of subscribers.current) fn(t);
        if (now - lastPush > 90) {
          lastPush = now;
          setTime(t);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const attach = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return () => undefined;
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onMeta = () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onPause);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('durationchange', onMeta);
    onMeta();
    setPlaying(!audio.paused);
    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onPause);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('durationchange', onMeta);
    };
  }, []);

  // the page always renders the <audio> node, so the ref is set by the time effects run
  useEffect(() => attach(), [attach]);

  const subscribe = useCallback((fn: (t: number) => void) => {
    subscribers.current.add(fn);
    return () => void subscribers.current.delete(fn);
  }, []);

  const play = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.ended || (audio.duration && audio.currentTime >= audio.duration - 0.05)) audio.currentTime = 0;
    void audio.play().catch(() => undefined);
  }, []);
  const pause = useCallback(() => audioRef.current?.pause(), []);
  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) play();
    else audio.pause();
  }, [play]);
  const seek = useCallback((t: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const d = Number.isFinite(audio.duration) ? audio.duration : t;
    audio.currentTime = Math.min(Math.max(0, t), d);
    timeRef.current = audio.currentTime;
    for (const fn of subscribers.current) fn(audio.currentTime);
    setTime(audio.currentTime);
  }, []);
  const setRate = useCallback((r: number) => {
    if (audioRef.current) {
      audioRef.current.playbackRate = r;
      audioRef.current.preservesPitch = true;
    }
    setRateState(r);
  }, []);

  return { audioRef, timeRef, subscribe, time, playing, duration, rate, play, pause, toggle, seek, setRate };
}
