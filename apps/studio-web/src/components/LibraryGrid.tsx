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
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {label && <h2 className="text-[13px] font-medium text-muted">{q.trim() ? `${shown.length} / ${items.length}개` : label}</h2>}
          {searchable && (
            <div className="relative w-full sm:w-72">
              <svg viewBox="0 0 16 16" className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-faint" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <circle cx="7" cy="7" r="4.5" />
                <path d="m10.5 10.5 3 3" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="제목·학교·곡 이름으로 찾기"
                aria-label="영상 찾기"
                className="field w-full !pl-8"
                data-testid="library-search"
              />
            </div>
          )}
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(288px,100%),1fr))] gap-x-5 gap-y-6">
        {shown.map((i) => (
          <div key={i.id} className="contents">
            {i.node}
          </div>
        ))}
        {extra}
      </div>
      {q.trim() && shown.length === 0 && <p className="mt-4 text-[13px] text-muted">“{q.trim()}”에 맞는 영상이 없어요.</p>}
    </section>
  );
}
