import { demoAnalysis } from '@/lib/server/media';
import { withMemberPalette } from '@/lib/overlay/grades';

const BONES = [[5, 7], [7, 9], [6, 8], [8, 10], [5, 6], [11, 12], [5, 11], [6, 12], [11, 13], [13, 15], [12, 14], [14, 16]];

/** Static poster for the built-in demo clip: synthetic skeletons on a flat dark stage. */
export function DemoPoster() {
  const a = withMemberPalette(demoAnalysis());
  const frame = a.frames.find((f) => f.t >= 2.55) ?? a.frames[0];
  const W = 1920;
  const H = 1080;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="size-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width={W} height={H} fill="#111113" />
      <line x1={0} y1={H * 0.86} x2={W} y2={H * 0.86} stroke="#ffffff" strokeOpacity={0.08} strokeWidth={2} />
      {frame.people.map((p) => {
        const m = a.members.find((x) => x.id === p.id);
        const color = m?.color ?? '#9A9AA6';
        return (
          <g key={p.id} stroke={color} strokeWidth={9} strokeLinecap="round" opacity={m ? 1 : 0.35}>
            {BONES.map(([i, j]) => (
              <line key={`${i}-${j}`} x1={p.kp[i][0] * W} y1={p.kp[i][1] * H} x2={p.kp[j][0] * W} y2={p.kp[j][1] * H} />
            ))}
            <circle cx={p.kp[0][0] * W} cy={p.kp[0][1] * H} r={15} fill="#f1f1f3" stroke="none" />
          </g>
        );
      })}
    </svg>
  );
}
