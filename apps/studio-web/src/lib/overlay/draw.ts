import type { AbstainReason, Grade, Keypoint, LimbKey, MemberJudgement } from '@kc/shared-domain';
import { applyHomography, type Homography } from '@kc/shared-domain';
import { GRADE_PAINT as GRADE_COLORS, NEUTRAL_LIMB, scorePaint as scoreColor, withAlpha } from './grades.ts';
import { isIdUncertain } from '../analysis/id-uncertain.ts';
import { toScreen, type Box, type Rect } from './geometry.ts';

export type ColorMode = 'grade' | 'member';

export interface OverlayPerson {
  /** Display id after ID overrides (member id or tracklet id). */
  id: string;
  /** Id as it appears in analysis.json. */
  rawId: string;
  kp: Keypoint[];
  box: Box;
  floor: [number, number] | null;
  occluded: boolean;
  /** Identity confidence 0..1 of this label (null = fully confident or decided by the user). */
  idConfidence: number | null;
  /** Member colour, or null for unassigned tracklets. */
  color: string | null;
  name: string;
  judgement: MemberJudgement | null;
  /** Rolling live score 0..100 or null. */
  live: number | null;
  excluded: boolean;
  isMember: boolean;
}

export interface WaveOverlay {
  /** Person ids in wave order. */
  order: string[];
  lagSec: number[];
  t0: number;
  t1: number;
}

export interface TargetOverlay {
  color: string;
  floor: [number, number];
}

export interface OverlayState {
  /** Container size in CSS px. */
  width: number;
  height: number;
  /** Where the video frame sits inside the container. */
  rect: Rect;
  t: number;
  people: OverlayPerson[];
  homography: Homography | null;
  colorMode: ColorMode;
  skeleton: boolean;
  labels: boolean;
  fx: boolean;
  focusId: string | null;
  selectedId: string | null;
  editor: boolean;
  /** window.pattern of the current half-beat, if any */
  pattern: string | null;
  wave: WaveOverlay | null;
  targets: TargetOverlay[];
  /** Draw a synthetic dark stage instead of video (demo clips). */
  stage: boolean;
}

const FONT = "'Pretendard Variable', Pretendard, -apple-system, 'Apple SD Gothic Neo', sans-serif";

// COCO-17 bones grouped by limb so each can take its own judgement colour.
const LIMB_BONES: Record<LimbKey, [number, number][]> = {
  lArm: [[5, 7], [7, 9]],
  rArm: [[6, 8], [8, 10]],
  lLeg: [[11, 13], [13, 15]],
  rLeg: [[12, 14], [14, 16]],
};
const TORSO: [number, number][] = [[5, 6], [6, 12], [12, 11], [11, 5]];
const MIN_CONF = 0.25;

const ABSTAIN_LABEL: Record<AbstainReason, string> = {
  occluded: '가림 · 판정 보류',
  'low-conf': '신뢰도 낮음 · 판정 보류',
  'role-exempt': '역할 제외',
};

/** Members whose identity label is in doubt are drawn dashed and faded; this is the alpha factor. */
export const ID_DOUBT_ALPHA = 0.6;

export function abstainLabel(reason: AbstainReason): string {
  return ABSTAIN_LABEL[reason];
}

interface ScreenPerson {
  p: OverlayPerson;
  pts: ([number, number] | null)[];
  heightPx: number;
  head: [number, number];
  headR: number;
  feet: [number, number];
  top: [number, number];
}

function project(state: OverlayState, p: OverlayPerson): ScreenPerson {
  const pts = p.kp.map((k) => (k[2] >= MIN_CONF ? toScreen(state.rect, k[0], k[1]) : null));
  const [bx0, by0, bx1, by1] = p.box;
  const heightPx = Math.max(24, (by1 - by0) * state.rect.h);
  const ank = [pts[15], pts[16]].filter((v): v is [number, number] => !!v);
  const feet: [number, number] = ank.length
    ? [ank.reduce((s, v) => s + v[0], 0) / ank.length, ank.reduce((s, v) => s + v[1], 0) / ank.length]
    : toScreen(state.rect, (bx0 + bx1) / 2, by1);
  const faces = [0, 1, 2, 3, 4].map((i) => pts[i]).filter((v): v is [number, number] => !!v);
  const nose = pts[0];
  const head: [number, number] = nose ?? (faces.length ? [faces.reduce((s, v) => s + v[0], 0) / faces.length, faces.reduce((s, v) => s + v[1], 0) / faces.length] : toScreen(state.rect, (bx0 + bx1) / 2, by0 + 0.03));
  const top = toScreen(state.rect, (bx0 + bx1) / 2, by0);
  return { p, pts, heightPx, head, headR: Math.max(4, heightPx * 0.05), feet, top };
}

function limbColor(sp: ScreenPerson, limb: LimbKey, mode: ColorMode): string {
  const { p } = sp;
  const g: Grade | null | undefined = p.judgement?.limbs[limb];
  if (!p.isMember || !p.judgement || p.judgement.abstain) return NEUTRAL_LIMB;
  if (mode === 'member') return g === 'MISS' ? GRADE_COLORS.MISS : p.color ?? NEUTRAL_LIMB;
  return g ? GRADE_COLORS[g] : GRADE_COLORS.PERFECT;
}

function torsoColor(sp: ScreenPerson, mode: ColorMode): string {
  const { p } = sp;
  if (!p.isMember || !p.judgement || p.judgement.abstain) return NEUTRAL_LIMB;
  if (mode === 'member') return p.color ?? NEUTRAL_LIMB;
  return p.judgement.grade ? GRADE_COLORS[p.judgement.grade] : GRADE_COLORS.PERFECT;
}

function strokeBones(ctx: CanvasRenderingContext2D, sp: ScreenPerson, bones: [number, number][], color: string, lw: number, alpha: number) {
  const segs = bones.filter(([a, b]) => sp.pts[a] && sp.pts[b]);
  if (!segs.length) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // dark outline keeps thin limbs readable on bright footage
  ctx.save();
  ctx.globalAlpha = alpha * 0.55;
  ctx.strokeStyle = 'rgba(4,5,9,0.9)';
  ctx.lineWidth = lw + 4;
  ctx.beginPath();
  for (const [a, b] of segs) {
    ctx.moveTo(...(sp.pts[a] as [number, number]));
    ctx.lineTo(...(sp.pts[b] as [number, number]));
  }
  ctx.stroke();
  ctx.restore();
  // glow pass
  ctx.save();
  ctx.globalAlpha = alpha * 0.9;
  ctx.shadowColor = color;
  ctx.shadowBlur = lw * 2.4;
  ctx.strokeStyle = withAlpha(color, 0.55);
  ctx.lineWidth = lw * 1.5;
  ctx.beginPath();
  for (const [a, b] of segs) {
    ctx.moveTo(...(sp.pts[a] as [number, number]));
    ctx.lineTo(...(sp.pts[b] as [number, number]));
  }
  ctx.stroke();
  ctx.restore();
  // core pass
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (const [a, b] of segs) {
    ctx.moveTo(...(sp.pts[a] as [number, number]));
    ctx.lineTo(...(sp.pts[b] as [number, number]));
  }
  ctx.stroke();
  ctx.restore();
}

function drawFloorGlow(ctx: CanvasRenderingContext2D, sp: ScreenPerson, color: string, alpha: number) {
  const rx = sp.heightPx * 0.24;
  const ry = rx * 0.3;
  ctx.save();
  ctx.translate(sp.feet[0], sp.feet[1] + ry * 0.2);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, withAlpha(color, 0.65 * alpha));
  g.addColorStop(0.55, withAlpha(color, 0.22 * alpha));
  g.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

type PillPart = { text: string; color: string; weight?: number };

function measurePill(ctx: CanvasRenderingContext2D, parts: PillPart[], dot: string | null, fontPx: number) {
  const padX = fontPx * 0.7;
  const gap = fontPx * 0.4;
  const h = fontPx * 1.75;
  const widths = parts.map((p) => {
    ctx.font = `${p.weight ?? 600} ${fontPx}px ${FONT}`;
    return ctx.measureText(p.text).width;
  });
  const dotW = dot ? fontPx * 0.7 + gap : 0;
  const w = padX * 2 + dotW + widths.reduce((s, v) => s + v, 0) + gap * (parts.length - 1);
  return { w, h, padX, gap, widths, dotW };
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, parts: PillPart[], dot: string | null, fontPx: number, alpha: number) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textBaseline = 'middle';
  const { w, h, padX, gap, widths, dotW } = measurePill(ctx, parts, dot, fontPx);
  const left = x - w / 2;
  const top = y - h;
  ctx.fillStyle = 'rgba(10,11,15,0.78)';
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left, top, w, h, h / 2);
  ctx.fill();
  ctx.stroke();
  let cx = left + padX;
  if (dot) {
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(cx + fontPx * 0.35, top + h / 2, fontPx * 0.35, 0, Math.PI * 2);
    ctx.fill();
    cx += dotW;
  }
  parts.forEach((p, i) => {
    ctx.font = `${p.weight ?? 600} ${fontPx}px ${FONT}`;
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, cx, top + h / 2 + 0.5);
    cx += widths[i] + gap;
  });
  ctx.restore();
}

function dashedLine(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, lw: number, dash: number[]) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

/** Dark synthetic stage used when a clip has no video. */
export function drawStage(ctx: CanvasRenderingContext2D, state: OverlayState) {
  const { rect } = state;
  ctx.save();
  const bg = ctx.createLinearGradient(0, 0, 0, state.height);
  bg.addColorStop(0, '#0d0f16');
  bg.addColorStop(0.55, '#10131c');
  bg.addColorStop(1, '#161a25');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, state.width, state.height);
  const spot = ctx.createRadialGradient(rect.x + rect.w / 2, rect.y + rect.h * 0.78, 0, rect.x + rect.w / 2, rect.y + rect.h * 0.78, rect.w * 0.6);
  spot.addColorStop(0, 'rgba(124,131,255,0.14)');
  spot.addColorStop(1, 'rgba(124,131,255,0)');
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, state.width, state.height);
  const h = state.homography;
  if (h) {
    const inv = (x: number, y: number) => applyHomography(h, x, y);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    for (let x = -4; x <= 4; x++) {
      const a = inv(x, 0);
      const b = inv(x, 5);
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.moveTo(...toScreen(rect, a[0], a[1]));
      ctx.lineTo(...toScreen(rect, b[0], b[1]));
      ctx.stroke();
    }
    for (let y = 0; y <= 5; y++) {
      const a = inv(-4, y);
      const b = inv(4, y);
      if (!a || !b) continue;
      ctx.beginPath();
      ctx.moveTo(...toScreen(rect, a[0], a[1]));
      ctx.lineTo(...toScreen(rect, b[0], b[1]));
      ctx.stroke();
    }
  }
  ctx.restore();
}

function floorPoint(state: OverlayState, fx: number, fy: number): [number, number] | null {
  if (!state.homography) return null;
  const q = applyHomography(state.homography, fx, fy);
  return q ? toScreen(state.rect, q[0], q[1]) : null;
}

function drawTargets(ctx: CanvasRenderingContext2D, state: OverlayState) {
  for (const target of state.targets) {
    const ring: [number, number][] = [];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const pt = floorPoint(state, target.floor[0] + Math.cos(a) * 0.4, target.floor[1] + Math.sin(a) * 0.4);
      if (pt) ring.push(pt);
    }
    if (ring.length < 8) continue;
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = withAlpha(target.color, 0.95);
    ctx.fillStyle = withAlpha(target.color, 0.12);
    ctx.beginPath();
    ring.forEach((pt, i) => (i ? ctx.lineTo(...pt) : ctx.moveTo(...pt)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawWave(ctx: CanvasRenderingContext2D, state: OverlayState, byId: Map<string, ScreenPerson>) {
  const wave = state.wave;
  if (!wave) return;
  const nodes = wave.order.map((id, i) => ({ sp: byId.get(id), lag: wave.lagSec[i] ?? 0 })).filter((n): n is { sp: ScreenPerson; lag: number } => !!n.sp);
  if (nodes.length < 2) return;
  const lift = (sp: ScreenPerson) => Math.max(34, sp.heightPx * 0.2);
  const pts = nodes.map(({ sp }) => [sp.top[0], sp.top[1] - lift(sp)] as [number, number]);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = '#7C83FF';
  ctx.shadowBlur = 12;
  ctx.strokeStyle = 'rgba(160,166,255,0.9)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  pts.forEach((pt, i) => {
    if (i === 0) ctx.moveTo(...pt);
    else {
      const prev = pts[i - 1];
      ctx.quadraticCurveTo((prev[0] + pt[0]) / 2, Math.min(prev[1], pt[1]) - 14, pt[0], pt[1]);
    }
  });
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;
  // arrow heads at segment midpoints
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const mx = (x0 + x1) / 2;
    const my = Math.min(y0, y1) - 7;
    const ang = Math.atan2(y1 - y0, x1 - x0);
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(ang);
    ctx.fillStyle = 'rgba(190,195,255,0.95)';
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(-5, -5);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // active member ring + order badges
  nodes.forEach(({ sp, lag }, i) => {
    const active = state.t >= wave.t0 + lag - 0.05 && state.t <= wave.t0 + lag + 0.3;
    const [x, y] = pts[i];
    ctx.fillStyle = active ? '#7C83FF' : 'rgba(18,20,30,0.88)';
    ctx.strokeStyle = active ? '#fff' : 'rgba(190,195,255,0.7)';
    ctx.lineWidth = active ? 2 : 1.5;
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `700 11px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), x, y + 0.5);
    ctx.textAlign = 'left';
    void sp;
  });
  ctx.restore();
}

function drawFx(ctx: CanvasRenderingContext2D, state: OverlayState, scored: ScreenPerson[]) {
  if (scored.length === 0) return;
  // Symmetry axis (only meaningful when everyone does the same / mirrored move).
  if ((state.pattern === 'unison' || state.pattern === 'mirror') && scored.length >= 2) {
    const mids = scored.map((s) => {
      const l = s.pts[11];
      const r = s.pts[12];
      return l && r ? (l[0] + r[0]) / 2 : s.feet[0];
    });
    const cx = mids.reduce((a, b) => a + b, 0) / mids.length;
    const y0 = Math.min(...scored.map((s) => s.top[1])) - 24;
    const y1 = Math.max(...scored.map((s) => s.feet[1])) + 10;
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0.12)');
    ctx.save();
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(cx, y0);
    ctx.lineTo(cx, y1);
    ctx.stroke();
    ctx.restore();
  }
  // Spacing bars between neighbouring feet (skipped on very crowded stages where they turn into noise).
  const sorted = [...scored].sort((a, b) => a.feet[0] - b.feet[0]);
  for (let i = 1; i < sorted.length && sorted.length <= 8; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    const y = (a.feet[1] + b.feet[1]) / 2 + 4;
    const x0 = a.feet[0] + a.heightPx * 0.05;
    const x1 = b.feet[0] - b.heightPx * 0.05;
    if (x1 - x0 < 14) continue;
    ctx.save();
    ctx.strokeStyle = 'rgba(245,200,75,0.85)';
    ctx.fillStyle = 'rgba(245,200,75,0.95)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.moveTo(x0, y - 4);
    ctx.lineTo(x0, y + 4);
    ctx.moveTo(x1, y - 4);
    ctx.lineTo(x1, y + 4);
    ctx.stroke();
    if (a.p.floor && b.p.floor && x1 - x0 > 46) {
      const d = Math.hypot(a.p.floor[0] - b.p.floor[0], a.p.floor[1] - b.p.floor[1]);
      ctx.font = `600 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`${d.toFixed(2)}m`, (x0 + x1) / 2, y + 5);
    }
    ctx.restore();
  }
  // Neon link when everyone is PERFECT.
  if (scored.length >= 2 && scored.every((s) => s.p.judgement?.grade === 'PERFECT')) {
    ctx.save();
    ctx.strokeStyle = 'rgba(60,203,127,0.9)';
    ctx.shadowColor = '#3CCB7F';
    ctx.shadowBlur = 14;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    sorted.forEach((s, i) => (i ? ctx.lineTo(s.feet[0], s.feet[1]) : ctx.moveTo(s.feet[0], s.feet[1])));
    ctx.stroke();
    ctx.restore();
  }
}

/** Draws the whole overlay for one frame. Pure function of `state`; the caller owns clearing and DPR scaling. */
export function drawOverlay(ctx: CanvasRenderingContext2D, state: OverlayState): void {
  ctx.clearRect(0, 0, state.width, state.height);
  if (state.stage) drawStage(ctx, state);
  if (!state.skeleton) return;

  const shown = state.people.filter((p) => !p.excluded || state.editor);
  const screen = shown.map((p) => project(state, p));
  const byId = new Map(screen.map((s) => [s.p.id, s]));
  const dimOf = (s: ScreenPerson): number => {
    if (s.p.excluded) return 0.28;
    if (state.focusId && s.p.id !== state.focusId) return 0.2;
    if (s.p.occluded) return 0.55;
    return 1;
  };
  const doubtOf = (s: ScreenPerson): boolean => s.p.isMember && isIdUncertain(s.p.idConfidence);

  if (state.fx) {
    drawTargets(ctx, state);
    const scored = screen.filter((s) => s.p.isMember && !s.p.excluded && (!state.focusId || true));
    drawFx(ctx, state, scored);
  }

  // Back-to-front so nearer (lower on screen) people overlap farther ones.
  const ordered = [...screen].sort((a, b) => a.feet[1] - b.feet[1]);
  for (const sp of ordered) {
    const { p } = sp;
    const doubt = doubtOf(sp);
    const dim = dimOf(sp) * (doubt ? ID_DOUBT_ALPHA : 1);
    const glowColor = p.color ?? NEUTRAL_LIMB;
    if (state.fx && p.isMember && !p.excluded) drawFloorGlow(ctx, sp, glowColor, dim);
    const lw = Math.min(12, Math.max(3, sp.heightPx * 0.03));
    const abstain = p.judgement?.abstain ?? null;
    ctx.save();
    if (p.excluded || (!p.isMember && !abstain)) ctx.setLineDash([]);
    if (doubt) ctx.setLineDash([lw * 1.5, lw * 1.2]);
    // torso
    strokeBones(ctx, sp, TORSO, torsoColor(sp, state.colorMode), lw * 0.8, dim * (abstain ? 0.5 : 0.9));
    (Object.keys(LIMB_BONES) as LimbKey[]).forEach((limb) => strokeBones(ctx, sp, LIMB_BONES[limb], limbColor(sp, limb, state.colorMode), lw, dim * (abstain ? 0.5 : 1)));
    // neck + head
    const ls = sp.pts[5];
    const rs = sp.pts[6];
    if (ls && rs) {
      const neck: [number, number] = [(ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2];
      ctx.globalAlpha = dim * 0.9;
      ctx.strokeStyle = torsoColor(sp, state.colorMode);
      ctx.lineWidth = lw * 0.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(...neck);
      ctx.lineTo(sp.head[0], sp.head[1] + sp.headR * 0.8);
      ctx.stroke();
    }
    ctx.globalAlpha = dim;
    ctx.fillStyle = '#F4F5FA';
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = lw * 1.5;
    ctx.beginPath();
    ctx.arc(sp.head[0], sp.head[1], sp.headR, 0, Math.PI * 2);
    ctx.fill();
    if (doubt) {
      // dashed ring around the head: "this label may belong to someone else"
      ctx.shadowBlur = 0;
      ctx.globalAlpha = Math.min(1, dim + 0.3);
      ctx.strokeStyle = '#F5C84B';
      ctx.lineWidth = Math.max(1.5, lw * 0.5);
      ctx.setLineDash([lw * 0.9, lw * 0.9]);
      ctx.beginPath();
      ctx.arc(sp.head[0], sp.head[1], sp.headR * 1.9, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // wrist rings on the pose-defining moves (point moves) are left to later work.
  }

  drawWave(ctx, state, byId);

  if (state.labels) {
    // Place name chips left-to-right; when two would overlap, lift the later one (crowded stages, 10-20 members).
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const items = [...screen].sort((a, b) => a.top[0] - b.top[0]);
    for (const sp of items) {
      const { p } = sp;
      const dim = dimOf(sp);
      const doubt = doubtOf(sp);
      const fontPx = Math.min(15, Math.max(11, sp.heightPx * 0.034));
      const x = sp.top[0];
      const baseY = Math.min(sp.head[1] - sp.headR - 8, sp.top[1] - 4);
      const abstain = p.judgement?.abstain ?? null;
      let parts: PillPart[];
      let dot: string | null = p.color;
      if (!p.isMember) {
        parts = [{ text: p.excluded ? `${p.id} · 제외됨` : `${p.id} · 미배정`, color: '#C3C8D6', weight: 500 }];
        dot = null;
      } else if (abstain) {
        parts = [{ text: p.name, color: '#E9EBF2' }, { text: abstainLabel(abstain), color: '#F5C84B', weight: 500 }];
        if (doubt) parts.push({ text: 'ID 확인 필요', color: '#F5C84B', weight: 500 });
      } else {
        parts = [{ text: p.name, color: '#E9EBF2' }];
        if (p.live !== null) parts.push({ text: `${p.live.toFixed(0)}%`, color: scoreColor(p.live) });
        if (doubt) parts.push({ text: 'ID 확인 필요', color: '#F5C84B', weight: 500 });
      }
      const { w, h } = measurePill(ctx, parts, dot, fontPx);
      let y = baseY;
      for (let row = 0; row < 8; row++) {
        y = baseY - row * (h + 3);
        const r = { x0: x - w / 2 - 2, x1: x + w / 2 + 2, y0: y - h, y1: y };
        if (!placed.some((q) => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0)) break;
      }
      placed.push({ x0: x - w / 2 - 2, x1: x + w / 2 + 2, y0: y - h, y1: y });
      if (y < baseY - 1) dashedLine(ctx, x, y, x, baseY + 4, 'rgba(255,255,255,0.3)', 1, [2, 3]);
      pill(ctx, x, y, parts, dot, fontPx, dim);
    }
  }

  // Editor chrome: outline every person, highlight the selection.
  if (state.editor) {
    for (const sp of screen) {
      const [x0, y0, x1, y1] = sp.p.box;
      const [sx0, sy0] = toScreen(state.rect, x0, y0);
      const [sx1, sy1] = toScreen(state.rect, x1, y1);
      const selected = sp.p.id === state.selectedId;
      ctx.save();
      ctx.strokeStyle = selected ? '#7C83FF' : 'rgba(255,255,255,0.28)';
      ctx.lineWidth = selected ? 2.5 : 1;
      ctx.setLineDash(selected ? [] : [4, 4]);
      ctx.beginPath();
      ctx.roundRect(sx0 - 6, sy0 - 6, sx1 - sx0 + 12, sy1 - sy0 + 12, 8);
      if (selected) {
        ctx.fillStyle = 'rgba(124,131,255,0.1)';
        ctx.fill();
      }
      ctx.stroke();
      ctx.restore();
    }
  }
}
