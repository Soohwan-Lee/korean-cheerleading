import { AnalyzeLauncher } from '@/components/analyze/AnalyzePanel';
import { LibraryCard } from '@/components/LibraryCard';
import { LibraryGrid } from '@/components/LibraryGrid';
import { SheetShelf } from '@/components/SheetShelf';
import shelf from '@/components/shelf.module.css';
import { readLibrary, type LibraryEntry } from '@/lib/server/media';
import { digestOf } from '@/lib/server/sheet-digest';

export const dynamic = 'force-dynamic';

const DOCS = 'https://github.com/Soohwan-Lee/korean-cheerleading/blob/main/docs/rebuild/PLAN.md';

export default async function LibraryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [entries, query] = await Promise.all([readLibrary(), searchParams]);
  const onlyDemo = entries.length === 1 && entries[0].demo;
  const newest = [...entries].sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0));
  const digests = await Promise.all(newest.map(digestOf));
  // three shelves: videos with a count sheet (they open on the new analysis page), team videos, solo tutorials
  const withSheet = newest.flatMap((entry, i) => (digests[i] ? [{ entry, digest: digests[i] }] : []));
  const rest = newest.filter((_, i) => !digests[i]);
  const solo = rest.filter(isSolo);
  const team = rest.filter((entry) => !isSolo(entry));
  const row = (entry: LibraryEntry) => ({ id: entry.clipId, text: [entry.title, entry.school, entry.song, entry.clipId].filter(Boolean).join(' '), node: <LibraryCard entry={entry} /> });
  return (
    <div className="mx-auto max-w-[1240px] px-4 pb-20 pt-10 sm:px-10">
      <header className="mb-8">
        <h1 className="m-0 text-[34px] font-[800] leading-tight tracking-[-0.03em]">연습 영상</h1>
        <p className="mt-2 max-w-[62ch] text-[15px] text-muted">
          영상을 열면 8카운트마다 누가 자기 파트와 어긋났는지 보여줘요. 새 연습 영상을 올리면 분석해서 여기에 추가해요.
        </p>
      </header>

      <AnalyzeLauncher initialOpen={query.analyze === '1'} />

      {withSheet.length > 0 && (
        <section aria-labelledby="with-sheet">
          <div className={shelf.heading}>
            <h2 id="with-sheet">카운트 악보로 볼 수 있는 영상</h2>
            <p>색 띠 한 칸이 8카운트 하나예요. 초록은 잘 맞고, 노랑·주황·빨강으로 갈수록 많이 어긋나요.</p>
          </div>
          <SheetShelf items={withSheet} />
        </section>
      )}

      {withSheet.length > 0 && team.length > 0 && (
        <div className={shelf.heading}>
          <h2>다른 팀 영상</h2>
          <p>아직 카운트 악보가 없어서 예전 분석 화면으로 열려요. 팀 싱크는 멤버들이 얼마나 같은 동작을 했는지예요.</p>
        </div>
      )}
      <LibraryGrid
        label={onlyDemo ? '아직 내 영상이 없어요. 데모만 있어요' : `영상 ${team.length}개 · 최근 분석 순`}
        items={team.map(row)}
        extra={onlyDemo ? <HowTo /> : undefined}
      />

      {solo.length > 0 && (
        <section aria-labelledby="solo" className="mt-14">
          <div className={shelf.heading}>
            <h2 id="solo">기본 동작 튜토리얼</h2>
            <p>한 사람이 기본 동작을 보여 주는 영상이에요. 맞춰 볼 팀원이 없어서 팀 싱크 점수는 없어요.</p>
          </div>
          <LibraryGrid label={`영상 ${solo.length}개`} items={solo.map(row)} />
        </section>
      )}
      {!onlyDemo && (
        <p className="mt-12 border-t border-line pt-5 text-[12.5px] leading-relaxed text-faint">
          터미널에서 <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[12px] text-muted">uv run kc-analyze video &lt;video.mp4&gt;</code>로 분석해도 이 목록에 자동으로 추가돼요.{' '}
          <a href={DOCS} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">
            자세한 설명
          </a>
        </p>
      )}
    </div>
  );
}

/** One dancer on screen: a tutorial, not a squad video. */
function isSolo(entry: LibraryEntry): boolean {
  return entry.members !== null && entry.members <= 1;
}

function HowTo() {
  return (
    <section className="panel flex flex-col justify-between p-6">
      <div>
        <h2 className="text-[16px] font-semibold tracking-[-0.01em]">아직 분석된 영상이 없어요</h2>
        <ol className="mt-4 space-y-3.5 text-[13.5px] leading-relaxed text-muted">
          <Step n={1}>연습 영상(mp4)을 준비해요. 삼각대 연습 영상, 무대 촬영본, 유튜브에서 받은 클립 모두 괜찮아요.</Step>
          <Step n={2}>
            위의 <b className="font-semibold text-fg">영상 분석하기</b> 버튼을 눌러 영상을 올려요.
          </Step>
          <Step n={3}>분석이 끝나면 이 화면에 영상이 나타나요. 눌러서 열어 보세요.</Step>
        </ol>
      </div>
      <details className="mt-6 text-[12.5px] text-faint">
        <summary className="cursor-pointer font-medium text-muted">터미널로 분석하고 싶어요 (선택)</summary>
        <p className="mt-2 leading-relaxed">
          저장소 폴더에서 아래 명령을 실행하면 같은 결과가 이 목록에 자동으로 추가돼요.
          <code className="mt-2 block rounded-lg bg-subtle px-3 py-2 font-mono text-[12px] text-fg">uv run kc-analyze video &lt;video.mp4&gt;</code>
        </p>
      </details>
    </section>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-subtle text-[11px] font-semibold text-muted">{n}</span>
      <div>{children}</div>
    </li>
  );
}
