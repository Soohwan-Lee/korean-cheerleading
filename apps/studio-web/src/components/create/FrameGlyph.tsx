'use client';

import { memo } from 'react';
import type { MotionFrame } from '@kc/shared-domain';

/**
 * Front-view stick thumbnail of one real COCO-17 frame (torso units, hip-mid at the origin, y up), drawn in the same
 * language as `PoseGlyph` but from the recorded person's keypoints instead of an angle table.
 */
export const FrameGlyph = memo(function FrameGlyph({ frame: f, size = 36, color = '#9aa1b2', pomColor = '#e8e9f2' }: { frame: MotionFrame; size?: number; color?: string; pomColor?: string }) {
  const P = (i: number): [number, number] => [f[i][0], -f[i][1]];
  const line = (a: number, b: number, w: number) => {
    const [x1, y1] = P(a);
    const [x2, y2] = P(b);
    return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={w} strokeLinecap="round" />;
  };
  const [nx, ny] = P(0);
  const sh = [P(5), P(6)];
  const hp = [P(11), P(12)];
  const torso = `M ${sh[0][0]} ${sh[0][1]} L ${sh[1][0]} ${sh[1][1]} L ${hp[1][0]} ${hp[1][1]} L ${hp[0][0]} ${hp[0][1]} Z`;
  return (
    <svg viewBox="-1.95 -2.15 3.9 4.2" width={size * (3.9 / 4.2)} height={size} aria-hidden style={{ overflow: 'visible' }}>
      {line(11, 13, 0.2)}
      {line(13, 15, 0.16)}
      {line(12, 14, 0.2)}
      {line(14, 16, 0.16)}
      <path d={torso} fill={color} stroke={color} strokeWidth={0.16} strokeLinejoin="round" opacity={0.92} />
      <ellipse cx={nx} cy={ny - 0.06} rx={0.27} ry={0.31} fill={color} />
      {line(5, 7, 0.17)}
      {line(7, 9, 0.14)}
      {line(6, 8, 0.17)}
      {line(8, 10, 0.14)}
      {[9, 10].map((i) => {
        const [x, y] = P(i);
        return (
          <g key={i}>
            <circle cx={x} cy={y} r={0.2} fill={pomColor} opacity={0.95} />
            <circle cx={x} cy={y} r={0.1} fill="#ffffff" opacity={0.7} />
          </g>
        );
      })}
    </svg>
  );
});
