import Link from 'next/link';
import type { LibraryEntry } from '@/lib/server/media';
import { GRADE_STEPS, gradeOf } from '@/lib/sheet/grade';
import type { SheetDigest } from '@/lib/sheet/digest';
import { cardSubtitle } from '@/lib/library-subtitle';
import { Thumb } from './Thumb';
import s from './shelf.module.css';

const minutes = (sec: number) => `${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초`;

/**
 * Videos that have a count sheet, as cards: the thumbnail, then a colour strip with one tile per 8-count so the
 * rough spots of the song are visible before opening it, then the team score and the 8-count to practise first.
 */
export function SheetShelf({ items }: { items: { entry: LibraryEntry; digest: SheetDigest }[] }) {
  return (
    <ul className={s.shelf}>
      {items.map(({ entry, digest }) => {
        const grade = gradeOf(digest.score);
        const label = GRADE_STEPS.find((g) => g.grade === grade)?.label;
        const subtitle = cardSubtitle({ ...entry, members: null });
        return (
          <li key={entry.clipId}>
            <Link href={`/analyze/${encodeURIComponent(entry.clipId)}`} className={s.card}>
              <div className={s.thumb}>
                <Thumb src={`/api/library/${encodeURIComponent(entry.clipId)}/thumb`} />
              </div>
              <div className={s.body}>
                <p className={s.title}>{entry.song ?? entry.title}</p>
                {subtitle && <p className={s.sub}>{subtitle}</p>}
                <div className={s.strip} role="img" aria-label={`8카운트 ${digest.bars.length}개의 싱크 색`}>
                  {digest.bars.map((b) => (
                    <span key={b.bar} data-grade={b.grade} />
                  ))}
                </div>
                <div className={s.foot}>
                  <span className={s.score} data-grade={grade}>
                    {digest.score !== null ? `${Math.round(digest.score * 100)}%` : '–'}
                    {label && <small>{label}</small>}
                  </span>
                  <span className={s.facts}>
                    {digest.members}명 · {minutes(digest.seconds)}
                  </span>
                </div>
                {digest.worstBar !== null && <p className={s.worst}>먼저 볼 곳: {digest.worstBar}번째 8카운트</p>}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
