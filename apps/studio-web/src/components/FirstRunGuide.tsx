'use client';

import { useEffect, useState } from 'react';

const KEY = 'kc-first-run-guide-v1';

const STEPS: { title: string; body: string }[] = [
  { title: '영상 올리기', body: '위의 "영상 분석하기"에서 연습 영상(mp4)을 올려요. 영상은 이 컴퓨터 밖으로 나가지 않아요.' },
  { title: '기다리기', body: '영상 길이의 2~4배쯤 걸려요. 다른 화면으로 가도 분석은 계속돼요.' },
  { title: '확인하기', body: '결과를 열어 재생해 보세요. 번호가 바뀐 사람이 있으면 "사람 번호 고치기"로 고치고, 솔로처럼 역할이 다른 사람은 "평가에서 빼기"를 눌러요.' },
  { title: '연습 카드 보내기', body: '오른쪽 멤버 목록에서 이름을 눌러 "연습 카드"를 열면, 그 사람이 연습할 3가지를 볼 수 있어요. 카톡용 글이나 PDF로 보내요.' },
];

/** "처음이에요?" 4-step guide on the library page. Dismissible; the choice is remembered in this browser only. */
export function FirstRunGuide() {
  const [shown, setShown] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      setShown(window.localStorage.getItem(KEY) !== 'done');
    } catch {
      setShown(true);
    }
  }, []);
  const set = (v: boolean) => {
    setShown(v);
    try {
      if (v) window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, 'done');
    } catch {
      /* private mode: just for this visit */
    }
  };
  if (shown === null) return null;
  if (!shown) {
    return (
      <div className="-mt-4 mb-8">
        <button type="button" className="text-[12.5px] font-medium text-accent hover:underline" onClick={() => set(true)} data-testid="guide-open">
          처음이에요? 사용 순서 보기
        </button>
      </div>
    );
  }
  return (
    <section className="panel mb-10 px-5 py-5 sm:px-6" data-testid="first-run-guide" aria-label="처음이에요? 사용 순서">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">영상 하나로 연습 카드까지, 4단계예요</h2>
          <p className="mt-0.5 text-[12.5px] text-faint">처음이라면 이 순서대로 해 보세요.</p>
        </div>
        <button type="button" className="btn btn-ghost !h-8 shrink-0 !px-2.5 !text-[12.5px]" onClick={() => set(false)} data-testid="guide-close">
          알겠어요, 닫기
        </button>
      </div>
      <ol className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-3">
            <span className="mt-px grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent-ink">{i + 1}</span>
            <div>
              <div className="text-[13.5px] font-semibold">{s.title}</div>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
