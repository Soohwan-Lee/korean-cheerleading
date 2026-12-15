import type { Metadata } from 'next';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './globals.css';
import { TopNav } from '@/components/TopNav';

export const metadata: Metadata = {
  title: 'CheerSync · 응원단 안무 분석',
  applicationName: 'CheerSync',
  description: '영상 한 편으로 보는 응원단 칼군무 일치율, 박자, 대형 분석',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body className="font-sans antialiased">
        <TopNav />
        <main>{children}</main>
      </body>
    </html>
  );
}
