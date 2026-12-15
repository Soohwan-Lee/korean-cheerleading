import Link from 'next/link';
import type { LibraryEntry } from '@/lib/server/media';
import { formatTime } from '@/lib/analysis/format';
import { scoreColor } from '@/lib/overlay/grades';
import { cardSubtitle } from '@/lib/library-subtitle';
import { DemoPoster } from './DemoPoster';

/** One clip in the library: flat thumbnail, title and meta below, team score on the right. */
export function LibraryCard({ entry }: { entry: LibraryEntry }) {
  const subtitle = cardSubtitle(entry);
  return (
    <Link href={`/analyze/${encodeURIComponent(entry.clipId)}`} className="group block rounded-xl focus-visible:outline-offset-4">
      <div className="relative aspect-video overflow-hidden rounded-xl border border-line bg-stage">
        {entry.demo ? (
          <DemoPoster />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/library/${encodeURIComponent(entry.clipId)}/thumb`} alt="" className="size-full object-cover transition-opacity group-hover:opacity-90" loading="lazy" />
        )}
        {entry.demo && <span className="absolute left-2.5 top-2.5 rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-fg">합성 데모</span>}
        {entry.duration !== null && <span className="absolute bottom-2 right-2 rounded-md bg-stage/80 px-1.5 py-0.5 text-[11.5px] font-medium tabular-nums text-white">{formatTime(entry.duration, 0)}</span>}
      </div>
      <div className="mt-3 flex items-start justify-between gap-4 px-0.5">
        <div className="min-w-0">
          <div className="line-clamp-2 text-[14.5px] font-semibold leading-snug tracking-[-0.01em] group-hover:text-accent">{entry.song ?? entry.title}</div>
          {subtitle && <div className="mt-1 truncate text-[12.5px] text-muted">{subtitle}</div>}
        </div>
        <div className="shrink-0 text-right" title="팀 싱크 (전체 평균)">
          <div className="text-[20px] font-bold leading-none tracking-[-0.02em] tabular-nums" style={{ color: entry.total !== null ? scoreColor(entry.total) : undefined }}>
            {entry.total !== null ? entry.total.toFixed(1) : <span className="text-faint">–</span>}
            {entry.total !== null && <span className="ml-0.5 text-[12px] font-semibold">%</span>}
          </div>
          <div className="mt-1 text-[11.5px] text-faint">팀 싱크</div>
        </div>
      </div>
    </Link>
  );
}
