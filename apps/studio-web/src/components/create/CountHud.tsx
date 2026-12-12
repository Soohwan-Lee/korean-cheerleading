'use client';

import { useEffect, useRef } from 'react';
import type { AnalysisAudio } from '@kc/shared-domain';
import { barLabel, countIndexAt } from '@/lib/create/grid';

interface Props {
  audio: AnalysisAudio;
  subscribe: (fn: (t: number) => void) => () => void;
}

/**
 * Big 1-8 count display. It is written straight to the DOM from the audio clock's animation frame
 * (no React render in between), so the digit changes in the same frame in which `audio.currentTime`
 * crosses the beat. `data-k` / `data-count` / `data-bar` mirror what is shown (used by the timing check).
 */
export function CountHud({ audio, subscribe }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const digit = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const section = useRef<HTMLSpanElement>(null);
  const pips = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    let last = -2;
    let lastSection = '';
    const sections = audio.sections ?? [];
    const paint = (t: number) => {
      const k = countIndexAt(audio.counts, t);
      const el = root.current;
      if (!el) return;
      if (k !== last) {
        last = k;
        const entry = k >= 0 ? audio.counts[k] : null;
        el.dataset.k = String(k);
        el.dataset.count = entry ? String(entry.count) : '';
        el.dataset.bar = entry ? String(entry.bar) : '';
        if (digit.current) {
          digit.current.textContent = entry ? String(entry.count) : '–';
          digit.current.dataset.count = entry ? String(entry.count) : '';
          digit.current.style.opacity = entry ? '1' : '0.22';
          if (entry) {
            digit.current.animate(
              [{ transform: 'scale(1.16)', filter: 'brightness(1.35)' }, { transform: 'scale(1)', filter: 'brightness(1)' }],
              { duration: 150, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
            );
          }
        }
        if (bar.current) bar.current.textContent = entry ? barLabel(audio, entry.bar) : '카운트 시작 전';
        pips.current.forEach((pip, i) => {
          if (!pip) return;
          const on = entry ? i + 1 <= entry.count : false;
          pip.style.background = on ? (i + 1 === entry!.count ? '#ffffff' : 'rgba(255,255,255,0.46)') : 'rgba(255,255,255,0.13)';
          pip.style.transform = entry && i + 1 === entry.count ? 'scaleY(1.9)' : 'scaleY(1)';
        });
      }
      const label = sections.find((s) => t >= s.start && t < s.end)?.label ?? '';
      if (label !== lastSection) {
        lastSection = label;
        if (section.current) section.current.textContent = label;
      }
    };
    return subscribe(paint);
  }, [audio, subscribe]);

  return (
    <div ref={root} data-k="-1" className="mx-auto flex flex-col items-start gap-5" aria-live="off">
      <div className="flex items-center gap-2 text-[12.5px] font-semibold">
        <span ref={bar} className="rounded-lg bg-white/8 px-2.5 py-1 text-fg">카운트 시작 전</span>
        <span ref={section} className="text-faint" />
      </div>
      <div className="flex items-end gap-6">
        <div
          ref={digit}
          data-testid="count-digit"
          className="w-[0.8em] text-center text-[168px] font-black leading-[0.8] tracking-tight text-white drop-shadow-[0_4px_30px_rgba(124,131,255,0.55)]"
        >
          –
        </div>
        <div className="mb-3 flex items-end gap-1.5" aria-hidden>
          {Array.from({ length: 8 }, (_, i) => (
            <span
              key={i}
              ref={(el) => {
                pips.current[i] = el;
              }}
              className="h-3 w-[22px] origin-bottom rounded-[4px]"
              style={{ background: 'rgba(255,255,255,0.13)' }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
