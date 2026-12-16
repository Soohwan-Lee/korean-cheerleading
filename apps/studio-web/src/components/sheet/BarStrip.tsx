'use client';

import type { KcSheetV1 } from '@kc/shared-domain';
import { GRADE_STEPS, barScore, gradeOf } from '@/lib/sheet/grade';
import type { Bar } from '@/lib/sheet/shapes';
import s from './sheet.module.css';

/**
 * The whole song as a row of tiles, one per 8-count, coloured by how well it matched (for the chosen member, or
 * the team). A first-time user reads it like a weather strip: green is fine, red is where to practise. The ink
 * marker is where the video is now; a short line under a tile means the squad splits into parts there.
 */
export function BarStrip({
  sheet,
  bars,
  bi,
  playX,
  who,
  onBar,
}: {
  sheet: KcSheetV1;
  bars: Bar[];
  bi: number;
  /** playhead position across the strip, 0..100 */
  playX: number;
  who: string | null;
  onBar: (b: Bar) => void;
}) {
  const scores = bars.map((b) => barScore(sheet, b, who));
  const label = (k: number) => {
    const sc = scores[k];
    if (sc.score === null) return `${bars[k].bar}번째 8카운트: 판단할 칸 없음`;
    return `${bars[k].bar}번째 8카운트: ${Math.round(sc.score * 100)}% 맞음, 어긋난 팔 ${sc.off}개`;
  };
  // tick labels every 4 bars so the numbers stay readable on a phone
  const tick = (k: number) => k === 0 || (k + 1) % 4 === 0;
  return (
    <div>
      <div className={s.strip} role="group" aria-label="8카운트별 싱크">
        {bars.map((b, k) => (
          <button
            key={b.bar}
            type="button"
            className={s.stripCol}
            data-now={k === bi}
            data-grade={gradeOf(scores[k].score)}
            onClick={() => onBar(b)}
            title={label(k)}
            aria-label={`${label(k)}. 누르면 이동`}
          >
            {sheet.parts[String(b.bar)] && <span className={s.stripSplit} />}
            {tick(k) && <span className={s.stripTick}>{b.bar}</span>}
          </button>
        ))}
        <span className={s.playhead} style={{ left: `${playX}%` }} />
      </div>
      <div className={s.gradeKey} aria-hidden>
        {GRADE_STEPS.map((g) => (
          <span key={g.grade}>
            <i data-grade={g.grade} />
            {g.label}
          </span>
        ))}
        <span>
          <i data-grade="none" />안 보이거나 판단 불가
        </span>
        <span>
          <i className={s.keySplit} />
          파트가 나뉨
        </span>
      </div>
    </div>
  );
}
