import { demoAnalysis } from '@/lib/server/media';

const BONES = [[5, 7], [7, 9], [6, 8], [8, 10], [5, 6], [11, 12], [5, 11], [6, 12], [11, 13], [13, 15], [12, 14], [14, 16]];

/** Static poster for the built-in demo clip: synthetic skeletons on a dark stage. */
export function DemoPoster() {
  const a = demoAnalysis();
  const frame = a.frames.find((f) => f.t >= 2.55) ?? a.frames[0];
  const W = 1920;
  const H = 1080;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="size-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id="pbg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0d0f16" />
          <stop offset="1" stopColor="#181c28" />
        </linearGradient>
        <radialGradient id="pspot" cx="0.5" cy="0.85" r="0.6">
          <stop offset="0" stopColor="#7c83ff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#7c83ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width={W} height={H} fill="url(#pbg)" />
      <rect width={W} height={H} fill="url(#pspot)" />
      {frame.people.map((p) => {
        const m = a.members.find((x) => x.id === p.id);
        const color = m?.color ?? '#7b8194';
        return (
          <g key={p.id} stroke={color} strokeWidth={9} strokeLinecap="round" opacity={m ? 1 : 0.35} style={{ filter: `drop-shadow(0 0 7px ${color})` }}>
            {BONES.map(([i, j]) => (
              <line key={`${i}-${j}`} x1={p.kp[i][0] * W} y1={p.kp[i][1] * H} x2={p.kp[j][0] * W} y2={p.kp[j][1] * H} />
            ))}
            <circle cx={p.kp[0][0] * W} cy={p.kp[0][1] * H} r={15} fill="#f4f5fa" stroke="none" />
          </g>
        );
      })}
    </svg>
  );
}
