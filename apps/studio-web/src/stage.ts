import {
  BAR_COUNTS,
  POSE_ARM_ANGLES,
  POSE_KINEMATICS,
  formationPositions,
  interpolateArmAngles,
  type ArmPoseAngles,
  type ExpandedRoutine,
  type ExpandedRoutineCell,
  type Routine,
  type RoutineStep,
  type StagePoint,
} from '../../../packages/shared-domain/src/index.ts';
import { figureJoints, figureMarkup } from './figure.ts';

/** Pure SVG markup builders for the two stage views (front audience view and top formation view). */

export const MEMBER_COLORS = ['#2563EB', '#F43F5E', '#10B981', '#F59E0B', '#0D9488', '#8B5CF6', '#EC4899', '#0EA5E9'];

export const FRONT_VIEWBOX = '0 0 1000 520';
export const TOP_VIEWBOX = '0 0 1000 520';

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export interface DancerState {
  cell: ExpandedRoutineCell | null;
  arms: ArmPoseAngles;
  step: RoutineStep;
  phase: number;
  countIndex: number;
  position: StagePoint;
}

function clampCount(expanded: ExpandedRoutine, playhead: number): number {
  return Math.max(0, Math.min(expanded.totalCounts - 1, Math.floor(playhead)));
}

/**
 * Dancer state at a fractional playhead. Each count's pose lands on its beat; during the last
 * `snapWindowFraction` of the previous beat the arms snap toward it (ease-out), like a real cheer hit.
 */
export function dancerStateAt(expanded: ExpandedRoutine, memberIndex: number, playhead: number, fallback: StagePoint): DancerState {
  const k = clampCount(expanded, playhead);
  const phase = Math.max(0, Math.min(1, playhead - k));
  const row = expanded.cells[memberIndex];
  const cell = row[k] ?? null;
  const next = k + 1 < expanded.totalCounts ? row[k + 1] ?? null : null;
  const fromPose = cell?.pose ?? 'neutral';
  const toPose = next?.pose ?? fromPose;
  const snap = POSE_KINEMATICS[toPose].snapWindowFraction;
  const t = phase <= 1 - snap ? 0 : (phase - (1 - snap)) / snap;
  const arms = fromPose === toPose ? POSE_ARM_ANGLES[fromPose] : interpolateArmAngles(fromPose, toPose, t);
  const a = cell?.position ?? fallback;
  const b = next?.position ?? a;
  return {
    cell,
    arms,
    step: cell?.step ?? 'hold',
    phase,
    countIndex: k,
    position: { x: a.x + (b.x - a.x) * phase, y: a.y + (b.y - a.y) * phase },
  };
}

function fallbackPositions(routine: Routine, expanded: ExpandedRoutine, playhead: number): StagePoint[] {
  const barIndex = Math.min(routine.bars.length - 1, Math.floor(clampCount(expanded, playhead) / BAR_COUNTS));
  return formationPositions(routine.bars[barIndex].formation, routine.members.length);
}

const FRONT_BACKDROP = (() => {
  let pennants = '';
  const colors = ['#2563EB', '#F43F5E', '#F59E0B', '#10B981'];
  for (let i = 0; i < 18; i++) {
    const x = 40 + i * 53;
    const sag = 18 * Math.sin((i / 17) * Math.PI);
    pennants += `<path d="M${x} ${28 + sag}l40 ${i < 17 ? 18 * (Math.sin(((i + 1) / 17) * Math.PI) - Math.sin((i / 17) * Math.PI)) : 0}l-20 34z" fill="${colors[i % 4]}" opacity=".85"/>`;
  }
  let planks = '';
  for (let i = 1; i < 9; i++) {
    const t = i / 9;
    planks += `<line x1="${60 - 60 * t}" y1="${250 + 270 * t}" x2="${940 + 60 * t}" y2="${250 + 270 * t}" stroke="#D9C2A5" stroke-width="1" opacity=".55"/>`;
  }
  return (
    `<defs><linearGradient id="fsWall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF7ED"/><stop offset="1" stop-color="#FDECEF"/></linearGradient>` +
    `<linearGradient id="fsFloor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F3E5D3"/><stop offset="1" stop-color="#EAD6BE"/></linearGradient>` +
    `<radialGradient id="fsSpot" cx=".5" cy=".55" r=".55"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="1000" height="252" fill="url(#fsWall)"/>` +
    `<path d="M20 28Q500 64 980 28" stroke="#CBD5E1" stroke-width="2" fill="none"/>${pennants}` +
    `<path d="M60 250H940L1000 520H0Z" fill="url(#fsFloor)"/>${planks}` +
    `<ellipse cx="500" cy="390" rx="430" ry="120" fill="url(#fsSpot)"/>` +
    `<path d="M60 250H940" stroke="#E2CDB2" stroke-width="3"/>`
  );
})();

function frontPlacement(p: StagePoint): { x: number; y: number; scale: number } {
  const depth = Math.max(0, Math.min(1, p.y));
  return {
    x: 500 + p.x * (410 - depth * 110),
    y: 486 - depth * 190,
    scale: 1.32 - depth * 0.42,
  };
}

export interface FrontStageOptions {
  /** Member whose figure gets a soft highlight ring. */
  focusMember?: number | null;
}

export function frontStageMarkup(routine: Routine, expanded: ExpandedRoutine, playhead: number, options: FrontStageOptions = {}): string {
  const fallback = fallbackPositions(routine, expanded, playhead);
  const dancers = routine.members.map((name, m) => ({ name, m, s: dancerStateAt(expanded, m, playhead, fallback[m]) }));
  dancers.sort((a, b) => b.s.position.y - a.s.position.y);

  let body = '';
  for (const { name, m, s } of dancers) {
    const place = frontPlacement(s.position);
    const waiting = s.cell === null;
    const j = figureJoints(s.arms, s.step, s.phase, s.countIndex);
    const focus = options.focusMember === m;
    const role = waiting ? '대기' : s.cell!.roleLabel;
    const tag = `${name}${role && role !== '유니슨' ? ` · ${role}` : ''}`;
    const tagW = Math.max(54, tag.length * 13 + 18);
    body +=
      `<g transform="translate(${place.x.toFixed(1)} ${place.y.toFixed(1)}) scale(${place.scale.toFixed(3)})">` +
      (focus ? `<ellipse cx="0" cy="2" rx="34" ry="8" fill="none" stroke="#2563EB" stroke-width="2.5"/>` : '') +
      figureMarkup(j, { uniform: '#2563EB', pom: '#F43F5E', opacity: waiting ? 0.42 : 1 }) +
      `<g transform="translate(0 22) scale(${(1 / place.scale).toFixed(3)})"><rect x="${-tagW / 2}" y="-11" width="${tagW}" height="22" rx="11" fill="#fff" stroke="${MEMBER_COLORS[m % MEMBER_COLORS.length]}" stroke-width="1.5"/>` +
      `<text y="5" text-anchor="middle" class="stage-tag">${esc(tag)}</text></g>` +
      `</g>`;
  }
  return FRONT_BACKDROP + body;
}

/* ───────────── Top (formation) view ───────────── */

const TOP_X0 = 100;
const TOP_X1 = 900;
const TOP_Y0 = 48;
const TOP_Y1 = 440;

function topPoint(p: StagePoint): { x: number; y: number } {
  return {
    x: TOP_X0 + ((p.x + 1) / 2) * (TOP_X1 - TOP_X0),
    y: TOP_Y1 - Math.max(0, Math.min(1, p.y)) * (TOP_Y1 - TOP_Y0),
  };
}

const TOP_BACKDROP = (() => {
  let grid = '';
  for (let i = 1; i < 8; i++) {
    const x = TOP_X0 + (i / 8) * (TOP_X1 - TOP_X0);
    grid += `<line x1="${x}" y1="${TOP_Y0}" x2="${x}" y2="${TOP_Y1}" stroke="#E2E8F0" stroke-width="${i === 4 ? 2 : 1}"${i === 4 ? ' stroke-dasharray="6 6"' : ''}/>`;
  }
  for (let i = 1; i < 4; i++) {
    const y = TOP_Y0 + (i / 4) * (TOP_Y1 - TOP_Y0);
    grid += `<line x1="${TOP_X0}" y1="${y}" x2="${TOP_X1}" y2="${y}" stroke="#E2E8F0"/>`;
  }
  return (
    `<defs><marker id="tsArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#94A3B8"/></marker></defs>` +
    `<rect x="${TOP_X0}" y="${TOP_Y0}" width="${TOP_X1 - TOP_X0}" height="${TOP_Y1 - TOP_Y0}" rx="18" fill="#FFFBF5" stroke="#E2E8F0" stroke-width="2"/>${grid}` +
    `<text x="${TOP_X0 + 14}" y="${TOP_Y0 + 26}" class="top-note">무대 뒤</text>` +
    `<rect x="380" y="466" width="240" height="38" rx="19" fill="#EEF2FF"/><text x="500" y="491" text-anchor="middle" class="top-audience">관객석 · 이쪽이 앞이에요</text>`
  );
})();

export function topStageMarkup(routine: Routine, expanded: ExpandedRoutine, playhead: number): string {
  const k = clampCount(expanded, playhead);
  const barIndex = Math.min(routine.bars.length - 1, Math.floor(k / BAR_COUNTS));
  const n = routine.members.length;
  const target = formationPositions(routine.bars[barIndex].formation, n);
  const prev = barIndex > 0 ? formationPositions(routine.bars[barIndex - 1].formation, n) : target;
  const transition = expanded.transitions[barIndex];
  const fallback = fallbackPositions(routine, expanded, playhead);

  let paths = '';
  let ghosts = '';
  if (barIndex > 0 && routine.bars[barIndex].transitionCounts > 0) {
    prev.forEach((from, m) => {
      const a = topPoint(from);
      const b = topPoint(target[m]);
      if (Math.hypot(a.x - b.x, a.y - b.y) < 6) return;
      paths += `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="#94A3B8" stroke-width="2.5" stroke-dasharray="7 7" marker-end="url(#tsArrow)"/>`;
      ghosts += `<circle cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="14" fill="none" stroke="#CBD5E1" stroke-width="2" stroke-dasharray="3 4"/>`;
    });
  }
  target.forEach((pt) => {
    const t = topPoint(pt);
    ghosts += `<circle cx="${t.x.toFixed(1)}" cy="${t.y.toFixed(1)}" r="27" fill="#EFF6FF" stroke="#BFDBFE" stroke-width="1.5"/>`;
  });

  let warn = '';
  const risky = new Set<number>();
  if (transition?.hasCollisionRisk) transition.collisionPairs.forEach(([a, b]) => (risky.add(a), risky.add(b)));

  let dots = '';
  routine.members.forEach((name, m) => {
    const s = dancerStateAt(expanded, m, playhead, fallback[m]);
    const p = topPoint(s.position);
    const color = MEMBER_COLORS[m % MEMBER_COLORS.length];
    if (risky.has(m)) {
      warn += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="34" fill="none" stroke="#F43F5E" stroke-width="2.5" stroke-dasharray="5 5"/>`;
    }
    dots +=
      `<g transform="translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})">` +
      `<circle r="21" fill="${color}" stroke="#fff" stroke-width="3"${s.cell ? '' : ' opacity=".45"'}/>` +
      `<text y="6" text-anchor="middle" class="top-initial">${esc(Array.from(name)[0] ?? '?')}</text>` +
      `<text y="40" text-anchor="middle" class="top-name">${esc(name)}</text></g>`;
  });

  return TOP_BACKDROP + ghosts + paths + warn + dots;
}
