import { LibraryCard } from '@/components/LibraryCard';
import { LibraryGrid } from '@/components/LibraryGrid';
import { readLibrary } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

/** `/analyze` without a clip: pick one (most recently analysed first) instead of silently opening the first item. */
export default async function AnalyzeIndex() {
  const entries = (await readLibrary()).sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0));
  const onlyDemo = entries.length === 1 && entries[0].demo;
  return (
    <div className="mx-auto max-w-[1680px] px-4 pb-16 pt-8 sm:px-6 sm:pt-10">
      <div className="eyebrow mb-2">분석</div>
      <h1 className="text-[26px] font-extrabold tracking-tight">어떤 영상을 열까요?</h1>
      <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-muted">
        {onlyDemo ? '아직 분석한 영상이 없어서 합성 데모만 있어요. 라이브러리에서 영상을 올리면 여기에 나타나요.' : '가장 최근에 분석한 영상이 맨 앞에 있어요.'}
      </p>
      <div className="mt-6">
        <LibraryGrid
          items={entries.map((entry) => ({ id: entry.clipId, text: [entry.title, entry.school, entry.song, entry.clipId].filter(Boolean).join(' '), node: <LibraryCard entry={entry} /> }))}
        />
      </div>
    </div>
  );
}
