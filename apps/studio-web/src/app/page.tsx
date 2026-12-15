import { AnalyzeLauncher } from '@/components/analyze/AnalyzePanel';
import { FirstRunGuide } from '@/components/FirstRunGuide';
import { LibraryCard } from '@/components/LibraryCard';
import { LibraryGrid } from '@/components/LibraryGrid';
import { readLibrary } from '@/lib/server/media';

export const dynamic = 'force-dynamic';

const DOCS = 'https://github.com/Soohwan-Lee/korean-cheerleading/blob/main/docs/rebuild/PLAN.md';

export default async function LibraryPage() {
  const entries = await readLibrary();
  const onlyDemo = entries.length === 1 && entries[0].demo;
  return (
    <div className="mx-auto max-w-[1680px] px-6 pb-16 pt-10">
      <div className="mb-8 flex items-end justify-between gap-6">
        <div>
          <div className="eyebrow mb-2">LIBRARY</div>
          <h1 className="text-[28px] font-extrabold tracking-tight">라이브러리</h1>
          <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-muted">분석이 끝난 영상을 열면 실제 영상 위에 스켈레톤, 판정, 박자 그리드가 겹쳐 보입니다.</p>
        </div>
        <div className="hidden text-right text-[12px] text-faint md:block">{onlyDemo ? '내 영상 없음 · 데모만 표시' : `${entries.length}개 영상`}</div>
      </div>

      <FirstRunGuide />
      <AnalyzeLauncher />

      <LibraryGrid
        items={entries.map((entry) => ({ id: entry.clipId, text: [entry.title, entry.school, entry.song, entry.clipId].filter(Boolean).join(' '), node: <LibraryCard entry={entry} /> }))}
        extra={onlyDemo ? <HowTo /> : undefined}
      />
      {!onlyDemo && (
        <p className="mt-10 text-[12.5px] text-faint">
          터미널에서 <code className="rounded bg-hover px-1.5 py-0.5 font-mono text-[12px] text-muted">uv run kc-analyze video &lt;video.mp4&gt;</code>로 분석해도 이 목록에 자동으로 추가돼요.{' '}
          <a href={DOCS} target="_blank" rel="noreferrer" className="text-accent hover:underline">자세한 설명</a>
        </p>
      )}
    </div>
  );
}

function HowTo() {
  return (
    <section className="panel flex flex-col justify-between p-6">
      <div>
        <div className="eyebrow mb-3">내 영상 분석하기</div>
        <h2 className="text-[18px] font-bold tracking-tight">아직 분석된 영상이 없어요</h2>
        <ol className="mt-5 space-y-4 text-[13.5px] leading-relaxed text-muted">
          <Step n={1}>연습 영상(mp4)을 준비해요. 삼각대 연습 영상, 무대 촬영본, 유튜브에서 받은 클립 모두 괜찮아요.</Step>
          <Step n={2}>
            위의 <b className="text-fg">영상 분석하기</b> 버튼을 눌러 영상을 올려요.
          </Step>
          <Step n={3}>분석이 끝나면 이 화면에 영상이 나타나요. 눌러서 열어 보세요.</Step>
        </ol>
      </div>
      <details className="mt-6 text-[12.5px] text-faint">
        <summary className="cursor-pointer font-semibold text-muted">터미널로 분석하고 싶어요 (선택)</summary>
        <p className="mt-2 leading-relaxed">
          저장소 폴더에서 아래 명령을 실행하면 같은 결과가 이 목록에 자동으로 추가돼요.
          <code className="mt-2 block rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[12px] text-accent-ink">uv run kc-analyze video &lt;video.mp4&gt;</code>
        </p>
      </details>
    </section>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-bold text-accent-ink">{n}</span>
      <div>{children}</div>
    </li>
  );
}
