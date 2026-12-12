'use client';

import { useEffect, useRef, useState } from 'react';

/** Eases a displayed number toward its target (exponential smoothing; snaps for big jumps like seeking). */
export function useAnimatedNumber(target: number | null, speed = 9): number | null {
  const [value, setValue] = useState<number | null>(target);
  const cur = useRef<number | null>(target);
  const goal = useRef<number | null>(target);

  useEffect(() => {
    goal.current = target;
    if (target === null || cur.current === null) {
      cur.current = target;
      setValue(target);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const g = goal.current;
      if (g === null || cur.current === null) return;
      const diff = g - cur.current;
      if (Math.abs(diff) < 0.02) {
        cur.current = g;
        setValue(g);
        return;
      }
      cur.current += diff * (1 - Math.exp(-speed * dt));
      setValue(cur.current);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, speed]);

  return value;
}
