import {
  POSE_ARM_ANGLES,
  type ArmPoseAngles,
  type RoutinePose,
  type RoutineStep,
} from '../../../packages/shared-domain/src/index.ts';

/**
 * Articulated cheerleader figure geometry (audience-front view) and SVG markup.
 * Unit space: feet rest on y = 0, up is negative y, ~140 units tall. Pure functions only (no DOM),
 * so the same joints drive the stage, the picture cards, and the synthetic practice skeletons.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface FigureJoints {
  head: Pt;
  neck: Pt;
  /** Viewer-left / viewer-right joints. */
  shoulderL: Pt;
  shoulderR: Pt;
  elbowL: Pt;
  elbowR: Pt;
  wristL: Pt;
  wristR: Pt;
  hipL: Pt;
  hipR: Pt;
  kneeL: Pt;
  kneeR: Pt;
  footL: Pt;
  footR: Pt;
  /** Height of the feet above the floor (jump), used to shrink the shadow. */
  lift: number;
}

const UPPER_ARM = 26;
const FOREARM = 24;
const LEG = 31;
const SHOULDER_HALF = 15;
const HIP_HALF = 9;
const TORSO = 46;
export const HEAD_R = 11;

function polar(origin: Pt, deg: number, len: number): Pt {
  const r = (deg * Math.PI) / 180;
  return { x: origin.x + Math.cos(r) * len, y: origin.y - Math.sin(r) * len };
}

/** Two-segment leg: knee bends outward (front view “bouncy” knees). */
function knee(hip: Pt, foot: Pt, outward: number): Pt {
  const dx = foot.x - hip.x;
  const dy = foot.y - hip.y;
  const d = Math.hypot(dx, dy) || 1;
  const half = Math.min(d / 2, LEG);
  const h = Math.sqrt(Math.max(0, LEG * LEG - half * half));
  const mx = hip.x + dx / 2;
  const my = hip.y + dy / 2;
  // Perpendicular, pointing outward (sign) and slightly forward/up
  const px = (-dy / d) * outward;
  const py = (dx / d) * outward;
  return { x: mx + px * h, y: my + py * h };
}

export function figureJoints(arms: ArmPoseAngles, step: RoutineStep, beatPhase = 0, countIndex = 0): FigureJoints {
  const p = Math.max(0, Math.min(1, beatPhase));
  const bounceWave = Math.sin(p * Math.PI);
  let lift = 0;
  let drop = 0;
  let shift = 0;
  let spreadL = 6;
  let spreadR = 6;
  let footLy = 0;
  let footRy = 0;

  switch (step) {
    case 'bounce':
      drop = 7 * bounceWave;
      spreadL = spreadR = 8;
      break;
    case 'march': {
      const leftUp = countIndex % 2 === 0;
      const raise = 20 * bounceWave + 6;
      if (leftUp) footLy = -raise;
      else footRy = -raise;
      drop = 2;
      break;
    }
    case 'jump':
      lift = 20 * bounceWave;
      footLy = footRy = -10 * bounceWave;
      spreadL = spreadR = 10;
      drop = 5 * (1 - bounceWave);
      break;
    case 'step-left':
      // Performer's left = viewer right
      shift = 9;
      spreadR = 22;
      spreadL = 4;
      drop = 4;
      break;
    case 'step-right':
      shift = -9;
      spreadL = 22;
      spreadR = 4;
      drop = 4;
      break;
    case 'v-step':
      spreadL = spreadR = 18 + 4 * bounceWave;
      drop = 6;
      break;
    default:
      spreadL = spreadR = 6;
  }

  const hipY = -2 * LEG + 2 + drop - lift;
  const hipC = { x: shift * 0.6, y: hipY };
  const hipL = { x: hipC.x - HIP_HALF, y: hipY };
  const hipR = { x: hipC.x + HIP_HALF, y: hipY };
  const footL = { x: -spreadL + shift * 0.2, y: footLy - lift };
  const footR = { x: spreadR + shift * 0.2, y: footRy - lift };
  const shoulderY = hipY - TORSO;
  const shoulderL = { x: hipC.x - SHOULDER_HALF, y: shoulderY };
  const shoulderR = { x: hipC.x + SHOULDER_HALF, y: shoulderY };
  const neck = { x: hipC.x, y: shoulderY - 4 };
  const head = { x: hipC.x, y: shoulderY - 6 - HEAD_R };
  const elbowL = polar(shoulderL, arms.leftUpper, UPPER_ARM);
  const elbowR = polar(shoulderR, arms.rightUpper, UPPER_ARM);
  const wristL = polar(elbowL, arms.leftForearm, FOREARM);
  const wristR = polar(elbowR, arms.rightForearm, FOREARM);

  return {
    head,
    neck,
    shoulderL,
    shoulderR,
    elbowL,
    elbowR,
    wristL,
    wristR,
    hipL,
    hipR,
    kneeL: knee(hipL, footL, -1),
    kneeR: knee(hipR, footR, 1),
    footL,
    footR,
    lift,
  };
}

export interface FigureStyle {
  uniform: string;
  pom: string;
  skin?: string;
  hair?: string;
  opacity?: number;
  /** Draw only a dashed outline (for target/ghost guides). */
  ghost?: boolean;
}

const f = (n: number) => n.toFixed(1);

function line(a: Pt, b: Pt, stroke: string, width: number, extra = ''): string {
  return `<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"${extra}/>`;
}

function pomPom(c: Pt, color: string): string {
  let rays = '';
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    rays += `M${f(c.x + Math.cos(a) * 4)} ${f(c.y + Math.sin(a) * 4)}L${f(c.x + Math.cos(a) * 11)} ${f(c.y + Math.sin(a) * 11)}`;
  }
  return `<g class="pom"><circle cx="${f(c.x)}" cy="${f(c.y)}" r="8.5" fill="${color}"/><path d="${rays}" stroke="${color}" stroke-width="3" stroke-linecap="round"/><circle cx="${f(c.x - 2)}" cy="${f(c.y - 2.5)}" r="3" fill="#fff" opacity=".45"/></g>`;
}

/** SVG markup for one figure in unit space; wrap with a transform to place it. */
export function figureMarkup(j: FigureJoints, style: FigureStyle): string {
  const skin = style.skin ?? '#F5CFB3';
  const hair = style.hair ?? '#3F2E2A';
  const op = style.opacity ?? 1;
  if (style.ghost) {
    const g = style.uniform;
    const dash = ' stroke-dasharray="3 4"';
    return `<g opacity="${op}" fill="none">${line(j.shoulderL, j.elbowL, g, 3, dash)}${line(j.elbowL, j.wristL, g, 3, dash)}${line(j.shoulderR, j.elbowR, g, 3, dash)}${line(j.elbowR, j.wristR, g, 3, dash)}<circle cx="${f(j.wristL.x)}" cy="${f(j.wristL.y)}" r="6" stroke="${g}" stroke-width="2"${dash}/><circle cx="${f(j.wristR.x)}" cy="${f(j.wristR.y)}" r="6" stroke="${g}" stroke-width="2"${dash}/></g>`;
  }

  const shadowRx = Math.max(10, 22 - j.lift * 0.4);
  const waistY = j.shoulderL.y + 30;
  const torso = `M${f(j.shoulderL.x - 1)} ${f(j.shoulderL.y)}Q${f(j.neck.x)} ${f(j.neck.y - 2)} ${f(j.shoulderR.x + 1)} ${f(j.shoulderR.y)}L${f(j.shoulderR.x - 3)} ${f(waistY)}L${f(j.shoulderL.x + 3)} ${f(waistY)}Z`;
  const skirt = `M${f(j.shoulderL.x + 3)} ${f(waistY - 1)}L${f(j.shoulderR.x - 3)} ${f(waistY - 1)}L${f(j.hipR.x + 9)} ${f(j.hipR.y + 6)}L${f(j.hipL.x - 9)} ${f(j.hipL.y + 6)}Z`;
  const legs =
    line(j.hipL, j.kneeL, skin, 7) +
    line(j.kneeL, j.footL, skin, 6.5) +
    line(j.hipR, j.kneeR, skin, 7) +
    line(j.kneeR, j.footR, skin, 6.5) +
    `<ellipse cx="${f(j.footL.x - 1)}" cy="${f(j.footL.y)}" rx="6" ry="3.4" fill="#fff" stroke="#CBD5E1"/>` +
    `<ellipse cx="${f(j.footR.x + 1)}" cy="${f(j.footR.y)}" rx="6" ry="3.4" fill="#fff" stroke="#CBD5E1"/>`;
  const arm = (s: Pt, e: Pt, w: Pt) => line(s, e, style.uniform, 7.5) + line(e, w, skin, 6.5);
  // Ponytail swings a little with the head
  const tail = `<path d="M${f(j.head.x + 6)} ${f(j.head.y - 7)}q12 2 9 18" stroke="${hair}" stroke-width="5" fill="none" stroke-linecap="round"/>`;
  const head =
    `<circle cx="${f(j.head.x)}" cy="${f(j.head.y)}" r="${HEAD_R}" fill="${skin}"/>` +
    `<path d="M${f(j.head.x - HEAD_R)} ${f(j.head.y)}a${HEAD_R} ${HEAD_R} 0 0 1 ${2 * HEAD_R} 0q-6 -5 -${HEAD_R} -3q-5 -2 -${HEAD_R} 3z" fill="${hair}"/>` +
    `<circle cx="${f(j.head.x + 8)}" cy="${f(j.head.y - 9)}" r="3.4" fill="${style.pom}"/>`;

  return (
    `<g opacity="${op}">` +
    `<ellipse cx="0" cy="2" rx="${f(shadowRx)}" ry="4.5" fill="#0F172A" opacity="0.14"/>` +
    legs +
    `<path d="${skirt}" fill="#fff" stroke="${style.uniform}" stroke-width="2"/>` +
    `<path d="${torso}" fill="${style.uniform}"/>` +
    `<path d="M${f(j.neck.x - 5)} ${f(j.neck.y + 4)}l5 7l5 -7" stroke="#fff" stroke-width="2" fill="none"/>` +
    tail +
    head +
    arm(j.shoulderL, j.elbowL, j.wristL) +
    arm(j.shoulderR, j.elbowR, j.wristR) +
    pomPom(j.wristL, style.pom) +
    pomPom(j.wristR, style.pom) +
    `</g>`
  );
}

/** Self-contained `<svg>` thumbnail of a pose (used by count cards and the picture picker). */
export function poseThumbnail(pose: RoutinePose, step: RoutineStep = 'hold', uniform = '#2563EB', pom = '#F43F5E'): string {
  const j = figureJoints(POSE_ARM_ANGLES[pose], step, step === 'hold' ? 0 : 0.5, 0);
  return `<svg viewBox="-80 -172 160 182" aria-hidden="true" class="pose-thumb">${figureMarkup(j, { uniform, pom })}</svg>`;
}
