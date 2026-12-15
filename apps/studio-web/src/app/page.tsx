import { AnalyzeLauncher } from '@/components/analyze/AnalyzePanel';
import { FirstRunGuide } from '@/components/FirstRunGuide';
import { LibraryCard } from '@/components/LibraryCard';
import { LibraryGrid } from '@/components/LibraryGrid';
import { PageHeader } from '@/components/PageHeader';
import { readLibrary } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

const DOCS = 'https://github.com/Soohwan-Lee/korean-cheerleading/blob/main/docs/rebuild/PLAN.md';

export default async function LibraryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [entries, query] = await Promise.all([readLibrary(), searchParams]);
  const onlyDemo = entries.length === 1 && entries[0].demo;
  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-20 pt-8 sm:px-8 sm:pt-12">
      <PageHeader title="라이브러리" description="분석한 응원 영상이에요. 하나를 열면 팀이 얼마나 맞았는지(팀 싱크)와 연습할 곳을 보여줘요." />

      <AnalyzeLauncher initialOpen={query.analyze === '1'} />
      <FirstRunGuide />

      <LibraryGrid
        label={onlyDemo ? '내 영상 없음 · 데모만 있어요' : `영상 ${entries.length}개`}
        items={entries.map((entry) => ({ id: entry.clipId, text: [entry.title, entry.school, entry.song, entry.clipId].filter(Boolean).join(' '), node: <LibraryCard entry={entry} /> }))}
        extra={onlyDemo ? <HowTo /> : undefined}
      />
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
