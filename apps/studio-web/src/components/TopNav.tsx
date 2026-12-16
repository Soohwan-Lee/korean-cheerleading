'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CheerSyncMark } from './CheerSyncMark';

const ITEMS = [
  { href: '/', label: '연습 영상', match: (p: string) => p === '/' },
  { href: '/analyze', label: '분석', match: (p: string) => p.startsWith('/analyze') },
  { href: '/create', label: '안무 만들기', match: (p: string) => p.startsWith('/create') },
];

export function TopNav() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-40 h-12 border-b border-line bg-bg print:hidden">
      <div className="flex h-full items-center gap-2 px-3 sm:gap-7 sm:px-5">
        <Link href="/" className="flex shrink-0 items-center gap-2 rounded-md text-fg" aria-label="CheerSync 홈">
          <CheerSyncMark className="size-[22px]" />
          <span className="whitespace-nowrap text-[15px] font-[650] tracking-[-0.025em]">CheerSync</span>
        </Link>
        <nav className="flex min-w-0 items-center gap-0.5 sm:gap-1" aria-label="주 메뉴">
          {ITEMS.map((item) => {
            const on = item.match(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={on ? 'page' : undefined}
                className={`whitespace-nowrap rounded-md px-2 py-1 text-[13px] transition-colors duration-100 sm:px-2.5 ${on ? 'font-[550] text-fg' : 'text-muted hover:text-fg'}`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto hidden text-[12px] text-faint md:block">영상은 이 컴퓨터 밖으로 나가지 않아요</div>
      </div>
    </header>
  );
}
