import {
  POSE_ARM_ANGLES,
  type CvOverlayDancer,
  type CvOverlayFrame,
  type RoutinePose,
} from '../../../packages/shared-domain/src/index.ts';
import { figureJoints } from './figure.ts';
import { cocoFromJoints } from './practice-demo.ts';

/**
 * Real <video> + pixel-synced <canvas> skeleton overlay.
 * Keypoints are normalized (0..1) to the source frame, as written by `services/cv-extractor/track_cli.py`.
 * Pure helpers are exported for tests; the class touches the DOM only when constructed.
 */

export const COCO_BONES: readonly [number, number][] = [
  [5, 6], [5, 11], [6, 12], [11, 12],
  [5, 7], [7, 9], [6, 8], [8, 10],
  [11, 13], [13, 15], [12, 14], [14, 16],
  [0, 5], [0, 6],
];
const ARM_BONES = new Set(['5-7', '7-9', '6-8', '8-10']);
const MIN_KP_CONF = 0.3;

export const OVERLAY_COLORS = {
  match: '#10B981',
  mismatch: '#F43F5E',
  hold: '#F59E0B',
  intent: '#0D9488',
  none: '#2563EB',
} as const;

export type Judgement = keyof typeof OVERLAY_COLORS;

export const JUDGEMENT_TEXT: Record<Judgement, string> = {
  match: '좋아요',
  mismatch: '팔 모양 확인',
  hold: '가림 · 자동 보류',
  intent: '의도 허용',
  none: '',
};

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** object-fit: contain placement of a source frame inside a box. */
export function fitContain(srcW: number, srcH: number, boxW: number, boxH: number): Rect {
  if (srcW <= 0 || srcH <= 0 || boxW <= 0 || boxH <= 0) return { x: 0, y: 0, w: Math.max(0, boxW), h: Math.max(0, boxH) };
  const scale = Math.min(boxW / srcW, boxH / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

/** Nearest overlay frame to `t` (seconds), or null when the closest frame is further than `maxGap`. */
export function findFrameAt(frames: readonly CvOverlayFrame[], t: number, maxGap = 0.25): CvOverlayFrame | null {
  if (frames.length === 0 || !Number.isFinite(t)) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  let best = frames[lo];
  const next = frames[lo + 1];
  if (next && Math.abs(next.t - t) < Math.abs(best.t - t)) best = next;
  return Math.abs(best.t - t) <= maxGap ? best : null;
}

/** Audience-front angle (0 = right, 90 = up) of the segment a→b in a y-down pixel space. */
export function segmentAngleDeg(ax: number, ay: number, bx: number, by: number): number {
  return (Math.atan2(ay - by, bx - ax) * 180) / Math.PI;
}

export interface DancerJudge {
  judgement: Judgement;
  target: RoutinePose | null;
}

export interface OverlayDrawInput {
  /** Seconds on the video clock. */
  t: number;
  /** Small heads-up label, e.g. "2마디 · 3카운트". */
  hud: string;
  judge: (dancer: CvOverlayDancer) => DancerJudge;
}

export class VideoOverlay {
  readonly canvas: HTMLCanvasElement;
  readonly video: HTMLVideoElement;
  frames: CvOverlayFrame[] = [];
  showSkeleton = true;
  showTarget = true;
  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, video: HTMLVideoElement) {
    this.canvas = canvas;
    this.video = video;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('이 브라우저는 캔버스 그리기를 지원하지 않아요.');
    this.ctx = ctx;
  }

  get hasVideo(): boolean {
    return this.video.getAttribute('src') !== null && this.video.videoWidth > 0;
  }

  resize(): void {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * this.dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  contentRect(): Rect {
    const { width, height } = this.canvas;
    return this.hasVideo ? fitContain(this.video.videoWidth, this.video.videoHeight, width, height) : fitContain(16, 9, width, height);
  }

  private drawBackdrop(r: Rect): void {
    const ctx = this.ctx;
    const wall = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
    wall.addColorStop(0, '#FFF7ED');
    wall.addColorStop(0.55, '#FDF2F4');
    wall.addColorStop(0.56, '#F3E5D3');
    wall.addColorStop(1, '#EAD6BE');
    ctx.fillStyle = wall;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }

  /** Friendly idle picture behind the empty-state buttons. */
  drawIdle(): void {
    this.resize();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const r = fitContain(16, 9, this.canvas.width, this.canvas.height);
    this.drawBackdrop(r);
    const poses: RoutinePose[] = ['high-v', 'touchdown', 't'];
    poses.forEach((pose, i) => {
      const kps = cocoFromJoints(figureJoints(POSE_ARM_ANGLES[pose], 'hold'), 0.3 + i * 0.2, 0.86, 0.0026);
      this.drawSkeleton(kps, r, '#CBD5E1', 0.9);
    });
  }

  private toPx(kp: readonly number[], r: Rect): [number, number] {
    return [r.x + kp[0] * r.w, r.y + kp[1] * r.h];
  }

  private drawSkeleton(kps: readonly (readonly number[])[], r: Rect, color: string, alpha = 1, armColor = color): void {
    const ctx = this.ctx;
    const lw = Math.max(2, r.h / 170);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    for (const [a, b] of COCO_BONES) {
      const ka = kps[a];
      const kb = kps[b];
      if (!ka || !kb || ka[2] < MIN_KP_CONF || kb[2] < MIN_KP_CONF) continue;
      const [ax, ay] = this.toPx(ka, r);
      const [bx, by] = this.toPx(kb, r);
      const isArm = ARM_BONES.has(`${a}-${b}`);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = lw * (isArm ? 2.4 : 1.9);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.strokeStyle = isArm ? armColor : color;
      ctx.lineWidth = lw * (isArm ? 1.5 : 1.1);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff';
    for (const kp of kps) {
      if (!kp || kp[2] < MIN_KP_CONF) continue;
      const [x, y] = this.toPx(kp, r);
      ctx.beginPath();
      ctx.arc(x, y, lw * 1.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw * 0.6;
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Dotted target arms from each shoulder, sized to the dancer's measured limbs. */
  private drawTargetArms(kps: readonly (readonly number[])[], r: Rect, pose: RoutinePose): void {
    const s5 = kps[5];
    const s6 = kps[6];
    if (!s5 || !s6 || s5[2] < MIN_KP_CONF || s6[2] < MIN_KP_CONF) return;
    const ctx = this.ctx;
    const [p5x, p5y] = this.toPx(s5, r);
    const [p6x, p6y] = this.toPx(s6, r);
    const hip11 = kps[11];
    const hip12 = kps[12];
    let torso = Math.hypot(p5x - p6x, p5y - p6y) * 2.2;
    if (hip11 && hip12 && hip11[2] >= MIN_KP_CONF && hip12[2] >= MIN_KP_CONF) {
      const [h1x, h1y] = this.toPx(hip11, r);
      const [h2x, h2y] = this.toPx(hip12, r);
      torso = Math.hypot((p5x + p6x) / 2 - (h1x + h2x) / 2, (p5y + p6y) / 2 - (h1y + h2y) / 2);
    }
    const upper = torso * 0.56;
    const fore = torso * 0.52;
    const angles = POSE_ARM_ANGLES[pose];
    // Viewer-left shoulder is the one further left on screen
    const viewerLeft = p5x <= p6x ? [p5x, p5y] : [p6x, p6y];
    const viewerRight = p5x <= p6x ? [p6x, p6y] : [p5x, p5y];
    const lw = Math.max(2, r.h / 200);
    ctx.save();
    ctx.setLineDash([lw * 2, lw * 2.2]);
    ctx.lineCap = 'round';
    ctx.strokeStyle = OVERLAY_COLORS.match;
    ctx.lineWidth = lw * 1.4;
    const arm = (sx: number, sy: number, ua: number, fa: number) => {
      const ex = sx + Math.cos((ua * Math.PI) / 180) * upper;
      const ey = sy - Math.sin((ua * Math.PI) / 180) * upper;
      const wx = ex + Math.cos((fa * Math.PI) / 180) * fore;
      const wy = ey - Math.sin((fa * Math.PI) / 180) * fore;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.lineTo(wx, wy);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(wx, wy, lw * 3, 0, Math.PI * 2);
      ctx.stroke();
    };
    arm(viewerLeft[0], viewerLeft[1], angles.leftUpper, angles.leftForearm);
    arm(viewerRight[0], viewerRight[1], angles.rightUpper, angles.rightForearm);
    ctx.restore();
  }

  /** Shoulder arc + measured upper-arm angle in degrees from horizontal. */
  private drawAngleBadges(kps: readonly (readonly number[])[], r: Rect, color: string): void {
    const ctx = this.ctx;
    const fs = Math.max(10, r.h / 46);
    for (const [s, e] of [[6, 8], [5, 7]] as const) {
      const ks = kps[s];
      const ke = kps[e];
      if (!ks || !ke || ks[2] < MIN_KP_CONF || ke[2] < MIN_KP_CONF) continue;
      const [sx, sy] = this.toPx(ks, r);
      const [ex, ey] = this.toPx(ke, r);
      const deg = segmentAngleDeg(sx, sy, ex, ey);
      const outward = ex < sx ? 180 : 0;
      const delta = ((deg - outward + 540) % 360) - 180;
      const shown = Math.round(Math.abs(delta));
      const radius = Math.hypot(ex - sx, ey - sy) * 0.42;
      const rad = Math.PI / 180;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = Math.max(1.5, r.h / 360);
      ctx.beginPath();
      ctx.arc(sx, sy, radius, -outward * rad, -(outward + delta) * rad, delta > 0);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.font = `700 ${fs}px Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.fillText(`${shown}°`, ex + (ex - sx) * 0.35, ey + (ey - sy) * 0.35 - 4);
      ctx.restore();
    }
  }

  private drawBadge(x: number, y: number, label: string, status: string, color: string, r: Rect): void {
    const ctx = this.ctx;
    const fs = Math.max(11, r.h / 40);
    ctx.save();
    ctx.font = `700 ${fs}px Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
    const text = status ? `${label} · ${status}` : label;
    const w = ctx.measureText(text).width + fs * 1.3;
    const h = fs * 1.75;
    const bx = Math.max(r.x + 4, Math.min(r.x + r.w - w - 4, x - w / 2));
    const by = Math.max(r.y + 4, y - h - 6);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, w, h, h / 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color === OVERLAY_COLORS.none ? '#0F172A' : color;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + fs * 0.65, by + h / 2 + 1);
    ctx.restore();
  }

  draw(input: OverlayDrawInput): void {
    this.resize();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const r = this.contentRect();
    if (!this.hasVideo) this.drawBackdrop(r);

    const frame = findFrameAt(this.frames, input.t);
    if (frame) {
      const ordered = [...frame.dancers].sort((a, b) => (a.bbox?.[3] ?? 0) - (b.bbox?.[3] ?? 0));
      for (const dancer of ordered) {
        const judge = dancer.occluded || dancer.idSwitchRisk ? { judgement: 'hold' as Judgement, target: null } : input.judge(dancer);
        const color = OVERLAY_COLORS[judge.judgement];
        if (this.showTarget && judge.target && judge.judgement !== 'hold') this.drawTargetArms(dancer.keypoints, r, judge.target);
        if (this.showSkeleton) {
          this.drawSkeleton(dancer.keypoints, r, judge.judgement === 'none' ? OVERLAY_COLORS.none : color, dancer.occluded ? 0.55 : 1);
          if (!dancer.occluded) this.drawAngleBadges(dancer.keypoints, r, color);
        }
        const top = dancer.bbox ? this.toPx([dancer.bbox[0], dancer.bbox[1]], r) : null;
        const head = dancer.keypoints[0] && dancer.keypoints[0][2] >= MIN_KP_CONF ? this.toPx(dancer.keypoints[0], r) : null;
        const anchorX = dancer.bbox ? r.x + ((dancer.bbox[0] + dancer.bbox[2]) / 2) * r.w : head?.[0];
        const anchorY = top ? top[1] : head ? head[1] - r.h * 0.05 : null;
        if (anchorX !== undefined && anchorY !== null) {
          this.drawBadge(anchorX, anchorY, dancer.label, JUDGEMENT_TEXT[judge.judgement], color, r);
        }
      }
    }

    if (input.hud) {
      const fs = Math.max(12, r.h / 30);
      ctx.save();
      ctx.font = `800 ${fs}px Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
      const w = ctx.measureText(input.hud).width + fs * 1.4;
      ctx.fillStyle = 'rgba(15,23,42,0.72)';
      ctx.beginPath();
      ctx.roundRect(r.x + fs * 0.7, r.y + fs * 0.7, w, fs * 1.9, fs * 0.95);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(input.hud, r.x + fs * 1.4, r.y + fs * 1.68);
      ctx.restore();
    }
  }
}
