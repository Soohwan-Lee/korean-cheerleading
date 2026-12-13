import type { MotionFrame, MotionSnippet } from "../../shared-domain/src/index.ts";

/** Linear interpolation inside a snippet; `f` is in steps (0..beats*stepsPerBeat), clamped. */
export function snippetFrameAt(snippet: MotionSnippet, f: number): MotionFrame {
  const last = snippet.kp.length - 1;
  const c = Math.min(last, Math.max(0, f));
  const i = Math.min(last - 1, Math.floor(c));
  const s = c - i;
  const a = snippet.kp[i];
  const b = snippet.kp[Math.min(last, i + 1)];
  return a.map((p, j) => [p[0] + (b[j][0] - p[0]) * s, p[1] + (b[j][1] - p[1]) * s, p[2] + (b[j][2] - p[2]) * s]) as MotionFrame;
}

const CHAINS: readonly [number, number, number][] = [
  [5, 7, 9],
  [6, 8, 10],
  [11, 13, 15],
  [12, 14, 16],
];

function lerpAngle(a: number, b: number, s: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * s;
}

/** Cross-fade two frames keeping every limb segment rigid (angles and lengths are blended, not positions). */
export function blendFrames(a: MotionFrame, b: MotionFrame, s: number): MotionFrame {
  if (s <= 0) return a;
  if (s >= 1) return b;
  const out = a.map((p, j) => [p[0] + (b[j][0] - p[0]) * s, p[1] + (b[j][1] - p[1]) * s, p[2] + (b[j][2] - p[2]) * s]) as MotionFrame;
  for (const [r, m, e] of CHAINS) {
    for (const [from, to] of [
      [r, m],
      [m, e],
    ] as const) {
      const ax = a[to][0] - a[from][0];
      const ay = a[to][1] - a[from][1];
      const bx = b[to][0] - b[from][0];
      const by = b[to][1] - b[from][1];
      const ang = lerpAngle(Math.atan2(ay, ax), Math.atan2(by, bx), s);
      const l = Math.hypot(ax, ay) + (Math.hypot(bx, by) - Math.hypot(ax, ay)) * s;
      out[to] = [out[from][0] + Math.cos(ang) * l, out[from][1] + Math.sin(ang) * l, out[to][2]];
    }
  }
  return out;
}
