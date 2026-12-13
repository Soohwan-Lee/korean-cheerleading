'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnalysisV3, IdsV1 } from '@kc/shared-domain';
import { resolveId } from '@/lib/analysis/ids';
import { interpolatePeople } from '@/lib/overlay/interpolate';
import { backingSize, containRect, toScreen } from '@/lib/overlay/geometry';
import { SKELETON_EDGES } from '@/lib/create/silhouette';

const RATES = [0.5, 0.75, 1] as const;

/**
 * A short segment of the rehearsal video on loop (0.5x / 0.75x / 1x) with everybody but the member dimmed and the
 * member's skeleton drawn on top. Local only: the video file never leaves this computer and this component is not part
 * of the printed card.
 */
export function SegmentLoop({
  src,
  analysis,
  frameTimes,
  ids,
  memberId,
  name,
  color,
  t0,
  t1,
}: {
  src: string;
  analysis: AnalysisV3;
  frameTimes: Float64Array;
  ids: IdsV1;
  memberId: string;
  name: string;
  color: string;
  t0: number;
  t1: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rate, setRate] = useState<(typeof RATES)[number]>(0.5);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = useRef({ t0, t1, analysis, frameTimes, ids, memberId, name, color });
  live.current = { t0, t1, analysis, frameTimes, ids, memberId, name, color };

  const seekStart = useCallback(() => {
    const v = videoRef.current;
    if (v) v.currentTime = live.current.t0;
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (v) v.playbackRate = rate;
  }, [rate]);

  // a new segment: jump to its start
  useEffect(() => {
    seekStart();
  }, [t0, t1, seekStart]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!wrap || !canvas || !video) return;
    const ctx = canvas.getContext('2d');
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const s = live.current;
      if (!video.paused && (video.currentTime >= s.t1 - 0.02 || video.currentTime < s.t0 - 0.4)) video.currentTime = s.t0;
      if (!ctx) return;
      const r = wrap.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const [bw, bh] = backingSize(r.width, r.height, dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, r.width, r.height);
      const srcW = video.videoWidth || s.analysis.source.width;
      const srcH = video.videoHeight || s.analysis.source.height;
      const rect = containRect(r.width, r.height, srcW, srcH);
      const person = interpolatePeople(s.analysis.frames, s.frameTimes, video.currentTime).find((p) => resolveId(p.id, video.currentTime, s.ids).id === s.memberId && !p.occluded);
      if (!person) return;
      const [x0, y0] = toScreen(rect, person.box[0], person.box[1]);
      const [x1, y1] = toScreen(rect, person.box[2], person.box[3]);
      const pad = 10;
      // dim everything else
      ctx.fillStyle = 'rgba(5,6,10,0.55)';
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.w, rect.h);
      ctx.roundRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad, 12);
      ctx.fill('evenodd');
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad, 12);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (const [a, b] of SKELETON_EDGES) {
        if (person.kp[a][2] < 0.3 || person.kp[b][2] < 0.3) continue;
        const [ax, ay] = toScreen(rect, person.kp[a][0], person.kp[a][1]);
        const [bx, by] = toScreen(rect, person.kp[b][0], person.kp[b][1]);
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.font = '700 12px Pretendard Variable, sans-serif';
      const w = ctx.measureText(s.name).width + 14;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.roundRect(x0 - pad, Math.max(rect.y + 2, y0 - pad - 22), w, 20, 6);
      ctx.fill();
      ctx.fillStyle = '#0b0c14';
      ctx.fillText(s.name, x0 - pad + 7, Math.max(rect.y + 2, y0 - pad - 22) + 14);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const toggle = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (v.currentTime >= t1 - 0.05 || v.currentTime < t0) v.currentTime = t0;
      void v.play();
    } else v.pause();
  };

  return (
    <div className="print:hidden">
      <div ref={wrapRef} className="relative aspect-video w-full overflow-hidden rounded-xl bg-[#07080b]">
        {failed ? (
          <div className="grid size-full place-items-center px-4 text-center text-[12.5px] text-faint">영상을 불러오지 못했어요. 아래 실루엣으로 확인해 주세요.</div>
        ) : (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            ref={videoRef}
            src={src}
            muted
            playsInline
            preload="auto"
            onLoadedMetadata={seekStart}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => setFailed(true)}
            className="absolute inset-0 size-full object-contain"
          />
        )}
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 size-full" />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn !h-11 whitespace-nowrap !px-3 !text-[13px] sm:!h-8 sm:!text-[12.5px]" onClick={toggle} data-testid="loop-toggle">
          {playing ? '멈춤' : '반복 재생'}
        </button>
        {RATES.map((r) => (
          <button key={r} type="button" className="chip" data-on={rate === r} onClick={() => setRate(r)}>
            {r}배
          </button>
        ))}
        <span className="ml-auto whitespace-nowrap text-[11.5px] text-faint">{(t1 - t0).toFixed(1)}초 구간</span>
      </div>
    </div>
  );
}
