import Link from 'next/link';
import type { LibraryEntry } from '@/lib/server/media';
import { TEAM_SYNC_HELP, formatTime } from '@/lib/analysis/format';
import { cardSubtitle } from '@/lib/library-subtitle';
import { DemoPoster } from './DemoPoster';
import { Thumb } from './Thumb';
import s from './library.module.css';

/** One video in the library, as one ruled line of a practice log. */
export function LibraryCard({ entry }: { entry: LibraryEntry }) {
  const subtitle = cardSubtitle({ ...entry, members: null });
  return (
    <Link href={`/analyze/${encodeURIComponent(entry.clipId)}`} className={s.row}>
      <div className={s.thumb}>{entry.demo ? <DemoPoster /> : <Thumb src={`/api/library/${encodeURIComponent(entry.clipId)}/thumb`} />}</div>
      <div>
        <p className={s.title}>{entry.song ?? entry.title}</p>
        {subtitle && <p className={s.sub}>{subtitle}</p>}
        {entry.demo && <span className={s.tape}>합성 데모</span>}
        {entry.sheet && <span className={s.tape}>카운트 악보</span>}
      </div>
      <span className={s.fact}>{entry.members !== null ? `${entry.members}명` : '–'}</span>
      <span className={s.fact}>{entry.duration !== null ? formatTime(entry.duration, 0) : '–'}</span>
      <span className={s.score} title={TEAM_SYNC_HELP}>
        <span className={s.scoreNum}>
          {entry.total !== null ? Math.round(entry.total) : '–'}
          {entry.total !== null && <small>%</small>}
        </span>
      </span>
    </Link>
  );
}
