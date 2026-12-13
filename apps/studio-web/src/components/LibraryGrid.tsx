'use client';

import { useMemo, useState } from 'react';

const SEARCH_FROM = 8;

/** Library cards, with a title/school/song search once the list is long enough to need one. */
export interface GridItem {
  id: string;
  /** what the search looks at (title, school, song, id) */
  text: string;
  /** the server-rendered card */
  node: React.ReactNode;
}

export function LibraryGrid({ items, extra }: { items: GridItem[]; extra?: React.ReactNode }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((i) => i.text.toLowerCase().includes(needle));
  }, [items, q]);
  return (
    <>
      {items.length >= SEARCH_FROM && (
        <div className="mb-4">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="제목·학교·곡 이름으로 찾기"
            aria-label="영상 찾기"
            className="h-10 w-full max-w-sm rounded-lg border border-line2 bg-bg px-3 text-[13.5px] text-fg placeholder:text-faint"
            data-testid="library-search"
          />
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-5">
        {shown.map((i) => (
          <div key={i.id} className="contents">
            {i.node}
          </div>
        ))}
        {extra}
      </div>
      {q.trim() && shown.length === 0 && <p className="mt-4 text-[13px] text-muted">“{q.trim()}”에 맞는 영상이 없어요.</p>}
    </>
  );
}
