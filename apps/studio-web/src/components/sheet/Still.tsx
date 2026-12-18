'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ClockIcon } from './ClockIcon';
import f from './feedback.module.css';

export type StillTone = 'ref' | 'me' | 'off' | 'timing';
export type StillSize = 'sm' | 'md' | 'lg';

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
  overlay,
  onOpen,
  openLabel,
}: {
  src: string;
  caption: string;
  tone?: StillTone;
  size?: StillSize;
  overlay?: ReactNode;
  onOpen?: () => void;
  openLabel?: string;
}) {
  // a new src is a new photo: remount the box so a loading / failed state never carries over to another photo
  const box = <StillBox key={src} src={src} tone={tone} overlay={overlay} />;
  return (
    <figure className={f.still} data-tone={tone} data-size={size}>
      {onOpen ? (
        <button type="button" className={f.photoBtn} onClick={onOpen} aria-label={openLabel ?? caption}>
          {box}
        </button>
      ) : (
        box
      )}
      <figcaption>
        {tone === 'timing' && <ClockIcon size={12} className={f.captionClock} />}
        {caption}
      </figcaption>
    </figure>
  );
}

/**
 * Same-size placeholder box for a reference photo while its 2D pose verdict is pending, so the
 * first candidate's JPEG is not mounted prematurely and the card layout does not jump.
 */
export function StillPlaceholder({
  caption = '비교 기준 확인 중',
  tone = 'ref',
  size = 'md',
}: {
  caption?: string;
  tone?: StillTone;
  size?: StillSize;
}) {
  return (
    <figure className={f.still} data-tone={tone} data-size={size}>
      <span className={f.stillBox} data-state="loading" aria-hidden="true" />
      <figcaption className={f.stillPlaceholderCaption}>{caption}</figcaption>
    </figure>
  );
}

function StillBox({ src, tone, overlay }: { src: string; tone?: StillTone; overlay?: ReactNode }) {
  const img = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'fail'>('loading');
  // a cached image can finish before hydration and never fire onLoad: read its state once mounted
  useLayoutEffect(() => {
    const el = img.current;
    if (el?.complete) setState(el.naturalWidth > 0 ? 'ok' : 'fail');
  }, []);
  return (
    <span className={f.stillBox} data-state={state} title={tone === 'timing' ? '한 카운트 늦거나 빠른 것 같아요' : undefined}>
      {state !== 'fail' ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={img} src={src} alt="" loading="lazy" onLoad={() => setState('ok')} onError={() => setState('fail')} />
      ) : (
        <span className={f.stillFail}>사진을 못 만들었어요</span>
      )}
      {state === 'ok' && overlay}
      {state === 'ok' && tone === 'timing' && (
        <span className={f.timingBadge} aria-hidden="true">
          <ClockIcon size={12} />
        </span>
      )}
    </span>
  );
}
