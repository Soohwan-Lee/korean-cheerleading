'use client';

import { memo, useMemo } from 'react';
import { POSE_ARM_ANGLES, type RoutinePose } from '@kc/shared-domain';
import { BODY, solveSkeleton, type Vec3 } from '@kc/gen';

const NEUTRAL_FEET = { x: BODY.hipHalf + 0.05, z: 0, lift: 0 };

/** Front-view pose thumbnail built from the same skeleton solver as the 3D preview. */
export const PoseGlyph = memo(function PoseGlyph({
  pose,
  color = '#8b8b96',
  size = 36,
  strong = false,
}: {
  pose: RoutinePose;
  color?: string;
  size?: number;
  strong?: boolean;
}) {
  const geo = useMemo(() => {
    const a = POSE_ARM_ANGLES[pose];
    const sk = solveSkeleton({
      arms: a,
      hipDrop: 0,
      shift: 0,
      nod: 0,
      lFoot: { ...NEUTRAL_FEET, x: -NEUTRAL_FEET.x },
      rFoot: NEUTRAL_FEET,
    });
    // viewBox 0..100 x 0..120; 1 m = 58 px, feet at y = 112
    const p = (v: Vec3): [number, number] => [50 + v[0] * 58, 112 - v[1] * 58];
    const j = Object.fromEntries(Object.entries(sk).map(([k, v]) => [k, p(v)])) as Record<keyof typeof sk, [number, number]>;
    return j;
  }, [pose]);
  const line = (a: [number, number], b: [number, number], w: number) => (
    <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="currentColor" strokeWidth={w} strokeLinecap="round" />
  );
  const arm = (side: 'l' | 'r') => {
    const s = geo[`${side}Shoulder` as 'lShoulder'];
    const e = geo[`${side}Elbow` as 'lElbow'];
    const w = geo[`${side}Wrist` as 'lWrist'];
    const h = geo[`${side}Hand` as 'lHand'];
    return (
      <g key={side}>
        {line(s, e, 5.2)}
        {line(e, w, 4.4)}
        <circle cx={w[0] + (h[0] - w[0]) * 0.5} cy={w[1] + (h[1] - w[1]) * 0.5} r={3} fill="currentColor" />
      </g>
    );
  };
  const hipY = geo.lHip[1];
  const shY = geo.lShoulder[1];
  return (
    <svg viewBox="0 0 100 120" width={size * (100 / 120)} height={size} aria-hidden style={{ overflow: 'visible', color }}>
      {line(geo.lHip, geo.lKnee, 6.4)}
      {line(geo.lKnee, geo.lAnkle, 5)}
      {line(geo.rHip, geo.rKnee, 6.4)}
      {line(geo.rKnee, geo.rAnkle, 5)}
      <path
        d={`M ${geo.lShoulder[0] - 2} ${shY - 2} L ${geo.rShoulder[0] + 2} ${shY - 2} L ${geo.rHip[0] + 6} ${hipY + 3} L ${geo.lHip[0] - 6} ${hipY + 3} Z`}
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={4}
        strokeLinejoin="round"
        opacity={strong ? 1 : 0.92}
      />
      {line(geo.neck, [geo.neck[0], geo.neck[1] + 4], 4)}
      <ellipse cx={geo.head[0]} cy={geo.head[1]} rx={5.6} ry={6.6} fill="currentColor" />
      {arm('l')}
      {arm('r')}
    </svg>
  );
});
