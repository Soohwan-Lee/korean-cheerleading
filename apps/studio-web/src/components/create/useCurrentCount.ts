'use client';

import { useEffect, useState, type RefObject } from 'react';
import { BAR_COUNTS } from '@kc/shared-domain';
import { countCoord, type PlaybackModel } from '@kc/gen';

export interface CurrentCount {
  k: number;
  bar: number;
  count: number;
}

/** Re-renders only when the song moves to another count (a few times per second at most). */
export function useCurrentCount(model: PlaybackModel | null, timeRef: RefObject<number>): CurrentCount {
  const [cur, setCur] = useState<CurrentCount>({ k: -1, bar: 0, count: 1 });
  useEffect(() => {
    if (!model) return;
    let raf = 0;
    let last = -2;
    const tick = () => {
      const k = countCoord(model, timeRef.current ?? 0).k;
      if (k !== last) {
        last = k;
        const kk = Math.max(0, k);
        setCur({ k, bar: Math.floor(kk / BAR_COUNTS), count: (kk % BAR_COUNTS) + 1 });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [model, timeRef]);
  return cur;
}
