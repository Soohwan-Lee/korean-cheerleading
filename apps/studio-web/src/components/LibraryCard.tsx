import Link from 'next/link';
import type { LibraryEntry } from '@/lib/server/media';
import { formatTime } from '@/lib/analysis/format';
import { scoreColor } from '@/lib/overlay/grades';
import { DemoPoster } from './DemoPoster';

export function LibraryCard({ entry }: { entry: LibraryEntry }) {
  return (
    <Link href={`/analyze/${encodeURIComponent(entry.clipId)}`} className="panel group block overflow-hidden transition-all hover:-translate-y-0.5 hover:border-line2 hover:bg-raised">
      <div className="relative aspect-video overflow-hidden bg-[#0d0f16]">
        {entry.demo ? (
          <DemoPoster />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/library/${encodeURIComponent(entry.clipId)}/thumb`} alt="" className="size-full object-cover" loading="lazy" />
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
        {entry.demo && <span className="chip absolute left-3 top-3 !h-6 border-accent/40 bg-accent-soft !text-[11px] text-[#d6d9ff]">합성 데모</span>}
        {entry.duration !== null && <span className="absolute bottom-2.5 right-3 rounded-md bg-black/60 px-1.5 py-0.5 text-[11.5px] font-semibold text-fg/90 backdrop-blur">{formatTime(entry.duration, 0)}</span>}
      </div>
      <div className="flex items-end justify-between gap-3 p-4">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-bold tracking-tight">{entry.song ?? entry.title}</div>
          <div className="mt-1 truncate text-[12.5px] text-muted">
            {[entry.school, entry.members !== null ? `${entry.members}명` : null].filter(Boolean).join(' · ') || (entry.song ? entry.title : '')}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[26px] font-extrabold leading-none tracking-tight" style={{ color: scoreColor(entry.total) }}>
            {entry.total !== null ? entry.total.toFixed(1) : '–'}
            <span className="ml-0.5 text-[13px] font-bold opacity-70">%</span>
          </div>
          <div className="mt-1 text-[11px] font-medium text-faint">팀 싱크</div>
        </div>
      </div>
    </Link>
  );
}
