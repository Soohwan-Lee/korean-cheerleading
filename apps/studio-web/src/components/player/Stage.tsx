'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { homographyFromPoints, type IdsV1 } from '@kc/shared-domain';
import { buildScene, type Scene } from '@/lib/analysis/scene';
import type { AnalysisModel } from '@/lib/analysis/model';
import { drawOverlay, type ColorMode, type OverlayPerson } from '@/lib/overlay/draw';
import { backingSize, containRect, hitTestBoxes, toNormalized, type Rect } from '@/lib/overlay/geometry';

export interface StageFlags {
  skeleton: boolean;
  labels: boolean;
  fx: boolean;
  colorMode: ColorMode;
  focusId: string | null;
  editor: boolean;
  selectedId: string | null;
}

export interface PickInfo {
  person: OverlayPerson;
  /** Click position inside the stage container (CSS px). */
  x: number;
  y: number;
}

interface Props {
  model: AnalysisModel;
  ids: IdsV1;
  timeRef: RefObject<number>;
  videoRef: RefObject<HTMLVideoElement | null>;
  videoSrc: string | null;
  flags: StageFlags;
  onPick: (pick: PickInfo | null) => void;
  onVideoError: () => void;
  onTogglePlay: () => void;
  children?: React.ReactNode;
}

export function Stage({ model, ids, timeRef, videoRef, videoSrc, flags, onPick, onVideoError, onTogglePlay, children }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const sceneRef = useRef<Scene | null>(null);
  const rectRef = useRef<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  const live = useRef({ model, ids, flags, hasVideo: !!videoSrc });
  const [ready, setReady] = useState(false);

  live.current = { model, ids, flags, hasVideo: !!videoSrc };

  const homography = (() => {
    const f = model.analysis.floor;
    return f ? homographyFromPoints(f.stagePoints.slice(0, 4) as [number, number][], f.imagePoints.slice(0, 4) as [number, number][]) : null;
  })();
  const homographyRef = useRef(homography);
  homographyRef.current = homography;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      sizeRef.current = { w: r.width, h: r.height, dpr: window.devicePixelRatio || 1 };
      const [bw, bh] = backingSize(r.width, r.height, window.devicePixelRatio || 1);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      lastKey = '';
    });
    ro.observe(wrap);
    let lastKey = '';
    let raf = 0;
    const ctx = canvas.getContext('2d');
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!ctx) return;
      const { model: m, ids: idv, flags: fl, hasVideo } = live.current;
      const { w, h, dpr } = sizeRef.current;
      if (w === 0 || h === 0) return;
      const video = videoRef.current;
      const srcW = hasVideo && video && video.videoWidth ? video.videoWidth : m.analysis.source.width;
      const srcH = hasVideo && video && video.videoHeight ? video.videoHeight : m.analysis.source.height;
      const t = timeRef.current;
      const key = `${t.toFixed(4)}|${w}|${h}|${dpr}|${fl.skeleton}${fl.labels}${fl.fx}${fl.colorMode}${fl.focusId}${fl.editor}${fl.selectedId}|${JSON.stringify(idv)}`;
      if (key === lastKey) return;
      lastKey = key;
      const rect = containRect(w, h, srcW, srcH);
      rectRef.current = rect;
      const scene = buildScene(m, idv, t);
      sceneRef.current = scene;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawOverlay(ctx, {
        width: w,
        height: h,
        rect,
        t,
        people: scene.people,
        homography: homographyRef.current,
        colorMode: fl.colorMode,
        skeleton: fl.skeleton,
        labels: fl.labels,
        fx: fl.fx,
        focusId: fl.focusId,
        selectedId: fl.selectedId,
        editor: fl.editor,
        pattern: scene.window?.pattern ?? null,
        wave: scene.wave,
        targets: scene.targets,
        stage: !hasVideo,
      });
    };
    raf = requestAnimationFrame(frame);
    setReady(true);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [timeRef, videoRef]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-stage-ui]')) return;
    if (!flags.editor) {
      onTogglePlay();
      return;
    }
    const wrap = wrapRef.current;
    const scene = sceneRef.current;
    if (!wrap || !scene) return;
    const r = wrap.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const [nx, ny] = toNormalized(rectRef.current, px, py);
    const hit = hitTestBoxes(scene.people, nx, ny);
    onPick(hit ? { person: hit, x: px, y: py } : null);
  };

  return (
    <div ref={wrapRef} onClick={handleClick} className="relative size-full select-none overflow-hidden bg-[#07080b]" style={{ cursor: flags.editor ? 'crosshair' : 'default' }}>
      {videoSrc && (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video ref={videoRef} src={videoSrc} playsInline preload="auto" onError={onVideoError} className="absolute inset-0 size-full object-contain" />
      )}
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 size-full" data-ready={ready} />
      {children}
    </div>
  );
}
