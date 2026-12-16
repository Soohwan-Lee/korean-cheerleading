'use client';

/**
 * Root client view for `/create/library` (motion-library snippet curation).
 *
 * Connects the curation state hook (`useLibraryCuration`) with global keyboard shortcuts
 * (including Korean layout equivalents), the move navigation rail (`ReviewSidebar`),
 * snippet grid (`SnippetCard`), and pose relabel overlay (`RelabelModal`).
 */

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ROUTINE_POSES } from '@kc/shared-domain';
import { ROUTINE_POSE_LABELS } from '@kc/gen';
import { REVIEW_FILTERS, findVerticalNeighbor, nextDigit } from '@/lib/create/review';
import { BuildMotionLibrary } from './BuildMotionLibrary';
import { RelabelModal } from './RelabelModal';
import { ReviewSidebar } from './ReviewSidebar';
import { SnippetCard } from './SnippetCard';
import { useLibraryCuration } from './useLibraryCuration';

/** Interactive snippet-curation workspace mounted at `/create/library`. */
export function LibraryReview() {
  const state = useLibraryCuration();
  const {
    load,
    curation,
    moveId,
    move,
    moveList,
    filter,
    setFilter,
    focusId,
    setFocusId,
    save,
    saveError,
    progress,
    visible,
    overall,
    approve,
    reject,
    clear,
    relabelTo,
    bulk,
    removeRule,
    undo,
    selectMove,
  } = state;

  const [relabel, setRelabel] = useState<{ buffer: string } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusId) return;
    gridRef.current?.querySelector<HTMLElement>(`[data-sid="${CSS.escape(focusId)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focusId]);

  // Keyboard triage shortcuts (English + Korean 2-beolsik keys so IME mode does not block review).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (relabel) {
        e.preventDefault();
        if (e.key === 'Escape') setRelabel(null);
        else if (e.key === 'Enter') {
          const n = Number(relabel.buffer);
          if (n >= 1 && n <= ROUTINE_POSES.length && focusId) relabelTo(focusId, ROUTINE_POSES[n - 1]);
          setRelabel(null);
        } else if (e.key === 'Backspace') setRelabel({ buffer: relabel.buffer.slice(0, -1) });
        else if (/^[0-9]$/.test(e.key)) {
          const r = nextDigit(relabel.buffer, e.key);
          if (r.commit !== null && focusId) {
            relabelTo(focusId, ROUTINE_POSES[r.commit - 1]);
            setRelabel(null);
          } else setRelabel({ buffer: r.buffer });
        }
        return;
      }

      const i = focusId ? visible.findIndex((s) => s.id === focusId) : -1;
      const go = (j: number) => {
        const s = visible[Math.min(visible.length - 1, Math.max(0, j))];
        if (s) setFocusId(s.id);
      };
      const key = e.key;
      if (key === 'ArrowRight') (e.preventDefault(), go(i + 1));
      else if (key === 'ArrowLeft') (e.preventDefault(), go(i - 1));
      else if (key === 'ArrowDown' || key === 'ArrowUp') {
        e.preventDefault();
        const rects = [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-sid]') ?? [])]
          .filter((el) => el.dataset.sid)
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { id: el.dataset.sid!, top: r.top, left: r.left };
          });
        const nextId = findVerticalNeighbor(rects, focusId, key === 'ArrowDown' ? 1 : -1);
        if (nextId) setFocusId(nextId);
      } else if (!focusId) return;
      else if (key === 'a' || key === 'A' || key === 'ㅁ') approve(focusId);
      else if (key === 'x' || key === 'X' || key === 'ㅌ') reject(focusId);
      else if (key === 'u' || key === 'U' || key === 'Backspace' || key === 'ㅕ') clear(focusId);
      else if (key === 'z' || key === 'Z' || key === 'ㅋ') undo();
      else if (key === 'b' || key === 'B' || key === 'ㅠ') {
        const s = visible[i];
        if (s) bulk(s);
      } else if (key === 'r' || key === 'R' || key === 'ㄱ') setRelabel({ buffer: '' });
      else if (/^[1-9]$/.test(key)) {
        const r = nextDigit('', key);
        if (r.commit !== null) relabelTo(focusId, ROUTINE_POSES[r.commit - 1]);
        else setRelabel({ buffer: r.buffer });
      } else if (key === '[' || key === ']') {
        const at = moveList.findIndex((m) => m.id === moveId);
        const next = moveList[at + (key === ']' ? 1 : -1)];
        if (next) selectMove(next.id);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [relabel, focusId, visible, approve, reject, clear, undo, bulk, relabelTo, moveList, moveId, selectMove, setFocusId]);

  if (load.status === 'loading') return <div className="mx-auto max-w-[1100px] px-5 py-16 text-muted">동작 조각을 불러오는 중…</div>;
  if (load.status === 'missing') {
    return (
      <div className="mx-auto max-w-[760px] px-5 py-16">
        <h1 className="text-[22px] font-bold tracking-[-0.02em]">동작 조각 검수</h1>
        <p className="mt-3 text-muted">{load.message}</p>
        <div className="mt-4">
          <BuildMotionLibrary command={load.command} onDone={() => window.location.reload()} />
        </div>
        <Link href="/create" className="mt-4 inline-block text-accent underline">안무 만들기로 돌아가기</Link>
      </div>
    );
  }
  if (load.status === 'error') {
    return (
      <div className="mx-auto max-w-[760px] px-5 py-16">
        <h1 className="text-[22px] font-bold tracking-[-0.02em]">동작 조각 검수</h1>
        <p className="mt-3 text-miss">{load.message}</p>
        <Link href="/create" className="mt-4 inline-block text-accent underline">안무 만들기로 돌아가기</Link>
      </div>
    );
  }

  const pose = move?.pose ?? null;
  const mp = move ? progress.get(move.id) : undefined;
  return (
    <div className="mx-auto max-w-[1680px] px-4 pb-10 pt-6 sm:px-5 lg:pb-24">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <Link href="/create" className="mb-2 inline-flex items-center gap-1 text-[13px] font-medium text-muted hover:text-fg">
            <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m10 3.5-4.5 4.5 4.5 4.5" />
            </svg>
            안무 만들기
          </Link>
          <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em]">동작 조각 검수</h1>
          <p className="mt-1.5 max-w-[760px] text-[14px] leading-relaxed text-muted">
            안무 만들기에 쓰는 실제 동작이 이름과 맞는지 확인해요. 맞으면 <b className="font-semibold text-perfect">승인</b>, 아니면 <b className="font-semibold text-miss">제외</b>하거나 맞는 동작으로 바꿔 주세요.
          </p>
          <p className="mt-1 text-[12.5px] text-faint">
            결과는 이 컴퓨터의 <code className="font-mono">motion-curation.json</code>에만 저장되고, 동작 라이브러리를 다시 만들 때 반영돼요.
          </p>
        </div>
        <div className="w-full sm:w-64" data-testid="review-progress">
          <div className="flex items-baseline justify-between text-[12.5px]">
            <span className="font-medium text-fg">검수 {overall.reviewedPct}%</span>
            <span className={save === 'error' ? 'text-miss' : 'text-faint'} role="status">
              {save === 'saving' && '저장 중…'}
              {save === 'saved' && '저장됨'}
              {save === 'error' && `저장 실패: ${saveError}`}
              {save === 'idle' && '자동 저장'}
            </span>
          </div>
          <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-hover" aria-hidden>
            <div className="h-full bg-perfect" style={{ width: `${overall.total ? (overall.approved / overall.total) * 100 : 0}%` }} />
            <div className="h-full bg-miss/50" style={{ width: `${overall.total ? (overall.rejected / overall.total) * 100 : 0}%` }} />
          </div>
          <div className="mt-1.5 text-[12px] tabular-nums text-muted">
            {overall.total}개 중 승인 {overall.approved} · 제외 {overall.rejected}
          </div>
        </div>
      </header>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-6">
        <ReviewSidebar
          moveList={moveList}
          moveId={moveId}
          progress={progress}
          rules={curation.rules}
          onSelectMove={selectMove}
          onRemoveRule={removeRule}
        />

        <section className="min-w-0 flex-1">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-[16px] font-semibold">{pose ? ROUTINE_POSE_LABELS[pose] : move?.label}</h2>
            {mp && (
              <span className="text-[12.5px] text-muted">
                승인 {mp.approved} · 제외 {mp.rejected} · 남음 {mp.total - mp.approved - mp.rejected} / {mp.total}
              </span>
            )}
            <div className="seg ml-auto" role="group" aria-label="보기">
              {REVIEW_FILTERS.map((f) => (
                <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          {visible.length === 0 ? (
            <div className="rounded-[4px] border border-dashed border-line2 bg-surface p-10 text-center text-muted">{filter === 'pending' ? '이 동작은 모두 검수했어요. 다른 동작을 골라 주세요.' : '해당하는 조각이 없어요.'}</div>
          ) : (
            <div ref={gridRef} className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(400px, 100%), 1fr))' }}>
              {move &&
                visible.map((s) => (
                  <SnippetCard
                    key={s.id}
                    snippet={s}
                    move={move}
                    curation={curation}
                    focused={s.id === focusId}
                    onFocus={setFocusId}
                    onApprove={approve}
                    onReject={reject}
                    onClear={clear}
                    onRelabel={relabelTo}
                    onBulk={bulk}
                  />
                ))}
            </div>
          )}
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 hidden border-t border-line bg-surface lg:block">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center gap-x-5 gap-y-1 px-5 py-2.5 text-[12px] text-muted">
          <span><kbd className="kbd">←</kbd> <kbd className="kbd">→</kbd> <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> 이동</span>
          <span><kbd className="kbd">A</kbd> 승인</span>
          <span><kbd className="kbd">X</kbd> 제외</span>
          <span><kbd className="kbd">1</kbd>~<kbd className="kbd">9</kbd> / <kbd className="kbd">R</kbd> 다른 동작으로 바꾸기</span>
          <span><kbd className="kbd">B</kbd> 이 멤버 전부 제외</span>
          <span><kbd className="kbd">U</kbd> 결정 취소</span>
          <span><kbd className="kbd">Z</kbd> 되돌리기</span>
          <span><kbd className="kbd">[</kbd> <kbd className="kbd">]</kbd> 이전/다음 동작</span>
        </div>
      </div>

      {relabel && (
        <RelabelModal
          buffer={relabel.buffer}
          onSelect={(p) => {
            if (focusId) relabelTo(focusId, p);
            setRelabel(null);
          }}
          onClose={() => setRelabel(null)}
        />
      )}
    </div>
  );
}
