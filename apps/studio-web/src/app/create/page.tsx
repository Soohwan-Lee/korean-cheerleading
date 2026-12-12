export default function CreatePage() {
  return (
    <div className="mx-auto flex max-w-[900px] flex-col items-center px-6 pb-24 pt-32 text-center">
      <div className="eyebrow mb-4">COMING NEXT</div>
      <h1 className="text-[32px] font-extrabold tracking-tight">안무 만들기</h1>
      <p className="mt-4 max-w-md text-[15px] leading-relaxed text-muted">
        노래의 박자와 구간에 맞춰 8카운트 안무를 만드는 화면은 다음 단계에서 이어서 만듭니다. 지금은 영상 분석을 먼저 다듬고 있어요.
      </p>
      <div className="panel mt-10 grid w-full grid-cols-3 divide-x divide-line text-left">
        {[
          ['1', '노래 박자 분석', '비트·소절 자동 인식'],
          ['2', '8카운트 구성', '동작·대형 조합'],
          ['3', '분석으로 연결', '만든 안무를 기준 영상으로'],
        ].map(([n, t, d]) => (
          <div key={n} className="p-5">
            <div className="text-[12px] font-bold text-faint">0{n}</div>
            <div className="mt-2 text-[14px] font-bold">{t}</div>
            <div className="mt-1 text-[12.5px] text-muted">{d}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
