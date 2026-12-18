'use client';

import { isRoleExemptMember, type KcSheetV1 } from '@kc/shared-domain';
import { GRADE_STEPS, barScore, gradeOf } from '@/lib/sheet/grade';
import { formationOf, isSlip } from '@/lib/sheet/formation';
import { barPhase, type Bar } from '@/lib/sheet/shapes';
import { waveDirectionKo, waveSummary } from '@/lib/sheet/wave';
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
  const whoExempt = who ? isRoleExemptMember(sheet, who) : false;
  const scores = bars.map((b) => barScore(sheet, b, who));
  // someone stood off their mirrored partner (for a picked member: only where they were the one off, or the partner)
  const slips = bars.map((b) => {
    if (whoExempt) return false;
    const f = formationOf(sheet, b.bar);
    if (!isSlip(f)) return false;
    const o = f!.worstOffender!;
    return !who || o.member === who || o.partner === who;
  });
  const hasSlips = slips.some(Boolean);
  const phases = bars.map((b) => barPhase(sheet, b.bar));
  const hasPhase = phases.some((p) => p !== null);
  const waves = bars.map((b) => waveSummary(sheet, b.bar, who));
  const hasWaves = waves.some(Boolean);
  const hasWaveOff = waves.some((w) => w?.tone === 'orange');
  const label = (k: number) => {
    if (phases[k] === 'entrance') return `${bars[k].bar}번째 8카운트: 들어오는 중, 채점 안 함`;
    if (phases[k] === 'exit') return `${bars[k].bar}번째 8카운트: 나가는 중, 채점 안 함`;
    if (whoExempt) return `${bars[k].bar}번째 8카운트: 역할 예외 · 채점 안 함`;
    const w = waves[k];
    if (w) {
      const detail = who
        ? w.notes[0]
          ? `, ${w.notes[0].text}`
          : w.unseen
            ? ', 잘 보이지 않음'
            : ''
        : w.notes.length > 0
          ? `, 박자 어긋남 ${w.notes.length}명`
          : '';
      return `${bars[k].bar}번째 8카운트: 파도타기 (${waveDirectionKo(w.wave.direction)})${detail}${slips[k] ? ', 대형 자리 어긋남' : ''}`;
    }
    const sc = scores[k];
    if (sc.score === null) return `${bars[k].bar}번째 8카운트: 판단할 칸 없음`;
    return `${bars[k].bar}번째 8카운트: ${Math.round(sc.score * 100)}% 맞음, 어긋난 팔 ${sc.off}개${slips[k] ? ', 대형 자리 어긋남' : ''}`;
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
            aria-current={k === bi ? 'step' : undefined}
            data-grade={gradeOf(scores[k].score)}
            onClick={() => onBar(b)}
            title={label(k)}
            aria-label={`${label(k)}. 누르면 이동`}
          >
            {sheet.parts[String(b.bar)] && <span className={s.stripSplit} />}
            {waves[k] && <span className={s.stripWave} data-tone={waves[k].tone} />}
            {slips[k] && <span className={s.stripForm} />}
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
          <i data-grade="none" />{hasPhase ? '입장·퇴장이거나 판단 불가' : '안 보이거나 판단 불가'}
        </span>
        <span>
          <i className={s.keySplit} />
          파트가 나뉨
        </span>
        {hasWaves && (
          <span>
            <i className={s.keyWave} data-tone={hasWaveOff ? 'orange' : 'neutral'} />
            파도타기
          </span>
        )}
        {hasSlips && (
          <span>
            <i className={s.keyForm} />
            대형 자리가 어긋남
          </span>
        )}
      </div>
    </div>
  );
}
