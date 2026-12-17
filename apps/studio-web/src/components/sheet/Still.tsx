'use client';

import { useState } from 'react';
import f from './feedback.module.css';

/**
 * One photo of one member cut from the video, with a caption underneath. While loading it keeps its box so the
 * layout does not jump; if the server cannot cut it, it says so instead of showing a broken image.
 */
export function Still({ src, caption, tone, size = 'md' }: { src: string; caption: string; tone?: 'ref' | 'me' | 'off'; size?: 'sm' | 'md' }) {
  const [state, setState] = useState<'loading' | 'ok' | 'fail'>('loading');
  return (
    <figure className={f.still} data-tone={tone} data-size={size}>
      <div className={f.stillBox} data-state={state}>
        {state !== 'fail' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={caption} loading="lazy" onLoad={() => setState('ok')} onError={() => setState('fail')} />
        ) : (
          <span className={f.stillFail}>사진을 못 만들었어요</span>
        )}
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
