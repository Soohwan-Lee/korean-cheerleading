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
      <div className="mx-auto flex h-full max-w-[1680px] items-center gap-8 px-5">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="grid size-6 place-items-center rounded-[7px] bg-accent text-[13px] font-black text-[#0b0c14]">K</span>
          <span className="text-[14px] font-bold tracking-tight">
            KC Studio <span className="ml-1 font-medium text-faint">응원단 안무 분석</span>
          </span>
        </Link>
        <nav className="flex items-center gap-1">
          {ITEMS.map((item) => {
            const on = item.match(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                data-on={on}
                className="relative rounded-lg px-3 py-1.5 text-[13.5px] font-semibold text-muted transition-colors hover:text-fg data-[on=true]:text-fg"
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
