import { AnalyzeLauncher } from '@/components/analyze/AnalyzePanel';
import { LibraryCard } from '@/components/LibraryCard';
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

      <AnalyzeLauncher />

      <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-5">
        {entries.map((entry) => (
          <LibraryCard key={entry.clipId} entry={entry} />
        ))}
        {onlyDemo && <HowTo />}
      </div>
      {!onlyDemo && (
        <p className="mt-10 text-[12.5px] text-faint">
          위의 <b className="text-muted">영상 분석하기</b> 대신 터미널에서 <code className="rounded bg-white/6 px-1.5 py-0.5 font-mono text-[12px] text-muted">uv run kc-analyze video &lt;video.mp4&gt;</code> (분석 CLI)로 분석해도 이 목록에 자동으로 추가됩니다.{' '}
          <a href={DOCS} target="_blank" rel="noreferrer" className="text-accent hover:underline">문서</a>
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
        <h2 className="text-[18px] font-bold tracking-tight">아직 분석된 영상이 없습니다</h2>
        <ol className="mt-5 space-y-4 text-[13.5px] leading-relaxed text-muted">
          <Step n={1}>연습 영상(mp4)을 준비합니다. 삼각대 연습 영상, 무대 촬영본, 유튜브 클립 모두 가능합니다.</Step>
          <Step n={2}>
            위의 <b className="text-fg">영상 분석하기</b> 버튼으로 영상을 올립니다. 터미널을 쓰려면 <b className="text-fg">분석 CLI</b>로도 됩니다.
            <code className="mt-2 block rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[12.5px] text-[#c9ccff]">uv run kc-analyze video &lt;video.mp4&gt;</code>
          </Step>
          <Step n={3}>
            결과는 <code className="font-mono text-[12.5px] text-fg">~/Desktop/KC-local/library/</code> 에 저장되고 이 화면에 자동으로 나타납니다.
          </Step>
        </ol>
      </div>
      <a href={DOCS} target="_blank" rel="noreferrer" className="mt-6 inline-flex w-fit items-center gap-1.5 text-[13px] font-semibold text-accent hover:underline">
        분석 CLI 문서 보기 <span aria-hidden>↗</span>
      </a>
    </section>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-bold text-[#c9ccff]">{n}</span>
      <div>{children}</div>
    </li>
  );
}
