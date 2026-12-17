'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import f from './feedback.module.css';

type Tone = 'ref' | 'me' | 'off';

/**
 * One photo of one member cut from the video, with a caption underneath. While loading it keeps its box so the
 * layout does not jump; if the server cannot cut it, it says so instead of showing a broken image. With `onOpen`
 * the photo itself is a button (e.g. "show this member's feedback").
 */
export function Still({
  src,
  caption,
  tone,
  size = 'md',
  onOpen,
  openLabel,
}: {
  src: string;
  caption: string;
  tone?: Tone;
  size?: 'sm' | 'md';
  onOpen?: () => void;
  openLabel?: string;
}) {
  // a new src is a new photo: remount the box so a loading / failed state never carries over to another photo
  const box = <StillBox key={src} src={src} />;
  return (
    <figure className={f.still} data-tone={tone} data-size={size}>
      {onOpen ? (
        <button type="button" className={f.photoBtn} onClick={onOpen} aria-label={openLabel ?? caption}>
          {box}
        </button>
      ) : (
        box
      )}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

function StillBox({ src }: { src: string }) {
  const img = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'fail'>('loading');
  // a cached image can finish before hydration and never fire onLoad: read its state once mounted
  useLayoutEffect(() => {
    const el = img.current;
    if (el?.complete) setState(el.naturalWidth > 0 ? 'ok' : 'fail');
  }, []);
  return (
    <span className={f.stillBox} data-state={state}>
      {state !== 'fail' ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={img} src={src} alt="" loading="lazy" onLoad={() => setState('ok')} onError={() => setState('fail')} />
      ) : (
        <span className={f.stillFail}>사진을 못 만들었어요</span>
      )}
    </span>
  );
}
