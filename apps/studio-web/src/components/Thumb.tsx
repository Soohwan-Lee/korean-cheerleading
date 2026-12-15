'use client';

import { useState } from 'react';

/**
 * Clip thumbnail. Until the (lazy) image has loaded the frame is a light placeholder, not a black box, and a
 * missing or failed thumbnail shows a quiet "미리보기 없음" instead of an empty dark rectangle.
 */
export function Thumb({ src }: { src: string }) {
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  return (
    <>
      {state !== 'ok' && (
        <div className="absolute inset-0 grid place-items-center bg-subtle" aria-hidden>
          {state === 'error' && (
            <span className="flex flex-col items-center gap-1.5 text-[12px] font-medium text-faint">
              <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="5" width="18" height="14" rx="2.5" />
                <path d="m10 9.5 4.5 2.5-4.5 2.5v-5Z" />
              </svg>
              미리보기 없음
            </span>
          )}
        </div>
      )}
      {state !== 'error' && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setState('ok')}
          onError={() => setState('error')}
          ref={(el) => {
            // the image may have loaded or failed before hydration attached the handlers
            if (el?.complete && state === 'loading') setState(el.naturalWidth > 0 ? 'ok' : 'error');
          }}
          className={`relative size-full object-cover transition-opacity duration-300 group-hover:opacity-90 ${state === 'ok' ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </>
  );
}
