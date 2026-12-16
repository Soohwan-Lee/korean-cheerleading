'use client';

import { useMemo, useState } from 'react';
import s from './library.module.css';

const SEARCH_FROM = 8;

/** The library list, with a title/school/song search once it is long enough to need one. */
export interface GridItem {
  id: string;
  /** what the search looks at (title, school, song, id) */
  text: string;
  /** the server-rendered row */
  node: React.ReactNode;
}

export function LibraryGrid({ items, extra, label }: { items: GridItem[]; extra?: React.ReactNode; label?: string }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((i) => i.text.toLowerCase().includes(needle));
  }, [items, q]);
  const searchable = items.length >= SEARCH_FROM;
  return (
    <section>
      {(label || searchable) && (
        <div className={s.bar}>
          {label && <span className={s.count}>{q.trim() ? `${items.length}개 중 ${shown.length}개` : label}</span>}
          {searchable && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="곡, 학교, 제목으로 찾기" aria-label="영상 찾기" className={s.search} />}
        </div>
      )}
      <div className={s.cols} aria-hidden>
        <span />
        <span>영상</span>
        <span>인원</span>
        <span>길이</span>
        <span>팀 싱크</span>
      </div>
      <ul className={s.list}>
        {shown.map((i) => (
          <li key={i.id}>{i.node}</li>
        ))}
      </ul>
      {extra}
      {q.trim() && shown.length === 0 && <p className={s.count}>“{q.trim()}”에 맞는 영상이 없어요.</p>}
    </section>
  );
}
