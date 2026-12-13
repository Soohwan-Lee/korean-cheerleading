import { applyHomography, homographyFromPoints, type FloorCalibration } from '@kc/shared-domain';

/** A normalised (0..1, x right, y down) point of the full video frame. */
export type Pt = [number, number];

/** What the user decides: four floor points on one frame and the real size of the rectangle they span. */
export interface FloorInput {
  /** near-left, near-right, far-right, far-left as seen by the camera (see `orderCorners`) */
  points: [Pt, Pt, Pt, Pt];
  /** metres between near-left and near-right (the side towards the camera / audience) */
  stageW: number;
  /** metres between the near and the far side */
  stageD: number;
}

/** Same default as `kc-analyze video --stage-w/--stage-d`. */
export const DEFAULT_STAGE_W = 10;
export const DEFAULT_STAGE_D = 6;
export const STAGE_MIN = 1;
export const STAGE_MAX = 60;
/** The quadrilateral must cover at least this share of the frame, else the homography is numerically useless. */
const MIN_AREA = 0.01;

/**
 * Puts four clicked points in the analyzer's order whatever order they were clicked in: the two lowest on screen are the
 * near side (left, right), the other two the far side (right, left). Assumes the camera looks at the stage from the audience
 * side, which is how all club videos are shot.
 */
export function orderCorners(points: readonly Pt[]): [Pt, Pt, Pt, Pt] | null {
  if (points.length !== 4) return null;
  const byY = [...points].sort((a, b) => b[1] - a[1]);
  const near = byY.slice(0, 2).sort((a, b) => a[0] - b[0]);
  const far = byY.slice(2).sort((a, b) => b[0] - a[0]);
  return [near[0], near[1], far[0], far[1]];
}

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

export function quadArea(p: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    s += x0 * y1 - x1 * y0;
  }
  return Math.abs(s) / 2;
}

/** `null` when fine, else a Korean sentence saying what to change. */
export function floorProblem(input: { points: readonly Pt[]; stageW: number; stageD: number }): string | null {
  const { points, stageW, stageD } = input;
  if (points.length !== 4) return '바닥 모서리 4점을 모두 찍어 주세요.';
  if (!points.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] >= -0.05 && p[0] <= 1.05 && p[1] >= -0.05 && p[1] <= 1.05)) {
    return '점이 영상 밖에 있어요. 영상 안쪽에 찍어 주세요.';
  }
  if (!(stageW >= STAGE_MIN && stageW <= STAGE_MAX && stageD >= STAGE_MIN && stageD <= STAGE_MAX)) {
    return `가로·세로는 ${STAGE_MIN}~${STAGE_MAX}m 사이로 적어 주세요.`;
  }
  const ordered = orderCorners(points);
  if (!ordered) return '바닥 모서리 4점을 모두 찍어 주세요.';
  if (quadArea(ordered) < MIN_AREA) return '네 점이 너무 가깝거나 한 줄에 놓여 있어요. 무대 바닥의 네 모서리를 넓게 찍어 주세요.';
  // convex and not twisted: all turns the same way
  const turns = ordered.map((p, i) => cross(p, ordered[(i + 1) % 4], ordered[(i + 2) % 4]));
  if (!(turns.every((t) => t > 0) || turns.every((t) => t < 0))) return '네 점이 꼬여 있어요. 한 점을 끌어서 사각형이 되게 해 주세요.';
  if (homographyFromPoints(stagePoints(stageW, stageD), ordered) === null) return '이 네 점으로는 바닥 좌표를 만들 수 없어요. 다른 점을 찍어 주세요.';
  return null;
}

/** The stage rectangle in metres in the analyzer's convention: origin at the centre of the near edge, y away from the audience. */
export function stagePoints(w: number, d: number): [Pt, Pt, Pt, Pt] {
  return [[-w / 2, 0], [w / 2, 0], [w / 2, d], [-w / 2, d]];
}

const num = (v: number) => String(Math.round(v * 10000) / 10000);

/** CLI flags for `kc-analyze reapply` (flags as `--k=v`). Throws on an invalid input, the same check as the UI. */
export function floorCliArgs(input: FloorInput | 'auto'): string[] {
  if (input === 'auto') return ['--floor='];
  const problem = floorProblem(input);
  if (problem) throw new Error(problem);
  const ordered = orderCorners(input.points) as [Pt, Pt, Pt, Pt];
  return [`--floor=${ordered.flat().map(num).join(',')}`, `--stage-w=${num(input.stageW)}`, `--stage-d=${num(input.stageD)}`];
}

/** Parses the JSON body of the reapply route. Returns `undefined` for "no floor change". */
export function parseFloorRequest(body: unknown): FloorInput | 'auto' | undefined {
  if (body === null || typeof body !== 'object' || !('floor' in body)) return undefined;
  const f = (body as { floor: unknown }).floor;
  if (f === undefined || f === null) return undefined;
  if (f === 'auto') return 'auto';
  if (typeof f !== 'object') throw new Error('floor 값이 올바르지 않아요.');
  const o = f as { points?: unknown; stageW?: unknown; stageD?: unknown };
  const pts = o.points;
  if (!Array.isArray(pts) || pts.length !== 4 || !pts.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number'))) throw new Error('바닥 모서리 4점이 필요해요.');
  if (typeof o.stageW !== 'number' || typeof o.stageD !== 'number') throw new Error('가로·세로(m)가 필요해요.');
  const input: FloorInput = { points: pts.map((p) => [p[0], p[1]] as Pt) as [Pt, Pt, Pt, Pt], stageW: o.stageW, stageD: o.stageD };
  const problem = floorProblem(input);
  if (problem) throw new Error(problem);
  return input;
}

/** Whether the analysis' floor is a real, user-calibrated metric one. Everything else is the rough `auto-feet` guess or none. */
export function floorState(floor: FloorCalibration | null): 'calibrated' | 'approximate' | 'none' {
  if (!floor) return 'none';
  return floor.method === 'manual-4pt' ? 'calibrated' : 'approximate';
}

/** Width and depth in metres of a stored floor (its stage rectangle). */
export function floorSize(floor: FloorCalibration): { w: number; d: number } {
  const xs = floor.stagePoints.map((p) => p[0]);
  const ys = floor.stagePoints.map((p) => p[1]);
  return { w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys) };
}

/** Starting values of the calibration form: the clip's current manual calibration, else nothing clicked and the default size. */
export function initialDraft(floor: FloorCalibration | null): { points: Pt[]; stageW: number; stageD: number } {
  if (floor && floor.method === 'manual-4pt' && floor.imagePoints.length === 4) {
    const s = floorSize(floor);
    return { points: floor.imagePoints.map((p) => [p[0], p[1]] as Pt), stageW: Math.round(s.w * 100) / 100, stageD: Math.round(s.d * 100) / 100 };
  }
  return { points: [], stageW: DEFAULT_STAGE_W, stageD: DEFAULT_STAGE_D };
}

export interface GridLine {
  kind: 'edge' | 'metre' | 'centre';
  a: Pt;
  b: Pt;
}

/**
 * The floor grid projected into the image (one line per metre, the centre line and the border) so the user can check that
 * it lies flat on the stage: lines that should be parallel on the floor must look parallel to the floor boards / tape.
 */
export function gridLines(input: { points: readonly Pt[]; stageW: number; stageD: number }): GridLine[] {
  const ordered = orderCorners(input.points);
  if (!ordered || floorProblem(input)) return [];
  const h = homographyFromPoints(stagePoints(input.stageW, input.stageD), ordered);
  if (!h) return [];
  const { stageW: w, stageD: d } = input;
  const proj = (x: number, y: number): Pt | null => {
    const r = applyHomography(h, x, y);
    return r ? [r[0], r[1]] : null;
  };
  const out: GridLine[] = [];
  const push = (kind: GridLine['kind'], x0: number, y0: number, x1: number, y1: number) => {
    const a = proj(x0, y0);
    const b = proj(x1, y1);
    if (a && b) out.push({ kind, a, b });
  };
  for (let x = Math.ceil(-w / 2); x <= w / 2; x++) {
    if (x === 0) push('centre', 0, 0, 0, d);
    else if (Math.abs(x) < w / 2 - 1e-6) push('metre', x, 0, x, d);
  }
  for (let y = 1; y < d - 1e-6; y++) push('metre', -w / 2, y, w / 2, y);
  push('edge', -w / 2, 0, w / 2, 0);
  push('edge', w / 2, 0, w / 2, d);
  push('edge', w / 2, d, -w / 2, d);
  push('edge', -w / 2, d, -w / 2, 0);
  return out;
}
