import {
  BAR_COUNTS,
  POSE_ARM_ANGLES,
  STAGE_DIMENSIONS_M,
  formationPositions,
  interpolateArmAngles,
  type ArmPoseAngles,
  type ExpandedRoutine,
  type ExpandedRoutineCell,
  type Routine,
  type RoutineFormationObservation,
  type RoutinePose,
  type RoutineStep,
  type StagePoint,
} from '../../../packages/shared-domain/src/index.ts';
import type { RoutineEvaluationReport } from '../../../packages/kc-eval/src/index.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const STAGE_COLORS = {
  canvas: '#090B10',
  surface: '#11151E',
  hairline: 'rgba(255,255,255,0.08)',
  volt: '#CCFF00',
  cyan: '#38BDF8',
  emerald: '#10B981',
  coral: '#FF5A5F',
  amber: '#F59E0B',
  teal: '#2DD4BF',
  ink: '#E6EAF2',
  muted: '#8B93A7',
  dim: '#4A5263',
} as const;

const ARRIVAL_DRIFT_ALERT_M = 0.35;
const SNAP_WINDOW_BEATS = 0.38;
const MONO = "'JetBrains Mono', 'SF Mono', ui-monospace, Menlo, Consolas, monospace";

type Attrs = Record<string, string | number>;

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, text?: string): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function stageDistanceM(a: StagePoint, b: StagePoint): number {
  const dx = ((b.x - a.x) / 2) * STAGE_DIMENSIONS_M.width;
  const dy = (b.y - a.y) * STAGE_DIMENSIONS_M.depth;
  return Math.hypot(dx, dy);
}

function wrapIndex(playheadFloat: number, total: number): number {
  return ((Math.floor(playheadFloat) % total) + total) % total;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Keeps one static layer (defs/backdrop) per SVG and swaps only the dynamic layer each frame,
 * so 60fps playback does not rebuild gradients, filters and grids.
 */
function layers(svg: SVGSVGElement, key: string, build: (staticLayer: SVGGElement) => void): SVGGElement {
  let staticLayer = svg.querySelector<SVGGElement>(':scope > g[data-layer="static"]');
  let dynamicLayer = svg.querySelector<SVGGElement>(':scope > g[data-layer="dynamic"]');
  if (!staticLayer || staticLayer.dataset.key !== key || !dynamicLayer) {
    svg.replaceChildren();
    staticLayer = svgEl('g', { 'data-layer': 'static', 'data-key': key });
    dynamicLayer = svgEl('g', { 'data-layer': 'dynamic' });
    build(staticLayer);
    svg.append(staticLayer, dynamicLayer);
  }
  dynamicLayer.replaceChildren();
  return dynamicLayer;
}

/* ───────────────────────────── Front (audience) stage ───────────────────────────── */

const FRONT_W = 720;
const FRONT_H = 300;
const HORIZON_Y = 116;
const FLOOR_FRONT_Y = 282;
const FLOOR_HALF_W = 318;
const DEPTH_GAIN = 0.75;

function project(x: number, depth: number): { sx: number; sy: number; scale: number } {
  const z = 1 + depth * DEPTH_GAIN;
  return {
    sx: FRONT_W / 2 + (x * FLOOR_HALF_W) / z,
    sy: HORIZON_Y + (FLOOR_FRONT_Y - HORIZON_Y) / z,
    scale: 1.08 / z,
  };
}

function buildFrontBackdrop(g: SVGGElement): void {
  const defs = svgEl('defs');
  defs.innerHTML = `
    <linearGradient id="fs-sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0B0E15"/><stop offset="0.55" stop-color="#0E121B"/><stop offset="1" stop-color="#090B10"/>
    </linearGradient>
    <linearGradient id="fs-floor" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#121722"/><stop offset="1" stop-color="#1A2030"/>
    </linearGradient>
    <linearGradient id="fs-beam" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#F5F9FF" stop-opacity="0.16"/><stop offset="1" stop-color="#F5F9FF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="fs-beam-volt" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#CCFF00" stop-opacity="0.10"/><stop offset="1" stop-color="#CCFF00" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="fs-pool" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#DDE6FF" stop-opacity="0.16"/><stop offset="1" stop-color="#DDE6FF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="fs-pom" cx="0.4" cy="0.35" r="0.65">
      <stop offset="0" stop-color="#F4FFB3"/><stop offset="0.55" stop-color="#CCFF00"/><stop offset="1" stop-color="#8DB800"/>
    </radialGradient>
    <filter id="fs-glow" x="-80%" y="-80%" width="260%" height="260%">
      <feGaussianBlur stdDeviation="3.2" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="fs-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2"/></filter>`;
  g.append(defs);
  g.append(svgEl('rect', { x: 0, y: 0, width: FRONT_W, height: FRONT_H, fill: 'url(#fs-sky)' }));

  // Back wall LED strip lines
  for (let i = 0; i < 6; i++) {
    g.append(
      svgEl('line', {
        x1: 40,
        x2: FRONT_W - 40,
        y1: 34 + i * 13,
        y2: 34 + i * 13,
        stroke: '#ffffff',
        'stroke-opacity': 0.025 + (i % 2) * 0.01,
      }),
    );
  }

  // Spotlight beams from the truss
  const beams: [number, number, string][] = [
    [150, 250, 'url(#fs-beam)'],
    [360, 360, 'url(#fs-beam-volt)'],
    [570, 470, 'url(#fs-beam)'],
  ];
  for (const [srcX, dstX, fill] of beams) {
    g.append(
      svgEl('polygon', {
        points: `${srcX - 6},0 ${srcX + 6},0 ${dstX + 120},${FLOOR_FRONT_Y} ${dstX - 120},${FLOOR_FRONT_Y}`,
        fill,
      }),
    );
    g.append(svgEl('rect', { x: srcX - 14, y: 0, width: 28, height: 6, rx: 2, fill: '#1E2533' }));
    g.append(svgEl('circle', { cx: srcX, cy: 6, r: 2.4, fill: '#F5F9FF', opacity: 0.8, filter: 'url(#fs-soft)' }));
  }

  // Floor plane
  const tl = project(-1.12, 1);
  const tr = project(1.12, 1);
  const br = project(1.12, -0.06);
  const bl = project(-1.12, -0.06);
  g.append(
    svgEl('polygon', {
      points: `${tl.sx},${tl.sy} ${tr.sx},${tr.sy} ${br.sx},${br.sy} ${bl.sx},${bl.sy}`,
      fill: 'url(#fs-floor)',
      stroke: 'rgba(255,255,255,0.08)',
    }),
  );

  // Perspective grid (1 m columns, 1 m rows on an 8 m × 4 m deck)
  for (let i = 0; i <= 8; i++) {
    const x = -1 + i / 4;
    const a = project(x, 1);
    const b = project(x, 0);
    g.append(
      svgEl('line', {
        x1: a.sx,
        y1: a.sy,
        x2: b.sx,
        y2: b.sy,
        stroke: i === 4 ? 'rgba(56,189,248,0.22)' : 'rgba(255,255,255,0.06)',
        'stroke-dasharray': i === 4 ? '3 4' : '0',
      }),
    );
  }
  for (let j = 0; j <= 4; j++) {
    const d = j / 4;
    const a = project(-1, d);
    const b = project(1, d);
    g.append(svgEl('line', { x1: a.sx, y1: a.sy, x2: b.sx, y2: b.sy, stroke: 'rgba(255,255,255,0.06)' }));
  }

  // Light pools
  for (const [x, d] of [
    [-0.55, 0.45],
    [0, 0.35],
    [0.55, 0.45],
  ] as const) {
    const p = project(x, d);
    g.append(svgEl('ellipse', { cx: p.sx, cy: p.sy, rx: 120 * p.scale, ry: 22 * p.scale, fill: 'url(#fs-pool)' }));
  }

  // Front lip + audience marker
  g.append(
    svgEl('line', { x1: bl.sx, y1: bl.sy, x2: br.sx, y2: br.sy, stroke: 'rgba(204,255,0,0.35)', 'stroke-width': 1.2 }),
    svgEl(
      'text',
      {
        x: FRONT_W / 2,
        y: FRONT_H - 4,
        'text-anchor': 'middle',
        fill: STAGE_COLORS.dim,
        'font-size': 8.5,
        'letter-spacing': 2,
        'font-family': MONO,
      },
      'AUDIENCE · FRONT CAM',
    ),
  );
}

function armEndpoints(sx: number, sy: number, upperDeg: number, forearmDeg: number, upperLen: number, forearmLen: number) {
  const u = degToRad(upperDeg);
  const f = degToRad(forearmDeg);
  const elbowX = sx + Math.cos(u) * upperLen;
  const elbowY = sy - Math.sin(u) * upperLen;
  return { elbowX, elbowY, wristX: elbowX + Math.cos(f) * forearmLen, wristY: elbowY - Math.sin(f) * forearmLen };
}

function legPose(step: RoutineStep | null, s: number, beatPhase: number) {
  const bounce = Math.sin(beatPhase * Math.PI);
  switch (step) {
    case 'jump':
      return { l: -13, r: 13, lLift: 0.74, rLift: 0.74, body: -14 * s * bounce };
    case 'step-left':
      return { l: -17, r: 6, lLift: 0.95, rLift: 1, body: 0 };
    case 'step-right':
      return { l: -6, r: 17, lLift: 1, rLift: 0.95, body: 0 };
    case 'v-step':
      return { l: -16, r: 16, lLift: 0.98, rLift: 0.98, body: -2 * s * bounce };
    case 'march':
      return { l: -7, r: 7, lLift: beatPhase < 0.5 ? 0.8 : 1, rLift: beatPhase < 0.5 ? 1 : 0.8, body: 0 };
    case 'bounce':
      return { l: -8, r: 8, lLift: 0.97, rLift: 0.97, body: 3 * s * bounce };
    default:
      return { l: -8, r: 8, lLift: 1, rLift: 1, body: 0 };
  }
}

interface FigureStyle {
  limb: string;
  joint: string;
  torso: string;
  skirt: string;
  pom: 'volt' | string;
  opacity: number;
  dashed: boolean;
}

function drawFigure(
  parent: SVGGElement,
  cx: number,
  footY: number,
  angles: ArmPoseAngles,
  step: RoutineStep | null,
  s: number,
  style: FigureStyle,
  beatPhase: number,
): { headY: number; shoulderY: number; shoulderHalf: number } {
  const legLen = 40 * s;
  const leg = legPose(step, s, beatPhase);
  const hipY = footY - legLen + leg.body;
  const shoulderY = hipY - 34 * s;
  const shoulderHalf = 10.5 * s;
  const headY = shoulderY - 13 * s;
  const g = svgEl('g', { opacity: style.opacity });
  const dash: Attrs = style.dashed ? { 'stroke-dasharray': `${4 * s} ${3 * s}` } : {};

  if (!style.dashed) {
    g.append(
      svgEl('ellipse', {
        cx,
        cy: footY + 2,
        rx: 17 * s,
        ry: 4.2 * s,
        fill: '#000',
        opacity: step === 'jump' ? 0.25 : 0.55,
      }),
    );
  }

  // Legs (thigh + shin with knee joint)
  for (const [side, footDx, lift] of [
    [-1, leg.l, leg.lLift],
    [1, leg.r, leg.rLift],
  ] as const) {
    const hipX = cx + side * 4.5 * s;
    const footX = cx + footDx * s;
    // Airborne on jumps; otherwise feet stay planted while the hips bounce
    const fY = step === 'jump' ? hipY + legLen * lift : footY - legLen * (1 - lift);
    const kneeX = (hipX + footX) / 2 + side * 1.5 * s;
    const kneeY = (hipY + fY) / 2 - (lift < 0.9 ? 4 * s : 0);
    g.append(
      svgEl('polyline', {
        points: `${hipX},${hipY} ${kneeX},${kneeY} ${footX},${fY}`,
        fill: 'none',
        stroke: style.limb,
        'stroke-width': 4.4 * s,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        ...dash,
      }),
    );
    if (!style.dashed) {
      g.append(
        svgEl('circle', { cx: kneeX, cy: kneeY, r: 1.6 * s, fill: style.joint }),
        svgEl('ellipse', { cx: footX + side * 1.5 * s, cy: fY + 1, rx: 4 * s, ry: 1.8 * s, fill: style.limb }),
      );
    }
  }

  // Skirt + tapered torso (uniform)
  if (!style.dashed) {
    g.append(
      svgEl('polygon', {
        points: `${cx - 7 * s},${hipY - 6 * s} ${cx + 7 * s},${hipY - 6 * s} ${cx + 12 * s},${hipY + 9 * s} ${cx - 12 * s},${hipY + 9 * s}`,
        fill: style.skirt,
      }),
    );
  }
  g.append(
    svgEl('path', {
      d: `M ${cx - shoulderHalf} ${shoulderY} L ${cx + shoulderHalf} ${shoulderY} L ${cx + 6.5 * s} ${hipY - 5 * s} L ${cx - 6.5 * s} ${hipY - 5 * s} Z`,
      fill: style.dashed ? 'none' : style.torso,
      stroke: style.limb,
      'stroke-width': 1.3 * s,
      'stroke-linejoin': 'round',
      ...dash,
    }),
  );
  if (!style.dashed) {
    g.append(
      svgEl('line', {
        x1: cx - 6 * s,
        y1: shoulderY + 9 * s,
        x2: cx + 6 * s,
        y2: shoulderY + 9 * s,
        stroke: STAGE_COLORS.volt,
        'stroke-width': 1.4 * s,
        opacity: 0.75,
      }),
    );
  }

  // Head + neck
  g.append(
    svgEl('line', { x1: cx, y1: shoulderY, x2: cx, y2: headY + 6 * s, stroke: style.limb, 'stroke-width': 3 * s, ...dash }),
    svgEl('circle', {
      cx,
      cy: headY,
      r: 7.4 * s,
      fill: style.dashed ? 'none' : style.limb,
      stroke: style.limb,
      'stroke-width': 1.2 * s,
      ...dash,
    }),
  );
  if (!style.dashed) {
    g.append(
      svgEl('path', {
        d: `M ${cx - 7.6 * s} ${headY - 0.5 * s} A ${7.6 * s} ${7.6 * s} 0 0 1 ${cx + 7.6 * s} ${headY - 0.5 * s} Q ${cx + 10 * s} ${headY + 6 * s} ${cx + 9 * s} ${headY + 10 * s}`,
        fill: '#1B2130',
        stroke: 'none',
      }),
    );
  }

  // Arms (upper + forearm with elbow joint) and pom-poms
  const poms: SVGElement[] = [];
  for (const [sx, upper, fore] of [
    [cx - shoulderHalf, angles.leftUpper, angles.leftForearm],
    [cx + shoulderHalf, angles.rightUpper, angles.rightForearm],
  ] as const) {
    const arm = armEndpoints(sx, shoulderY, upper, fore, 17.5 * s, 16.5 * s);
    g.append(
      svgEl('polyline', {
        points: `${sx},${shoulderY} ${arm.elbowX},${arm.elbowY} ${arm.wristX},${arm.wristY}`,
        fill: 'none',
        stroke: style.limb,
        'stroke-width': 3.6 * s,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        ...dash,
      }),
    );
    if (!style.dashed) {
      g.append(svgEl('circle', { cx: arm.elbowX, cy: arm.elbowY, r: 1.5 * s, fill: style.joint }));
      const pomFill = style.pom === 'volt' ? 'url(#fs-pom)' : style.pom;
      poms.push(
        svgEl('circle', { cx: arm.wristX, cy: arm.wristY, r: 6.4 * s, fill: pomFill, filter: 'url(#fs-glow)' }),
        svgEl('circle', { cx: arm.wristX - 1.8 * s, cy: arm.wristY - 1.8 * s, r: 1.6 * s, fill: '#fff', opacity: 0.55 }),
      );
    }
  }
  g.append(...poms);
  parent.append(g);
  return { headY, shoulderY, shoulderHalf };
}

function angleArc(parent: SVGGElement, sx: number, sy: number, angleDeg: number, side: -1 | 1, s: number): void {
  const base = side === 1 ? 0 : 180;
  let rel = side === 1 ? angleDeg : 180 - angleDeg;
  rel = ((rel + 540) % 360) - 180;
  if (Math.abs(rel) < 4) return;
  const r = 15 * s;
  const a0 = degToRad(base);
  const a1 = degToRad(angleDeg);
  const x0 = sx + Math.cos(a0) * r;
  const y0 = sy - Math.sin(a0) * r;
  const x1 = sx + Math.cos(a1) * r;
  const y1 = sy - Math.sin(a1) * r;
  const sweep = (side === 1) === rel > 0 ? 0 : 1;
  const large = Math.abs(rel) > 180 ? 1 : 0;
  parent.append(
    svgEl('line', {
      x1: sx,
      y1: sy,
      x2: sx + side * r * 1.25,
      y2: sy,
      stroke: STAGE_COLORS.cyan,
      'stroke-width': 0.8,
      opacity: 0.5,
      'stroke-dasharray': '2 2',
    }),
    svgEl('path', {
      d: `M ${x0} ${y0} A ${r} ${r} 0 ${large} ${sweep} ${x1} ${y1}`,
      fill: 'none',
      stroke: STAGE_COLORS.cyan,
      'stroke-width': 1.1,
      opacity: 0.85,
    }),
  );
  const mid = degToRad(base + (side === 1 ? rel / 2 : -rel / 2));
  parent.append(
    svgEl(
      'text',
      {
        x: sx + Math.cos(mid) * (r + 9 * s),
        y: sy - Math.sin(mid) * (r + 9 * s) + 3,
        'text-anchor': 'middle',
        fill: STAGE_COLORS.cyan,
        'font-size': Math.max(7.5, 8.5 * s),
        'font-family': MONO,
      },
      `${Math.round(Math.abs(rel))}°`,
    ),
  );
}

function badge(parent: SVGGElement, cx: number, y: number, label: string, color: string): void {
  const w = label.length * 9 + 14;
  parent.append(
    svgEl('rect', {
      x: cx - w / 2,
      y: y - 15,
      width: w,
      height: 15,
      rx: 7.5,
      fill: color,
      'fill-opacity': 0.16,
      stroke: color,
      'stroke-opacity': 0.7,
      'stroke-width': 0.8,
    }),
    svgEl(
      'text',
      { x: cx, y: y - 4.4, 'text-anchor': 'middle', fill: color, 'font-size': 9, 'font-weight': 700 },
      label,
    ),
  );
}

export interface FrontStageOptions {
  evaluation?: RoutineEvaluationReport | null;
  showOverlay?: boolean;
  /** Member whose shoulder angles get the arc indicator; defaults to the first mismatch or center member. */
  focusMember?: number | null;
}

export function renderFrontSquadStage(
  svg: SVGSVGElement,
  routine: Routine,
  expanded: ExpandedRoutine,
  playheadFloat: number,
  options: FrontStageOptions = {},
): void {
  svg.setAttribute('viewBox', `0 0 ${FRONT_W} ${FRONT_H}`);
  const dyn = layers(svg, 'front-v2', buildFrontBackdrop);
  const { evaluation = null, showOverlay = true } = options;
  const total = expanded.totalCounts;
  const curr = wrapIndex(playheadFloat, total);
  const frac = Math.max(0, playheadFloat - Math.floor(playheadFloat));
  const prev = curr > 0 ? curr - 1 : -1;
  const snap = Math.min(1, frac / SNAP_WINDOW_BEATS);
  const barIndex = Math.floor(curr / BAR_COUNTS);
  const fallback = formationPositions(routine.bars[barIndex].formation, routine.members.length);

  // Beat pulse on the stage lip
  const pulse = (1 - frac) ** 3;
  const lipL = project(-1.12, -0.06);
  const lipR = project(1.12, -0.06);
  const downbeat = curr % BAR_COUNTS === 0;
  dyn.append(
    svgEl('line', {
      x1: lipL.sx,
      y1: lipL.sy,
      x2: lipR.sx,
      y2: lipR.sy,
      stroke: STAGE_COLORS.volt,
      'stroke-width': downbeat ? 3 : 2,
      opacity: pulse * (downbeat ? 0.9 : 0.5),
      filter: 'url(#fs-glow)',
    }),
  );

  const members = routine.members.map((name, m) => {
    const cell = expanded.cells[m][curr];
    const prevCell: ExpandedRoutineCell | null = prev >= 0 ? expanded.cells[m][prev] : null;
    const target = cell ? cell.position : fallback[m];
    const start = prevCell ? prevCell.position : target;
    const pos = cell?.moving ? { x: start.x + (target.x - start.x) * frac, y: start.y + (target.y - start.y) * frac } : target;
    return { name, m, cell, prevCell, pos, evalCell: evaluation?.cells[m]?.[curr] };
  });

  let focus = options.focusMember ?? null;
  if (focus === null || focus < 0 || focus >= members.length) {
    const mismatch = showOverlay ? members.find((mm) => mm.evalCell?.pose.status === 'mismatch') : undefined;
    focus = mismatch ? mismatch.m : Math.floor((members.length - 1) / 2);
  }

  for (const mem of [...members].sort((a, b) => b.pos.y - a.pos.y)) {
    const { sx, sy, scale } = project(mem.pos.x, mem.pos.y);
    const s = scale;
    const g = svgEl('g', { 'data-member': mem.m });
    const status = mem.cell ? (showOverlay ? mem.evalCell?.pose.status : undefined) : 'waiting';

    const style: FigureStyle = {
      limb: STAGE_COLORS.ink,
      joint: '#9AA4B2',
      torso: '#232B3D',
      skirt: '#2E3850',
      pom: 'volt',
      opacity: 1,
      dashed: false,
    };
    let badgeLabel = '';
    let badgeColor: string = STAGE_COLORS.muted;

    if (status === 'waiting') {
      Object.assign(style, { limb: STAGE_COLORS.dim, joint: STAGE_COLORS.dim, pom: STAGE_COLORS.dim, opacity: 0.7, dashed: true });
      badgeLabel = '대기';
    } else if (status === 'mismatch') {
      Object.assign(style, { limb: '#FFB4B6', torso: '#3A2128', skirt: '#4A2630', pom: STAGE_COLORS.coral });
      badgeLabel = '불일치';
      badgeColor = STAGE_COLORS.coral;
    } else if (status === 'abstained') {
      Object.assign(style, { limb: '#C9CFDA', pom: STAGE_COLORS.amber, opacity: 0.8 });
      badgeLabel = '보류';
      badgeColor = STAGE_COLORS.amber;
    } else if (status === 'overridden') {
      Object.assign(style, { limb: '#BDF5EC', pom: STAGE_COLORS.teal });
      badgeLabel = '의도허용';
      badgeColor = STAGE_COLORS.teal;
    }

    const beatPhase = frac;
    const step = mem.cell?.step ?? null;

    // Ghost target skeleton for mismatches
    if (status === 'mismatch' && mem.evalCell?.pose.expected) {
      drawFigure(
        g,
        sx,
        sy,
        POSE_ARM_ANGLES[mem.evalCell.pose.expected],
        step,
        s,
        { ...style, limb: STAGE_COLORS.emerald, joint: STAGE_COLORS.emerald, opacity: 0.75, dashed: true },
        beatPhase,
      );
    }

    const displayPose: RoutinePose =
      status === 'mismatch' && mem.evalCell?.pose.observed ? mem.evalCell.pose.observed : mem.cell?.pose ?? 'neutral';
    const angles =
      mem.cell && mem.prevCell && status !== 'mismatch'
        ? interpolateArmAngles(mem.prevCell.pose, displayPose, snap)
        : POSE_ARM_ANGLES[displayPose];

    const fig = drawFigure(g, sx, sy, angles, step, s, style, beatPhase);

    if (mem.m === focus && mem.cell && snap >= 0.98 && displayPose !== 'neutral') {
      angleArc(g, sx - fig.shoulderHalf, fig.shoulderY, angles.leftUpper, -1, s);
      angleArc(g, sx + fig.shoulderHalf, fig.shoulderY, angles.rightUpper, 1, s);
    }

    g.append(
      svgEl(
        'text',
        {
          x: sx,
          y: sy + 14 * s + 4,
          'text-anchor': 'middle',
          fill: mem.m === focus ? STAGE_COLORS.ink : STAGE_COLORS.muted,
          'font-size': Math.max(8.5, 10 * s),
          'font-weight': 600,
        },
        mem.name,
      ),
    );
    if (mem.cell?.tailCarry) {
      g.append(
        svgEl('text', { x: sx, y: sy + 14 * s + 15, 'text-anchor': 'middle', fill: STAGE_COLORS.amber, 'font-size': 8 }, '파도 꼬리'),
      );
    }
    if (badgeLabel) badge(g, sx, fig.headY - 12 * s, badgeLabel, badgeColor);
    dyn.append(g);
  }
}

/* ───────────────────────────── Top-down radar minimap ───────────────────────────── */

const TOP_W = 400;
const TOP_H = 228;
const TOP_PAD_X = 22;
const TOP_PAD_TOP = 16;
const TOP_STAGE_W = TOP_W - TOP_PAD_X * 2;
const TOP_STAGE_H = TOP_STAGE_W / 2;

function toRadar(p: StagePoint): { x: number; y: number } {
  return { x: TOP_PAD_X + ((p.x + 1) / 2) * TOP_STAGE_W, y: TOP_PAD_TOP + (1 - p.y) * TOP_STAGE_H };
}

function buildRadarBackdrop(g: SVGGElement): void {
  const defs = svgEl('defs');
  defs.innerHTML = `
    <radialGradient id="td-glow" cx="0.5" cy="1" r="0.9">
      <stop offset="0" stop-color="#38BDF8" stop-opacity="0.10"/><stop offset="1" stop-color="#38BDF8" stop-opacity="0"/>
    </radialGradient>
    <marker id="td-arrow-cyan" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,0 L8,4 L0,8 z" fill="#38BDF8"/>
    </marker>
    <marker id="td-arrow-coral" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0,0 L8,4 L0,8 z" fill="#FF5A5F"/>
    </marker>
    <filter id="td-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.4"/></filter>`;
  g.append(defs);
  g.append(svgEl('rect', { x: 0, y: 0, width: TOP_W, height: TOP_H, fill: STAGE_COLORS.canvas }));
  g.append(
    svgEl('rect', {
      x: TOP_PAD_X,
      y: TOP_PAD_TOP,
      width: TOP_STAGE_W,
      height: TOP_STAGE_H,
      rx: 4,
      fill: '#0D1119',
      stroke: 'rgba(255,255,255,0.10)',
    }),
    svgEl('rect', { x: TOP_PAD_X, y: TOP_PAD_TOP, width: TOP_STAGE_W, height: TOP_STAGE_H, rx: 4, fill: 'url(#td-glow)' }),
  );
  const cellW = TOP_STAGE_W / STAGE_DIMENSIONS_M.width;
  const cellH = TOP_STAGE_H / STAGE_DIMENSIONS_M.depth;
  for (let i = 1; i < STAGE_DIMENSIONS_M.width; i++) {
    const x = TOP_PAD_X + i * cellW;
    g.append(
      svgEl('line', {
        x1: x,
        x2: x,
        y1: TOP_PAD_TOP,
        y2: TOP_PAD_TOP + TOP_STAGE_H,
        stroke: i === 4 ? 'rgba(56,189,248,0.25)' : 'rgba(255,255,255,0.05)',
        'stroke-dasharray': i === 4 ? '3 4' : '0',
      }),
    );
  }
  for (let j = 1; j < STAGE_DIMENSIONS_M.depth; j++) {
    const y = TOP_PAD_TOP + j * cellH;
    g.append(svgEl('line', { x1: TOP_PAD_X, x2: TOP_PAD_X + TOP_STAGE_W, y1: y, y2: y, stroke: 'rgba(255,255,255,0.05)' }));
  }
  // Radar rings from front-center
  const c = toRadar({ x: 0, y: 0 });
  for (const r of [50, 100, 150]) {
    g.append(
      svgEl('path', {
        d: `M ${c.x - r} ${c.y} A ${r} ${r} 0 0 1 ${c.x + r} ${c.y}`,
        fill: 'none',
        stroke: 'rgba(56,189,248,0.07)',
      }),
    );
  }
  for (let i = 0; i <= STAGE_DIMENSIONS_M.width; i += 2) {
    g.append(
      svgEl(
        'text',
        {
          x: TOP_PAD_X + i * cellW,
          y: TOP_PAD_TOP + TOP_STAGE_H + 11,
          'text-anchor': 'middle',
          fill: STAGE_COLORS.dim,
          'font-size': 7.5,
          'font-family': MONO,
        },
        `${i - 4}m`,
      ),
    );
  }
  g.append(
    svgEl('line', {
      x1: TOP_PAD_X,
      x2: TOP_PAD_X + TOP_STAGE_W,
      y1: TOP_PAD_TOP + TOP_STAGE_H,
      y2: TOP_PAD_TOP + TOP_STAGE_H,
      stroke: 'rgba(204,255,0,0.4)',
    }),
    svgEl(
      'text',
      {
        x: TOP_W / 2,
        y: TOP_H - 4,
        'text-anchor': 'middle',
        fill: STAGE_COLORS.muted,
        'font-size': 8,
        'letter-spacing': 2,
        'font-family': MONO,
      },
      '▼ AUDIENCE · 8m × 4m',
    ),
  );
}

export interface TopDownStageOptions {
  formationObservation?: RoutineFormationObservation;
  focusMember?: number | null;
}

export function renderTopDownStage(
  svg: SVGSVGElement,
  routine: Routine,
  expanded: ExpandedRoutine,
  playheadFloat: number,
  options: TopDownStageOptions = {},
): void {
  svg.setAttribute('viewBox', `0 0 ${TOP_W} ${TOP_H}`);
  const dyn = layers(svg, 'radar-v2', buildRadarBackdrop);
  const t = now();
  const total = expanded.totalCounts;
  const curr = wrapIndex(playheadFloat, total);
  const frac = Math.max(0, playheadFloat - Math.floor(playheadFloat));
  const prev = curr > 0 ? curr - 1 : -1;
  const barIndex = Math.floor(curr / BAR_COUNTS);
  const bar = routine.bars[barIndex];
  const n = routine.members.length;
  const nextPts = formationPositions(bar.formation, n);
  const prevPts = barIndex > 0 ? formationPositions(routine.bars[barIndex - 1].formation, n) : nextPts;
  const transition = expanded.transitions[barIndex];
  const collision = new Set(transition.collisionPairs.flat());

  // Target slots
  nextPts.forEach((p) => {
    const c = toRadar(p);
    dyn.append(svgEl('circle', { cx: c.x, cy: c.y, r: 9, fill: 'none', stroke: 'rgba(56,189,248,0.35)', 'stroke-dasharray': '2 2' }));
  });

  // Animated motion paths into the current formation
  if (barIndex > 0 && bar.transitionCounts > 0) {
    const dashOffset = -((t / 28) % 20);
    nextPts.forEach((p, i) => {
      if (stageDistanceM(prevPts[i], p) < 0.05) return;
      const a = toRadar(prevPts[i]);
      const b = toRadar(p);
      const hot = collision.has(i);
      dyn.append(
        svgEl('circle', { cx: a.x, cy: a.y, r: 2.4, fill: STAGE_COLORS.dim }),
        svgEl('line', {
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          stroke: hot ? STAGE_COLORS.coral : STAGE_COLORS.cyan,
          'stroke-width': hot ? 1.8 : 1.3,
          'stroke-opacity': 0.8,
          'stroke-dasharray': '5 5',
          'stroke-dashoffset': dashOffset,
          'marker-end': hot ? 'url(#td-arrow-coral)' : 'url(#td-arrow-cyan)',
        }),
      );
    });
  }

  // Arrival drift error vectors (observed vs planned) beyond tolerance
  const obs = options.formationObservation;
  if (obs?.observedPositions) {
    nextPts.forEach((planned, i) => {
      const observed = obs.observedPositions?.[i];
      if (!observed) return;
      const err = stageDistanceM(planned, observed);
      if (err <= ARRIVAL_DRIFT_ALERT_M) return;
      const a = toRadar(planned);
      const b = toRadar(observed);
      dyn.append(
        svgEl('circle', { cx: b.x, cy: b.y, r: 11, fill: STAGE_COLORS.coral, 'fill-opacity': 0.12, stroke: STAGE_COLORS.coral, 'stroke-dasharray': '3 2' }),
        svgEl('line', {
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          stroke: STAGE_COLORS.coral,
          'stroke-width': 1.8,
          'marker-end': 'url(#td-arrow-coral)',
        }),
        svgEl(
          'text',
          { x: b.x, y: b.y - 14, 'text-anchor': 'middle', fill: STAGE_COLORS.coral, 'font-size': 8.5, 'font-weight': 700, 'font-family': MONO },
          `${err.toFixed(2)}m`,
        ),
      );
    });
  }

  // Members
  const ringPulse = 15 + Math.sin(t / 140) * 2.5;
  routine.members.forEach((name, i) => {
    const cell = expanded.cells[i][curr];
    const prevCell = prev >= 0 ? expanded.cells[i][prev] : null;
    const target = cell ? cell.position : nextPts[i];
    const start = prevCell ? prevCell.position : target;
    const p = cell?.moving ? { x: start.x + (target.x - start.x) * frac, y: start.y + (target.y - start.y) * frac } : target;
    const c = toRadar(p);

    if (collision.has(i) && bar.transitionCounts > 0) {
      dyn.append(
        svgEl('circle', { cx: c.x, cy: c.y, r: ringPulse, fill: 'none', stroke: STAGE_COLORS.coral, 'stroke-width': 1.6, 'stroke-opacity': 0.9 }),
      );
    }
    const fill = !cell ? STAGE_COLORS.dim : cell.tailCarry ? STAGE_COLORS.amber : STAGE_COLORS.cyan;
    if (cell?.moving) {
      dyn.append(svgEl('circle', { cx: c.x, cy: c.y, r: 13, fill: STAGE_COLORS.volt, opacity: 0.25, filter: 'url(#td-soft)' }));
    }
    dyn.append(
      svgEl('circle', {
        cx: c.x,
        cy: c.y,
        r: 9,
        fill,
        'fill-opacity': cell ? 0.95 : 0.5,
        stroke: cell?.moving ? STAGE_COLORS.volt : options.focusMember === i ? STAGE_COLORS.ink : '#0D1119',
        'stroke-width': cell?.moving || options.focusMember === i ? 2 : 1.5,
      }),
      svgEl(
        'text',
        { x: c.x, y: c.y + 3.2, 'text-anchor': 'middle', fill: '#071018', 'font-size': 8.5, 'font-weight': 800 },
        name.slice(0, 2),
      ),
    );
  });
}
