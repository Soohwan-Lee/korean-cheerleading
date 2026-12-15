import Link from 'next/link';
import { LibraryCard } from '@/components/LibraryCard';
import { LibraryGrid } from '@/components/LibraryGrid';
import { PageHeader } from '@/components/PageHeader';
import { readLibrary } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

/** `/analyze` without a clip: pick one (most recently analysed first) instead of silently opening the first item. */
export default async function AnalyzeIndex() {
  const entries = (await readLibrary()).sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0));
  const onlyDemo = entries.length === 1 && entries[0].demo;
  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-20 pt-8 sm:px-8 sm:pt-12">
      <PageHeader
        title="어떤 영상을 열까요?"
        description={onlyDemo ? '아직 분석한 영상이 없어서 합성 데모만 있어요. 새 영상을 분석하면 여기에 나타나요.' : '영상을 누르면 팀 싱크와 연습할 곳을 볼 수 있어요. 가장 최근에 분석한 영상이 맨 앞에 있어요.'}
        actions={
          <Link href="/?analyze=1" className={`btn ${onlyDemo ? 'btn-primary' : ''}`} data-testid="analyze-new">
            <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
              <path d="M8 3v10M3 8h10" />
            </svg>
            새 영상 분석하기
          </Link>
        }
      />
      <LibraryGrid
        label={`영상 ${entries.length}개 · 최근 분석 순`}
        items={entries.map((entry) => ({ id: entry.clipId, text: [entry.title, entry.school, entry.song, entry.clipId].filter(Boolean).join(' '), node: <LibraryCard entry={entry} /> }))}
      />
    </div>
  );
}
