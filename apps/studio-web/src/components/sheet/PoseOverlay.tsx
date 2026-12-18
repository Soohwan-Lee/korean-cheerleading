'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { isRoleExemptMember, type KcSheetV1, type SheetCell } from '@kc/shared-domain';
import { cellTimingSlip, singleCountArmTiming } from '@/lib/sheet/feedback';
import { decodeOverlay, parseOverlayHeader, type DecodedOverlay, type OverlayPoint } from '@/lib/sheet/overlay';
import { cellMark } from '@/lib/sheet/shapes';
import s from './sheet.module.css';

/** Ink for a body on video: light so it reads on any background, with a dark edge underneath. */
const BODY = 'rgba(255,255,255,0.92)';
const EDGE = 'rgba(10,14,22,0.55)';
const ARM: Record<string, string> = { off: '#ff5a4d', timing: '#e8820c', near: '#ffc21a', ok: '#3fd17f' };
const TAG: Record<string, string> = {
  off: '#d2463a',
  timing: '#c96a00',
  near: '#c98a1b',
  ok: '#2e9e5b',
  unsure: '#4a5263',
  unseen: '#4a5263',
};

/** Bones as joint-name pairs; arms are listed per side so each arm can carry its own colour. */
const TRUNK: [string, string][] = [
  ['l_shoulder', 'r_shoulder'],
  ['l_shoulder', 'l_hip'],
  ['r_shoulder', 'r_hip'],
  ['l_hip', 'r_hip'],
  ['l_hip', 'l_knee'],
  ['l_knee', 'l_ankle'],
  ['l_ankle', 'l_heel'],
  ['l_ankle', 'l_big_toe'],
  ['l_heel', 'l_big_toe'],
  ['r_hip', 'r_knee'],
  ['r_knee', 'r_ankle'],
  ['r_ankle', 'r_heel'],
  ['r_ankle', 'r_big_toe'],
  ['r_heel', 'r_big_toe'],
];
const ARMS: Record<'L' | 'R', [string, string][]> = {
  L: [
    ['l_shoulder', 'l_elbow'],
    ['l_elbow', 'l_wrist'],
    ['l_wrist', 'l_middle_tip'],
  ],
  R: [
    ['r_shoulder', 'r_elbow'],
    ['r_elbow', 'r_wrist'],
    ['r_wrist', 'r_middle_tip'],
  ],
};

function armTone(sheet: KcSheetV1, ci: number, member: string, c: SheetCell | undefined, side: 'L' | 'R'): string | null {
  const r = side === 'L' ? c?.relL : c?.relR;
  if (r === 'off') return singleCountArmTiming(sheet, ci, member, side) ? ARM.timing : ARM.off;
  if (r === 'near') return ARM.near;
  return r === 'match' ? ARM.ok : null;
}

function drawMiniClock(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  ctx.save();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = Math.max(1.2, radius * 0.32);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - radius * 0.55);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx + radius * 0.45, cy + radius * 0.25);
  ctx.stroke();
  ctx.restore();
}

/** Where the picture sits inside the element (the video keeps its aspect; bars fill the rest). */
function contentRect(v: HTMLVideoElement): { x: number; y: number; w: number; h: number } {
  const W = v.clientWidth;
  const H = v.clientHeight;
  const a = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : W / H;
  if (W / H > a) return { x: (W - H * a) / 2, y: 0, w: H * a, h: H };
  return { x: 0, y: (H - W / a) / 2, w: W, h: W / a };
}

/**
 * The squad's joints drawn on the video itself, read from the same 3D pose the count sheet uses. Bodies are white;
 * an arm turns red where it differs from the member's part at this count, yellow where it nearly matches (near), green
 * where it matches. Each member carries their number above the head. With a member picked, the others fade.
 */
export function PoseOverlay({
  video,
  clipId,
  sheet,
  countIndex,
  who,
  mirror,
}: {
  video: RefObject<HTMLVideoElement | null>;
  clipId: string;
  sheet: KcSheetV1;
  countIndex: number;
  who: string | null;
  mirror: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<DecodedOverlay | null>(null);
  const live = useRef({ countIndex, who, mirror });
  live.current = { countIndex, who, mirror };

  useEffect(() => {
    let cancelled = false;
    setData(null);
    const base = `/api/library/${encodeURIComponent(clipId)}`;
    (async () => {
      try {
        const [h, b] = await Promise.all([fetch(`${base}/overlay`), fetch(`${base}/overlay.bin`)]);
        if (!h.ok || !b.ok) {
          if (!cancelled) setData(null);
          return;
        }
        const header = parseOverlayHeader(await h.json());
        const decoded = decodeOverlay(await b.arrayBuffer(), header);
        if (!cancelled) setData(decoded);
      } catch {
        /* no overlay for this clip: draw nothing */
        if (!cancelled) setData(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clipId]);

  useEffect(() => {
    if (!data) return;
    const J = (name: string) => data.jointIndex(name);
    const trunk = TRUNK.map(([a, b]) => [J(a), J(b)] as const).filter(([a, b]) => a >= 0 && b >= 0);
    const arms = { L: ARMS.L.map(([a, b]) => [J(a), J(b)] as const), R: ARMS.R.map(([a, b]) => [J(a), J(b)] as const) };
    const nose = J('nose');
    const lSh = J('l_shoulder');
    const rSh = J('r_shoulder');
    let raf = 0;
    let lastKey = '';

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const v = video.current;
      const cv = canvas.current;
      if (!v || !cv) return;
      const fi = data.frameIndexAt(v.currentTime);
      const { countIndex: ci, who: pick, mirror: flip } = live.current;
      const dpr = window.devicePixelRatio || 1;
      const W = v.clientWidth;
      const H = v.clientHeight;
      const key = `${fi}|${ci}|${pick}|${flip}|${W}|${H}|${dpr}`;
      if (key === lastKey) return;
      lastKey = key;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
        cv.width = Math.round(W * dpr);
        cv.height = Math.round(H * dpr);
      }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (fi < 0) return;
      const r = contentRect(v);
      const P = (p: OverlayPoint): [number, number] | null =>
        p ? [r.x + (flip ? 1 - p[0] : p[0]) * r.w, r.y + p[1] * r.h] : null;
      const cells = sheet.counts[ci]?.cells ?? {};
      const unit = Math.max(1.6, r.h / 300);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const order = data.members.map((m, mi) => ({ m, mi })).sort((a, b) => Number(a.m === pick) - Number(b.m === pick));
      for (const { m, mi } of order) {
        const pts = data.memberFrame(fi, mi);
        if (!pts) continue;
        const exempt = isRoleExemptMember(sheet, m);
        const faded = pick !== null && m !== pick;
        const width = (m === pick ? 1.6 : 1) * unit;
        ctx.globalAlpha = faded ? (exempt ? 0.25 : 0.35) : exempt ? 0.7 : 1;
        const seg = (a: number, b: number, color: string, w: number) => {
          const pa = P(pts[a]);
          const pb = P(pts[b]);
          if (!pa || !pb) return;
          ctx.beginPath();
          ctx.moveTo(pa[0], pa[1]);
          ctx.lineTo(pb[0], pb[1]);
          ctx.strokeStyle = EDGE;
          ctx.lineWidth = w + 2;
          ctx.stroke();
          ctx.strokeStyle = color;
          ctx.lineWidth = w;
          ctx.stroke();
        };
        for (const [a, b] of trunk) seg(a, b, BODY, width);
        const c = cells[m];
        for (const side of ['L', 'R'] as const) {
          const tone = faded || exempt ? null : armTone(sheet, ci, m, c, side);
          for (const [a, b] of arms[side]) if (a >= 0 && b >= 0) seg(a, b, tone ?? BODY, tone ? width * 1.5 : width);
        }

        // the member's number above the head
        const head = P(nose >= 0 ? pts[nose] : null);
        const sh = [P(lSh >= 0 ? pts[lSh] : null), P(rSh >= 0 ? pts[rSh] : null)].filter(Boolean) as [number, number][];
        const anchor = head ?? (sh.length ? [sh.reduce((x, p) => x + p[0], 0) / sh.length, Math.min(...sh.map((p) => p[1]))] : null);
        if (!anchor) continue;
        const fs = Math.max(11, Math.round(unit * 6.5));
        const label = m;
        const mark = cellMark(c);
        const timingCell = !faded && !exempt && mark === 'off' ? cellTimingSlip(sheet, ci, m) : null;
        const clockR = timingCell ? fs * 0.34 : 0;
        const clockPad = timingCell ? clockR * 2 + fs * 0.28 : 0;
        ctx.font = `800 ${fs}px 'Wanted Sans Variable', system-ui, sans-serif`;
        const tw = ctx.measureText(label).width;
        const bw = Math.max(fs * 1.5 + clockPad, tw + clockPad + fs * 0.9);
        const bh = fs * 1.45;
        const bx = anchor[0] - bw / 2;
        const by = anchor[1] - fs * 3.2;
        ctx.fillStyle = faded ? 'rgba(26,33,48,0.75)' : exempt ? TAG.unsure : timingCell ? TAG.timing : TAG[mark];
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, bh / 2);
        ctx.fill();
        if (m === pick) {
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        const cy = by + bh / 2;
        if (timingCell) {
          const totalW = clockPad + tw;
          const startX = anchor[0] - totalW / 2;
          drawMiniClock(ctx, startX + clockR, cy, clockR);
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, startX + clockPad, cy + 0.5);
        } else {
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, anchor[0], cy + 0.5);
        }
      }
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [data, sheet, video]);

  if (!data) return null;
  return <canvas ref={canvas} className={s.pose} aria-hidden />;
}
