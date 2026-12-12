/**
 * Camera of the 2D stage view: a gentle perspective on the 8 x 4 m floor seen from the audience seats.
 * Pure functions (no canvas) so the layout is testable.
 */

export const STAGE_W_M = 8;
export const STAGE_D_M = 4;
/** how much smaller a dancer gets per metre of depth (0.045 -> the back row is ~18 % smaller) */
const DEPTH_SHRINK = 0.045;

export interface StageView {
  width: number;
  height: number;
  /** px per metre at the front edge of the stage */
  ppm: number;
  /** screen y of the front edge of the floor */
  baseY: number;
  /** screen px the floor rises per metre of depth (front-row scale) */
  rise: number;
  cx: number;
}

export function stageView(width: number, height: number): StageView {
  const ppm = Math.min((width * 0.9) / STAGE_W_M, (height * 0.7) / 2.9);
  const rise = Math.min(height * 0.072, ppm * 0.4);
  const baseY = height - Math.max(40, height * 0.085);
  return { width, height, ppm, baseY, rise, cx: width / 2 };
}

export const depthScale = (depth: number) => 1 - DEPTH_SHRINK * depth;

/** Screen position of the floor point (x metres right of centre, depth metres from the front edge) and px per metre there. */
export function projectFloor(view: StageView, x: number, depth: number): { sx: number; sy: number; k: number } {
  const s = depthScale(depth);
  const k = view.ppm * s;
  return { sx: view.cx + x * k, sy: view.baseY - depth * view.rise * (0.5 + 0.5 * s), k };
}

/** Stage position -> inset top-view position (front edge at the bottom). */
export function topViewPoint(box: { x: number; y: number; w: number; h: number }, x: number, depth: number): { px: number; py: number } {
  return { px: box.x + (0.5 + x / STAGE_W_M) * box.w, py: box.y + (1 - depth / STAGE_D_M) * box.h };
}

/** Members back to front so nearer dancers cover farther ones. */
export function drawOrder(depths: readonly number[]): number[] {
  return depths.map((_, i) => i).sort((a, b) => depths[b] - depths[a] || a - b);
}
