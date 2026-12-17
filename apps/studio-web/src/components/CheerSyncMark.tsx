/**
 * The CheerSync mark: a dancer in a High V, the first arm position every club teaches. Two arm strokes meet at the
 * body and the head sits between the raised hands. Tape yellow is the colour the app uses for "now".
 */
export function CheerSyncMark({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="8" fill="#151B2B" />
      <path d="M8.3 7.8 16 22.4 23.7 7.8" fill="none" stroke="#FFC83D" strokeWidth="3.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="11.3" r="2.85" fill="#FFFFFF" />
    </svg>
  );
}
