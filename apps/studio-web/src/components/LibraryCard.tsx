import Link from 'next/link';
import type { LibraryEntry } from '@/lib/server/media';
import { TEAM_SYNC_HELP, formatTime } from '@/lib/analysis/format';
import { scoreInk } from '@/lib/overlay/grades';
import { cardSubtitle } from '@/lib/library-subtitle';
import { DemoPoster } from './DemoPoster';
import { Thumb } from './Thumb';


/** One clip in the library: a flush thumbnail, then title / meta / team score in one aligned block (no card border). */
export function LibraryCard({ entry }: { entry: LibraryEntry }) {
  const subtitle = cardSubtitle(entry);
  return (
    <Link href={`/analyze/${encodeURIComponent(entry.clipId)}`} className="group block rounded-md focus-visible:outline-offset-4" data-testid="library-card">
      <div className={`relative aspect-video overflow-hidden rounded-md ${entry.demo ? 'bg-stage' : 'bg-subtle'}`}>
        {entry.demo ? <DemoPoster /> : <Thumb src={`/api/library/${encodeURIComponent(entry.clipId)}/thumb`} />}
        {entry.demo && <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">합성 데모</span>}
        {entry.duration !== null && <span className="absolute bottom-2 right-2 rounded bg-black/65 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">{formatTime(entry.duration, 0)}</span>}
      </div>
      <div className="mt-2.5 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="line-clamp-2 text-[14px] font-[600] leading-snug tracking-[-0.01em] decoration-line2 underline-offset-4 group-hover:underline">{entry.song ?? entry.title}</div>
          {subtitle && <div className="mt-0.5 truncate text-[12.5px] text-faint">{subtitle}</div>}
        </div>
        <div className="shrink-0 text-right" title={TEAM_SYNC_HELP}>
          <div className="text-[16px] font-[600] leading-snug tracking-[-0.01em] tabular-nums text-fg">
            {entry.total !== null ? entry.total.toFixed(1) : <span className="text-faint">–</span>}
            {entry.total !== null && <span className="ml-0.5 text-[11.5px] font-normal text-faint">%</span>}
          </div>
          <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[11.5px] text-faint">
            {entry.total !== null && <span className="size-1.5 rounded-full" style={{ background: scoreInk(entry.total) }} />}
            팀 싱크
          </div>
        </div>
      </div>
    </Link>
  );
}
