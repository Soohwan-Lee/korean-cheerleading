'use client';

import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { clipFormationNote, floorExtent, formationNote, formationOf, type FloorView } from '@/lib/sheet/formation';
import s from './sheet.module.css';

const W = 320;
const R = 12;

/** The dashed spot that would mirror the partner, and an arrow to it that starts and ends at the circles' rims. */
function IdealMark({ from, to }: { from: [number, number]; to: [number, number] }) {
  const d = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const [ux, uy] = d > 0 ? [(to[0] - from[0]) / d, (to[1] - from[1]) / d] : [0, 0];
  return (
    <>
      <circle cx={to[0]} cy={to[1]} r={R} className={s.formIdeal} />
      {d > 2 * R + 8 && (
        <line
          x1={from[0] + ux * (R + 2)}
          y1={from[1] + uy * (R + 2)}
          x2={to[0] - ux * (R + 3)}
          y2={to[1] - uy * (R + 3)}
          className={s.formArrow}
          markerEnd="url(#formArrow)"
        />
      )}
    </>
  );
}

/**
 * "이 8카운트 대형": where everyone's feet were during the current 8-count, seen from above with the audience at the
 * bottom (or, in the squad's own view, from the stage facing the seats: audience at the top, left and right
 * swapped), the centre line dashed. When a dancer stands off their mirrored partner, they are orange, their partner is
 * ringed, and a dashed circle with an arrow shows the spot that would mirror the partner.
 */
export function FormationCard({
  sheet,
  bar,
  who,
  view,
  onView,
}: {
  sheet: KcSheetV1;
  bar: number;
  who: string | null;
  view: FloorView;
  onView: (v: FloorView) => void;
}) {
  const f = formationOf(sheet, bar);
  const ext = floorExtent(sheet);
  const note = formationNote(f, view);
  const clipNote = clipFormationNote(sheet);
  if (!f || !ext || !note) return null;

  const scale = Math.min((W - 2 * R) / (ext.x1 - ext.x0), 150 / (ext.y1 - ext.y0));
  const H = Math.round((ext.y1 - ext.y0) * scale + 2 * R);
  // seats' view: the audience's right is screen right and the back of the stage is up; the squad's view turns it round
  const turn = view === 'dancer';
  const px = (x: number) => W / 2 + (turn ? -x : x) * scale;
  const py = (y: number) => R + (turn ? y - ext.y0 : ext.y1 - y) * scale;
  const off = note.off;
  const ideal = off?.ideal ?? null;
  const me = off ? f.positions[off.member] : undefined;

  return (
    <section className={s.form} aria-label={`${bar}번째 8카운트 대형`}>
      <div className={s.formHead}>
        <p className={s.label}>이 8카운트 대형</p>
        <span className={s.formView} role="radiogroup" aria-label="왼쪽 오른쪽 기준">
          {(
            [
              ['audience', '관객석에서 보기'],
              ['dancer', '단원 입장에서 보기'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => onView(v)}>
              {label}
            </button>
          ))}
        </span>
      </div>
      {clipNote && (
        <p className={s.formClipNote} data-tone={clipNote.tone}>
          {clipNote.text}
        </p>
      )}
      <p className={s.formNote} data-tone={note.tone}>
        {note.text}
      </p>
      <div className={s.formFloor} data-view={view}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`위에서 본 무대. ${turn ? '위쪽' : '아래쪽'}이 관객석이에요.`}>
          <defs>
            <marker id="formArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 L8 4 L0 8 z" fill="var(--g-weak)" />
            </marker>
          </defs>
          <line x1={px(f.centreX)} x2={px(f.centreX)} y1={2} y2={H - 2} className={s.formCentre} />
          {ideal && me && <IdealMark from={[px(me[0]), py(me[1])]} to={[px(ideal[0]), py(ideal[1])]} />}
          {Object.entries(f.positions).map(([m, [x, y]]) => {
            const exempt = isRoleExemptMember(sheet, m);
            const role = exempt
              ? 'exempt'
              : off && (m === off.member || (off.ambiguous && m === off.partner))
                ? 'off'
                : off && m === off.partner
                  ? 'mate'
                  : who === m
                    ? 'me'
                    : 'plain';
            return (
              <g key={m} className={s.formDot} data-role={role} data-me={who === m}>
                <circle cx={px(x)} cy={py(y)} r={R} />
                <text x={px(x)} y={py(y)} dy="0.36em" textAnchor="middle">
                  {m}
                </text>
              </g>
            );
          })}
        </svg>
        <span className={s.formFront}>무대 앞 (관객 쪽)</span>
      </div>
      {(() => {
        const exemptHere = Object.keys(f.positions).filter((m) => isRoleExemptMember(sheet, m));
        return exemptHere.length > 0 ? (
          <p className={s.more}>{exemptHere.join('·')}번은 역할 예외 · 채점 안 함 (대형 대칭 비교에서 제외)</p>
        ) : null;
      })()}
      {off && !off.ambiguous && off.partner && (
        <p className={s.more}>
          점선 원은 {off.partner}번과 좌우 거울이 되는 자리예요. {turn ? '무대에서 관객석을 바라볼 때' : '관객석에서 볼 때'}의 왼쪽, 오른쪽이에요.
        </p>
      )}
    </section>
  );
}
