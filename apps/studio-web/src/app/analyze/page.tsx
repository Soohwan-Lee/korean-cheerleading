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
        description={onlyDemo ? '아직 분석한 영상이 없어서 합성 데모만 있어요. 라이브러리에서 영상을 올리면 여기에 나타나요.' : '가장 최근에 분석한 영상이 맨 앞에 있어요.'}
      />
      <LibraryGrid
        label={`영상 ${entries.length}개 · 최근 분석 순`}
        items={entries.map((entry) => ({ id: entry.clipId, text: [entry.title, entry.school, entry.song, entry.clipId].filter(Boolean).join(' '), node: <LibraryCard entry={entry} /> }))}
      />
    </div>
  );
}
