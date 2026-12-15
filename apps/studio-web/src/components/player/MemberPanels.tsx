'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import type { IdsV1, Member } from '@kc/shared-domain';
import { memberName } from '@/lib/analysis/ids';
import { worstMoments } from '@/lib/analysis/drill';
import { formatBarCount } from '@/lib/analysis/format';
import { memberStats, type AnalysisModel } from '@/lib/analysis/model';
import { GRADE_COLORS, scoreColor } from '@/lib/overlay/grades';

export function EyeIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.8 10S4.7 4.6 10 4.6 18.2 10 18.2 10 15.3 15.4 10 15.4 1.8 10 1.8 10Z" />
      <circle cx="10" cy="10" r="2.4" fill={on ? 'currentColor' : 'none'} />
    </svg>
  );
}

/** Small tag for members the user left out of the grading (different role). */
export function RoleTag({ applied }: { applied: boolean }) {
  return (
    <span className="shrink-0 rounded bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-muted" title={applied ? '역할이 달라 평가에서 뺐어요' : '평가에서 빼는 중이에요 (점수 다시 계산 중)'} data-testid="role-tag">
      역할 제외
    </span>
  );
}

interface ListProps {
  model: AnalysisModel;
  ids: IdsV1;
  /** members left out of the grading -> whether analysis.json already reflects it */
  exempt: Map<string, boolean>;
  wi: number;
  sortByScore: boolean;
  onSortChange: (v: boolean) => void;
  focusId: string | null;
  onFocus: (id: string | null) => void;
  onOpen: (id: string) => void;
  /** link to the member's practice card; absent = no link */
  practiceHref?: (id: string) => string;
}

/** Slot order by default (left -> right on stage); score ordering is opt-in so newcomers are not ranked in public. */
export function MemberList({ model, ids, exempt, wi, sortByScore, onSortChange, focusId, onFocus, onOpen, practiceHref }: ListProps) {
  const rows = model.members.map((m) => {
    const series = model.liveMember.get(m.id);
    const v = wi >= 0 && series ? series[Math.min(wi, series.length - 1)] : Number.NaN;
    return { member: m, score: Number.isNaN(v) ? null : v };
  });
  const ordered = sortByScore ? [...rows].sort((a, b) => (b.score ?? -1) - (a.score ?? -1)) : [...rows].sort((a, b) => a.member.slotOrder - b.member.slotOrder);
  return (
    <section className="side-section scroll-mt-4" id="member-list">
      <div className="mb-1 flex items-center justify-between gap-3">
        <div className="side-title">멤버별 보기</div>
        <button type="button" className="chip !h-6 !px-2 !text-[11.5px]" data-on={sortByScore} onClick={() => onSortChange(!sortByScore)}>
          {sortByScore ? '점수순' : '무대 위치순'}
        </button>
      </div>
      <p className="mb-2.5 text-[12px] leading-snug text-faint">이름을 누르면 자세히, &quot;연습 카드&quot;는 보낼 수 있는 카드예요</p>
      <ul className="-mx-2 space-y-px">
        {ordered.map(({ member, score: rawScore }) => {
          const tagged = exempt.has(member.id);
          const greyed = exempt.get(member.id) === true;
          const score = greyed ? null : rawScore;
          return (
          <li key={member.id} data-member={member.id} data-exempt={tagged ? '1' : '0'}>
            <div className={`group flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-subtle ${focusId === member.id ? '!bg-accent-soft' : ''} ${greyed ? 'opacity-55' : ''}`}>
              <button type="button" onClick={() => onOpen(member.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: member.color }} />
                <span className="w-16 shrink-0 truncate text-[13px] font-medium">{memberName(member, ids)}</span>
                {tagged && <RoleTag applied={greyed} />}
                <span className="relative h-1 flex-1 overflow-hidden rounded-full bg-hover">
                  <span className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-200" style={{ width: `${score ?? 0}%`, background: scoreColor(score) }} />
                </span>
                <span className="w-9 shrink-0 text-right text-[13px] font-semibold tabular-nums" style={{ color: score === null ? '#8b8b96' : scoreColor(score) }}>
                  {score === null ? '–' : score.toFixed(0)}
                </span>
              </button>
              {practiceHref && !tagged && (
                <Link href={practiceHref(member.id)} className="shrink-0 rounded-md px-1.5 py-1 text-[12px] font-medium text-accent hover:bg-accent-soft" data-testid="member-practice-link">
                  연습 카드
                </Link>
              )}
              <button type="button" title="이 멤버만 강조" onClick={() => onFocus(focusId === member.id ? null : member.id)} className={`grid size-6 place-items-center rounded-md text-faint transition-colors hover:text-fg ${focusId === member.id ? '!text-accent' : ''}`}>
                <EyeIcon on={focusId === member.id} />
              </button>
            </div>
          </li>
          );
        })}
      </ul>
    </section>
  );
}

function Sparkline({ model, member, t, onSeek }: { model: AnalysisModel; member: Member; t: number; onSeek: (t: number) => void }) {
  const W = 360;
  const H = 64;
  const dur = model.analysis.source.duration;
  const lo = model.scoreFloor;
  const pts = model.windows.map((w) => ({ x: (w.t0 / dur) * W, v: w.members[member.id]?.total ?? null }));
  let d = '';
  let pen = false;
  for (const p of pts) {
    if (p.v === null) {
      pen = false;
      continue;
    }
    const y = H - 4 - (Math.max(lo, Math.min(100, p.v)) - lo) / (100 - lo) * (H - 8);
    d += `${pen ? 'L' : 'M'}${p.x.toFixed(1)} ${y.toFixed(1)} `;
    pen = true;
  }
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full cursor-pointer"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(((e.clientX - r.left) / r.width) * dur);
      }}
    >
      {[90, 75].filter((v) => v > lo + 4).map((v) => {
        const y = H - 4 - ((v - lo) / (100 - lo)) * (H - 8);
        return <line key={v} x1={0} x2={W} y1={y} y2={y} stroke="rgba(17,17,19,0.12)" strokeDasharray="3 4" />;
      })}
      <path d={d} fill="none" stroke={member.color} strokeWidth={1.6} strokeLinejoin="round" />
      <line x1={(t / dur) * W} x2={(t / dur) * W} y1={0} y2={H} stroke="#17171a" strokeWidth={1.25} />
    </svg>
  );
}

interface DrawerProps {
  model: AnalysisModel;
  ids: IdsV1;
  exempt: Map<string, boolean>;
  memberId: string;
  time: number;
  focusId: string | null;
  onFocus: (id: string | null) => void;
  onSeek: (t: number) => void;
  onClose: () => void;
  /** page of this member's practice card (`/analyze/<clip>/member/<id>`, with the reference when one is active) */
  practiceHref?: string;
}

export function MemberDrawer({ model, ids, exempt, memberId, time, focusId, onFocus, onSeek, onClose, practiceHref }: DrawerProps) {
  const member = model.memberById.get(memberId);
  const stats = useMemo(() => memberStats(model, memberId), [model, memberId]);
  const cards = useMemo(() => worstMoments(model, memberId, 3), [model, memberId]);
  if (!member) return null;
  const rank = model.analysis.summary.members[memberId]?.rank;
  const metric = (label: string, v: number | null) => (
    <div className="rounded-lg border border-line px-3 py-2.5">
      <div className="text-[12px] text-faint">{label}</div>
      <div className="mt-0.5 text-[18px] font-semibold tabular-nums" style={{ color: v === null ? undefined : scoreColor(v) }}>{v === null ? '–' : v.toFixed(0)}</div>
    </div>
  );
  return (
    <aside className="animate-slide-in fixed inset-y-3 right-3 z-50 flex w-[min(400px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-pop)]" data-drawer>
      <div className="flex items-start justify-between gap-3 p-5 pb-3">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-full text-[14px] font-semibold text-white" style={{ background: member.color }}>{member.label}</span>
          <div>
            <div className="flex items-center gap-2 text-[16px] font-semibold tracking-[-0.01em]">
              {memberName(member, ids)}
              {exempt.has(memberId) && <RoleTag applied={exempt.get(memberId) === true} />}
            </div>
            <div className="text-[12px] text-muted">{member.role ? `역할 ${member.role}` : '멤버'}{rank ? ` · 팀 내 ${rank}위` : ''}</div>
          </div>
        </div>
        <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg" aria-label="닫기">
          <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
            <path d="m4 4 8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-6">
        <div>
          <div className="flex items-end justify-between">
            <div className="text-[44px] font-bold leading-none tracking-[-0.035em] tabular-nums" style={{ color: stats.total === null ? undefined : scoreColor(stats.total) }}>
              {stats.total === null ? '–' : stats.total.toFixed(1)}<span className="ml-0.5 text-[18px] font-semibold">%</span>
            </div>
            <button type="button" className="chip" data-on={focusId === memberId} onClick={() => onFocus(focusId === memberId ? null : memberId)}>
              <EyeIcon on={focusId === memberId} /> 영상에서 강조
            </button>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {metric('팔', stats.arm)}
            {metric('다리', stats.leg)}
            {metric('박자', stats.timing)}
          </div>
        </div>
        <div>
          <div className="label mb-2">시간에 따른 점수</div>
          <div className="rounded-lg border border-line p-2"><Sparkline model={model} member={member} t={time} onSeek={onSeek} /></div>
          <div className="mt-2 flex gap-3 text-[11.5px] text-muted">
            {(['PERFECT', 'GREAT', 'GOOD', 'MISS'] as const).map((g) => (
              <span key={g} className="flex items-center gap-1"><span className="size-1.5 rounded-full" style={{ background: GRADE_COLORS[g] }} />{stats.grades[g]}</span>
            ))}
          </div>
        </div>
        {practiceHref && !exempt.has(memberId) && (
          <Link href={practiceHref} className="btn btn-primary w-full" data-testid="open-practice-card">
            연습 카드 열기 · 반복 영상과 인쇄용 카드
          </Link>
        )}
        <div>
          <div className="label mb-1">연습 포인트 · 가장 아쉬웠던 순간</div>
          <div className="-mx-2.5 divide-y divide-line">
            {cards.length === 0 && <div className="text-[13px] text-faint">판정된 구간이 없습니다</div>}
            {cards.map((c) => (
              <button key={c.t} type="button" onClick={() => onSeek(Math.max(0, c.t - 0.5))} className="row-btn !px-2.5 !py-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[13.5px] font-medium">{c.where}</span>
                  <span className="text-[12.5px] font-semibold tabular-nums" style={{ color: scoreColor(c.total) }}>{c.total.toFixed(0)}점</span>
                </div>
                <div className="mt-1 text-[12.5px] leading-snug text-muted">{c.detail}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}

export function PracticePoints({
  model,
  ids,
  points,
  onSeek,
  big,
}: {
  model: AnalysisModel;
  ids: IdsV1;
  points: { t: number; bar: number; count: number; total: number; memberId: string | null; detail?: string }[];
  onSeek: (t: number) => void;
  big?: boolean;
}) {
  return (
    <section className="side-section">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <div className="side-title">연습 포인트</div>
        <div className="text-[12px] text-faint">눌러서 해당 구간으로 이동</div>
      </div>
      <div className="-mx-2.5 divide-y divide-line">
        {points.length === 0 && <div className="py-3 text-center text-[12.5px] text-faint">판정된 구간이 없습니다</div>}
        {points.map((p) => {
          const m = p.memberId ? model.memberById.get(p.memberId) : null;
          return (
            <button key={p.t} type="button" onClick={() => onSeek(Math.max(0, p.t - 0.5))} className="row-btn !px-2.5 !py-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className={`font-medium ${big ? 'text-[16px]' : 'text-[13.5px]'}`}>{formatBarCount(p.bar, p.count)}</span>
                <span className="text-[12.5px] font-semibold tabular-nums" style={{ color: scoreColor(p.total) }}>{p.total.toFixed(0)}점</span>
              </div>
              {(m || p.detail) && (
                <div className={`mt-1 flex items-center gap-1.5 leading-snug text-muted ${big ? 'text-[14px]' : 'text-[12.5px]'}`}>
                  {m && <span className="size-2 shrink-0 rounded-full" style={{ background: m.color }} />}
                  <span className="truncate">{[m ? memberName(m, ids) : null, p.detail].filter(Boolean).join(' · ')}</span>
                </div>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
