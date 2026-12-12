'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { AnalysisAudio } from '@kc/shared-domain';
import { barLabel, countIndexAt } from '@/lib/create/grid';
import { clock } from './labels';

const HEIGHT = 136;
const LABEL_ROW = 24;
const COUNT_ROW = 26;
export const CELL_PX = 30;

interface Props {
  audio: AnalysisAudio;
  duration: number;
  /** one normalised peak per pixel at `pxPerSec`, or null while the audio is still being decoded */
  columns: Float32Array | null;
  pxPerSec: number;
  subscribe: (fn: (t: number) => void) => () => void;
  onSeek: (t: number) => void;
}

/** The whole song on a time-linear axis: waveform, every beat as a tick with its 1-8 count, bar starts labelled. */
export function BeatStrip({ audio, duration, columns, pxPerSec, subscribe, onSeek }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const activeRef = useRef(-1);
  const lastBeat = audio.beats.length ? audio.beats[audio.beats.length - 1] : 0;
  const widthPx = Math.ceil(Math.max(duration, lastBeat + 1) * pxPerSec);

  const draw = useCallback(() => {
    const el = scroller.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    const w = el.clientWidth;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(HEIGHT * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(HEIGHT * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${HEIGHT}px`;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, HEIGHT);
    const x0 = el.scrollLeft;
    const active = activeRef.current;
    const counts = audio.counts;
    const midY = LABEL_ROW + (HEIGHT - LABEL_ROW - COUNT_ROW) / 2;
    const amp = (HEIGHT - LABEL_ROW - COUNT_ROW) / 2 - 4;

    // before the first count
    const firstX = counts.length ? counts[0].t * pxPerSec - x0 : 0;
    if (firstX > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
      ctx.fillRect(0, 0, Math.min(w, firstX), HEIGHT);
    }

    // active count band
    if (active >= 0) {
      const a = counts[active].t * pxPerSec - x0;
      const b = (counts[active + 1]?.t ?? counts[active].t + 60 / audio.bpm) * pxPerSec - x0;
      ctx.fillStyle = 'rgba(124,131,255,0.20)';
      ctx.fillRect(a, 0, b - a, HEIGHT);
    }

    // waveform
    if (columns) {
      const from = Math.max(0, Math.floor(x0));
      const to = Math.min(columns.length, Math.ceil(x0 + w));
      ctx.fillStyle = 'rgba(190,196,230,0.42)';
      for (let x = from; x < to; x++) {
        const h = Math.max(1, columns[x] * amp);
        ctx.fillRect(x - x0, midY - h, 1, h * 2);
      }
    }

    // beat ticks, counts, bar labels
    ctx.textBaseline = 'middle';
    for (let i = 0; i < counts.length; i++) {
      const c = counts[i];
      const x = c.t * pxPerSec - x0;
      if (x < -CELL_PX || x > w + CELL_PX) continue;
      const first = c.count === 1;
      ctx.fillStyle = first ? 'rgba(124,131,255,0.9)' : c.count === 5 ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.14)';
      ctx.fillRect(Math.round(x), first ? 0 : LABEL_ROW, first ? 2 : 1, first ? HEIGHT : HEIGHT - LABEL_ROW);
      ctx.font = `${i === active ? 800 : 600} 12px Pretendard Variable, Pretendard, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = i === active ? '#ffffff' : first ? '#cfd3ff' : 'rgba(255,255,255,0.5)';
      ctx.fillText(String(c.count), x + CELL_PX / 2 - 2, HEIGHT - COUNT_ROW / 2);
      if (first) {
        ctx.textAlign = 'left';
        ctx.font = '700 11.5px Pretendard Variable, Pretendard, sans-serif';
        ctx.fillStyle = '#cfd3ff';
        ctx.fillText(barLabel(audio, c.bar), x + 7, LABEL_ROW / 2 + 1);
        ctx.font = '500 11px Pretendard Variable, Pretendard, sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.4)';
        const labelW = ctx.measureText(barLabel(audio, c.bar)).width;
        ctx.fillText(clock(c.t), x + 7 + labelW + 8, LABEL_ROW / 2 + 1);
      }
    }
  }, [audio, columns, pxPerSec]);

  useLayoutEffect(() => {
    draw();
  }, [draw, widthPx]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [draw]);

  useEffect(() => {
    let lastX = -1;
    return subscribe((t) => {
      const el = scroller.current;
      const h = head.current;
      if (!el || !h) return;
      const x = t * pxPerSec;
      h.style.transform = `translateX(${x}px)`;
      if (Math.abs(x - lastX) > 0.5) {
        // follow the playhead (playing or after a seek) but never fight a manual scroll while it stands still
        const view = el.clientWidth;
        if (x > el.scrollLeft + view * 0.8 || x < el.scrollLeft + 4) el.scrollLeft = Math.max(0, x - view * 0.2);
      }
      lastX = x;
      const k = countIndexAt(audio.counts, t);
      if (k !== activeRef.current) {
        activeRef.current = k;
        draw();
      }
    });
  }, [subscribe, audio, pxPerSec, draw]);

  const seekFromEvent = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    let t = (e.clientX - rect.left) / pxPerSec;
    // land exactly on the nearest beat when the click is within half a beat of it
    const k = countIndexAt(audio.counts, t);
    const period = 60 / audio.bpm;
    const near = [audio.counts[k], audio.counts[k + 1]].filter(Boolean).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    if (near && Math.abs(near.t - t) < period / 2) t = near.t;
    onSeek(Math.max(0, t));
  };

  return (
    <div ref={scroller} onScroll={draw} className="panel relative overflow-x-auto overflow-y-hidden" style={{ height: HEIGHT + 10 }} data-testid="beat-strip">
      <div className="relative cursor-pointer" style={{ width: widthPx, height: HEIGHT }} onClick={seekFromEvent}>
        <canvas ref={canvas} className="sticky left-0 top-0 block" />
        <div ref={head} className="pointer-events-none absolute left-0 top-0 h-full w-[2px] bg-white shadow-[0_0_10px_rgba(255,255,255,0.8)]" style={{ marginLeft: -1 }}>
          <div className="absolute -top-px left-1/2 size-2.5 -translate-x-1/2 rotate-45 bg-white" />
        </div>
      </div>
    </div>
  );
}
