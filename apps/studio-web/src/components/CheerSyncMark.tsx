/**
 * The CheerSync mark: two nested High V's, the first arm position every club teaches, drawn twice and landing on
 * the same point: two people's arms in sync. Tape yellow is the colour the app uses for "now".
 */
export function CheerSyncMark({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="7" fill="#1A2130" />
      <path d="M6 8 16 24 26 8" fill="none" stroke="#F2C230" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.5 8 16 16.8 21.5 8" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
