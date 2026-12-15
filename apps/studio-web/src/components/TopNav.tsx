'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/', label: '라이브러리', match: (p: string) => p === '/' },
  { href: '/analyze', label: '분석', match: (p: string) => p.startsWith('/analyze') },
  { href: '/create', label: '안무 만들기', match: (p: string) => p.startsWith('/create') },
];

export function TopNav() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-40 h-[52px] border-b border-line bg-surface print:hidden">
      <div className="mx-auto flex h-full max-w-[1680px] items-center gap-2 px-3 sm:gap-6 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2 rounded-md" aria-label="KC Studio 홈">
          <svg viewBox="0 0 64 64" aria-hidden="true" className="size-6 shrink-0">
            <rect width="64" height="64" rx="15" fill="#3451D1" />
            <path d="M15 16 L32 37 L49 16 M32 37 V50" fill="none" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="32" cy="24.5" r="4.5" fill="#fff" />
          </svg>
          <span className="whitespace-nowrap text-[14.5px] font-bold tracking-[-0.01em]">KC Studio</span>
        </Link>
        <nav className="flex min-w-0 items-center gap-0.5" aria-label="주 메뉴">
          {ITEMS.map((item) => {
            const on = item.match(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={on ? 'page' : undefined}
                className={`whitespace-nowrap rounded-md px-2 py-1.5 text-[13.5px] font-medium transition-colors sm:px-3 ${on ? 'bg-subtle text-fg' : 'text-muted hover:text-fg'}`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto hidden items-center gap-1.5 text-[12.5px] text-faint md:flex">
          <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <rect x="3" y="7" width="10" height="7" rx="1.5" />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
          </svg>
          영상은 이 컴퓨터에서만 처리돼요
        </div>
      </div>
    </header>
  );
}
