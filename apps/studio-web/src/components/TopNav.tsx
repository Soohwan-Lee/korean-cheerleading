'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/', label: '라이브러리', match: (p: string) => p === '/' },
  { href: '/analyze', label: '분석', match: (p: string) => p.startsWith('/analyze') },
  { href: '/create', label: '안무 만들기', match: (p: string) => p.startsWith('/create') },
];

/** The 칼각 mark: one dancer mid-move, single colour (currentColor), drawn on a 32 px grid so it holds at 16 px. */
export function KalgakMark({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <circle cx="17.5" cy="6" r="3.2" fill="currentColor" />
      <path d="M26.5 3.5 18.5 12 7 10.5M18.5 12 16 19.5l-6 8.5M16 19.5l7.5 2.5-1 6.5" fill="none" stroke="currentColor" strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The work rooms (analysis player, composer) are dark; browsing pages stay light. */
export const isPlayerPath = (p: string) => /^\/analyze\/[^/]+\/?$/.test(p) || /^\/create\/?$/.test(p);

export function TopNav() {
  const pathname = usePathname();
  const dark = isPlayerPath(pathname);
  return (
    <header className={`sticky top-0 z-40 h-12 border-b border-line bg-bg print:hidden ${dark ? 'theme-dark' : ''}`}>
      <div className="flex h-full items-center gap-2 px-3 sm:gap-7 sm:px-5">
        <Link href="/" className="flex shrink-0 items-center gap-2 rounded-md text-fg" aria-label="칼각 Kalgak 홈">
          <KalgakMark className="size-[22px]" />
          <span className="whitespace-nowrap text-[15px] font-[650] tracking-[-0.02em]">칼각</span>
          <span className="hidden text-[11px] font-medium tracking-[0.06em] text-faint sm:inline">KALGAK</span>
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
