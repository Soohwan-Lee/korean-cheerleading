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
    <header className="sticky top-0 z-40 h-[52px] border-b border-line bg-bg/80 backdrop-blur-xl print:hidden">
      <div className="mx-auto flex h-full max-w-[1680px] items-center gap-3 px-3 sm:gap-8 sm:px-5">
        <Link href="/" className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          <svg viewBox="0 0 64 64" aria-hidden="true" className="size-6 shrink-0">
            <defs>
              <linearGradient id="kc-mark-g" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#8f95ff" />
                <stop offset="1" stopColor="#5a60ee" />
              </linearGradient>
            </defs>
            <rect width="64" height="64" rx="16" fill="url(#kc-mark-g)" />
            <path d="M15 18 L32 44 L49 18" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="32" cy="20" r="6" fill="#fff" />
          </svg>
          <span className="whitespace-nowrap text-[14px] font-bold tracking-tight">
            KC Studio <span className="ml-1 hidden font-medium text-faint lg:inline">응원단 안무 분석</span>
          </span>
        </Link>
        <nav className="flex min-w-0 items-center gap-0.5 sm:gap-1">
          {ITEMS.map((item) => {
            const on = item.match(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                data-on={on}
                className="relative whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] font-semibold text-muted sm:px-3 sm:text-[13.5px] transition-colors hover:text-fg data-[on=true]:text-fg"
              >
                {item.label}
                {on && <span className="absolute inset-x-3 -bottom-[11px] h-[2px] rounded-full bg-accent" />}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-[12px] text-faint">
          <span className="hidden md:inline">로컬 전용 · 영상은 이 컴퓨터에서만 처리됩니다</span>
        </div>
      </div>
    </header>
  );
}
