'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export interface Transport {
  /** Latest media time (seconds), updated every animation frame; read it from rAF loops. */
  timeRef: RefObject<number>;
  /** Media time as React state, throttled (~12 Hz while playing, immediate on seek). */
  time: number;
  playing: boolean;
  rate: number;
  ended: boolean;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seek: (t: number) => void;
  setRate: (r: number) => void;
}

interface Options {
  videoRef: RefObject<HTMLVideoElement | null>;
  hasVideo: boolean;
  duration: number;
  /** When set while playing, jumping back to `start` once `end` is passed. */
  loop: { start: number; end: number } | null;
}

/** One clock for both real video and the synthetic demo stage. */
export function useTransport({ videoRef, hasVideo, duration, loop }: Options): Transport {
  const timeRef = useRef(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRateState] = useState(1);
  const [ended, setEnded] = useState(false);
  const virtual = useRef({ playing: false, base: 0, startedAt: 0 });
  const rateRef = useRef(1);
  const loopRef = useRef(loop);
  const lastPush = useRef(0);
  const playingRef = useRef(false);

  useEffect(() => {
    loopRef.current = loop;
  }, [loop]);

  const publish = useCallback((t: number, force = false) => {
    timeRef.current = t;
    const now = performance.now();
    if (force || now - lastPush.current > 80) {
      lastPush.current = now;
      setTime(t);
    }
  }, []);

  const seek = useCallback(
    (target: number) => {
      const t = Math.min(Math.max(0, target), duration);
      const video = videoRef.current;
      if (hasVideo && video) video.currentTime = t;
      virtual.current.base = t;
      virtual.current.startedAt = performance.now();
      setEnded(false);
      publish(t, true);
    },
    [duration, hasVideo, publish, videoRef],
  );

  const play = useCallback(() => {
    const video = videoRef.current;
    if (timeRef.current >= duration - 0.05) seek(0);
    setEnded(false);
    if (hasVideo && video) {
      void video.play().catch(() => undefined);
    } else {
      virtual.current = { playing: true, base: timeRef.current, startedAt: performance.now() };
    }
  }, [duration, hasVideo, seek, videoRef]);

  const pause = useCallback(() => {
    const video = videoRef.current;
    if (hasVideo && video) video.pause();
    else if (virtual.current.playing) {
      virtual.current = { playing: false, base: timeRef.current, startedAt: performance.now() };
    }
  }, [hasVideo, videoRef]);

  const toggle = useCallback(() => (playingRef.current ? pause() : play()), [pause, play]);

  const setRate = useCallback(
    (r: number) => {
      rateRef.current = r;
      setRateState(r);
      const video = videoRef.current;
      if (video) video.playbackRate = r;
      virtual.current.base = timeRef.current;
      virtual.current.startedAt = performance.now();
    },
    [videoRef],
  );

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const video = videoRef.current;
      let t = timeRef.current;
      let isPlaying: boolean;
      if (hasVideo && video) {
        t = video.currentTime;
        isPlaying = !video.paused && !video.ended;
        if (video.ended) setEnded(true);
      } else {
        const v = virtual.current;
        isPlaying = v.playing;
        if (v.playing) {
          t = v.base + ((performance.now() - v.startedAt) / 1000) * rateRef.current;
          if (t >= duration) {
            t = duration;
            virtual.current = { playing: false, base: duration, startedAt: performance.now() };
            isPlaying = false;
            setEnded(true);
          }
        }
      }
      const lp = loopRef.current;
      if (isPlaying && lp && t >= lp.end) {
        t = lp.start;
        if (hasVideo && video) video.currentTime = t;
        virtual.current.base = t;
        virtual.current.startedAt = performance.now();
        publish(t, true);
      } else {
        publish(t, !isPlaying && Math.abs(t - timeRef.current) > 1e-4);
      }
      if (isPlaying !== playingRef.current) {
        playingRef.current = isPlaying;
        setPlaying(isPlaying);
        if (!isPlaying) publish(t, true);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [duration, hasVideo, publish, videoRef]);

  return { timeRef, time, playing, rate, ended, play, pause, toggle, seek, setRate };
}
