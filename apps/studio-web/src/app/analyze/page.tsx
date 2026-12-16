import { readFile } from 'node:fs/promises';
import path from 'node:path';
import Link from 'next/link';
import { parseKcSheetV1 } from '@kc/shared-domain';
import { LibraryCard } from '@/components/LibraryCard';
import { LibraryGrid } from '@/components/LibraryGrid';
import { PageHeader } from '@/components/PageHeader';
import { SheetShelf } from '@/components/SheetShelf';
import { clipDir, readLibrary, type LibraryEntry } from '@/lib/server/media';
import { sheetDigest, type SheetDigest } from '@/lib/sheet/digest';
import shelf from '@/components/shelf.module.css';

export const dynamic = 'force-dynamic';

/** The sheet's one-glance summary, or null when it is missing or does not parse (the video then stays in the list). */
async function digestOf(entry: LibraryEntry): Promise<SheetDigest | null> {
  if (!entry.sheet) return null;
  try {
    return sheetDigest(parseKcSheetV1(JSON.parse(await readFile(path.join(clipDir(entry.clipId), 'sheet.json'), 'utf8'))));
  } catch {
    return null;
  }
}

/** `/analyze` without a clip: pick one (most recently analysed first) instead of silently opening the first item. */
export default async function AnalyzeIndex() {
  const entries = (await readLibrary()).sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0));
  const onlyDemo = entries.length === 1 && entries[0].demo;
  const digests = await Promise.all(entries.map(digestOf));
  const withSheet = entries.flatMap((entry, i) => (digests[i] ? [{ entry, digest: digests[i] }] : []));
  const rest = entries.filter((_, i) => !digests[i]);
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
      {withSheet.length > 0 && (
        <section aria-labelledby="with-sheet">
          <div className={shelf.heading}>
            <h2 id="with-sheet">카운트 악보로 볼 수 있는 영상</h2>
            <p>색 띠 한 칸이 8카운트 하나예요. 초록은 잘 맞고, 노랑·주황·빨강으로 갈수록 많이 어긋나요.</p>
          </div>
          <SheetShelf items={withSheet} />
        </section>
      )}
      {withSheet.length > 0 && rest.length > 0 && (
        <div className={shelf.heading}>
          <h2>다른 영상</h2>
          <p>아직 카운트 악보가 없어서 예전 분석 화면으로 열려요.</p>
        </div>
      )}
      <LibraryGrid
        label={`영상 ${rest.length}개 · 최근 분석 순`}
        items={rest.map((entry) => ({ id: entry.clipId, text: [entry.title, entry.school, entry.song, entry.clipId].filter(Boolean).join(' '), node: <LibraryCard entry={entry} /> }))}
      />
    </div>
  );
}
