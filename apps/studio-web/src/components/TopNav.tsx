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
          <span className="grid size-6 place-items-center rounded-[7px] bg-accent text-[13px] font-black text-[#0b0c14]">K</span>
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
