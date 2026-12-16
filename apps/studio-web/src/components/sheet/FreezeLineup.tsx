'use client';

import { useEffect, useRef, useState } from 'react';
import type { KcSheetV1 } from '@kc/shared-domain';
import { cellMark, shapeKo } from '@/lib/sheet/shapes';
import s from './sheet.module.css';

const W = 216;
const H = 300;

/**
 * Everyone frozen at one count, cut out of the video itself (a second, hidden video element seeks to the count so
 * playback is not disturbed). Members whose arm differs from their own part get a red frame.
 */
export function FreezeLineup({ sheet, src, countIndex, order, mine }: { sheet: KcSheetV1; src: string; countIndex: number; order: string[]; mine: string | null }) {
  const vid = useRef<HTMLVideoElement>(null);
  const canvases = useRef<Record<string, HTMLCanvasElement | null>>({});
  const [ready, setReady] = useState(false);
  const count = sheet.counts[countIndex];

  useEffect(() => {
    const v = vid.current;
    if (!v || !count) return;
    let cancelled = false;
    const draw = () => {
      if (cancelled) return;
      const vw = v.videoWidth;
      const vh = v.videoHeight;
      for (const m of order) {
        const cv = canvases.current[m];
        const box = count.cells[m]?.box;
        if (!cv) continue;
        const ctx = cv.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#eef0f4';
        ctx.fillRect(0, 0, W, H);
        if (!box || !vw) continue;
        // keep the crop's aspect: widen or heighten the box around its centre
        let [x0, y0, x1, y1] = [box[0] * vw, box[1] * vh, box[2] * vw, box[3] * vh];
        const cx = (x0 + x1) / 2;
        const cy = (y0 + y1) / 2;
        let w = x1 - x0;
        let h = y1 - y0;
        if (w / h > W / H) h = (w * H) / W;
        else w = (h * W) / H;
        x0 = cx - w / 2;
        y0 = cy - h / 2;
        ctx.drawImage(v, x0, y0, w, h, 0, 0, W, H);
      }
      setReady(true);
    };
    const t = window.setTimeout(() => {
      if (v.readyState >= 1) v.currentTime = count.t;
    }, 120);
    v.addEventListener('seeked', draw);
    const onMeta = () => (v.currentTime = count.t);
    v.addEventListener('loadedmetadata', onMeta);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
      v.removeEventListener('seeked', draw);
      v.removeEventListener('loadedmetadata', onMeta);
    };
  }, [count, order]);

  if (!count) return null;
  return (
    <div>
      <video ref={vid} src={src} muted playsInline preload="auto" hidden />
      <div className={s.lineup} style={{ '--n': order.length, opacity: ready ? 1 : 0.6 } as React.CSSProperties}>
        {order.map((m) => {
          const c = count.cells[m];
          const mark = cellMark(c);
          const off = mark === 'off';
          const note = mark === 'unseen'
            ? '안 보여요'
            : off
            ? (['L', 'R'] as const)
                .filter((side) => (side === 'L' ? c?.relL : c?.relR) === 'off')
                .map((side) => `${side === 'L' ? '왼팔' : '오른팔'}이 ${shapeKo(c?.[side])}`)
                .join(', ')
            : c?.L && c?.R && !(c.L === 'moving' && c.R === 'moving')
              ? `${shapeKo(c.L)} / ${shapeKo(c.R)}`
              : '움직이는 중';
          return (
            <figure key={m} className={s.shot} data-off={off} data-unseen={mark === 'unseen'} data-mine={m === mine}>
              <canvas ref={(el) => void (canvases.current[m] = el)} width={W} height={H} aria-label={`${m}번 ${note}`} />
              <figcaption>
                <span className={s.shotNum}>{m}</span>
                <span className={s.shotNote}>{note}</span>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
}
