'use client';

/**
 * Collapsible advanced settings drawer for the `/create` page.
 *
 * Groups secondary controls (sync tightness, level moves, deterministic seed, count-1
 * phase shift, stage overlays, and motion-library diagnostics) beneath the header bar.
 */

import Link from 'next/link';
import type { PhrasePlan, Realization } from '@kc/gen';
import { LOOSENESS_LABEL, type Looseness, type MotionLibState } from '@/lib/create/studio';
import { Setting } from './CreateBar';

export interface AdvancedSettingsProps {
  looseness: Looseness;
  onLooseness: (looseness: Looseness) => void;
  allowLevel: boolean;
  onToggleAllowLevel: () => void;
  seedInput: string;
  onSeedInput: (value: string) => void;
  onApplySeed: () => void;
  hasAudioGrid: boolean;
  estimated: boolean;
  bpmText: string;
  savingOffset: boolean;
  onShiftCountOne: (delta: number) => void;
  skeleton: boolean;
  onToggleSkeleton: () => void;
  numbers: boolean;
  onToggleNumbers: () => void;
  topView: boolean;
  onToggleTopView: () => void;
  motion: MotionLibState;
  plan: PhrasePlan | null;
  realization: Realization | null;
}

/** Expandable settings grid toggled from the "설정" button in `CreateHeader`. */
export function AdvancedSettings({
  looseness,
  onLooseness,
  allowLevel,
  onToggleAllowLevel,
  seedInput,
  onSeedInput,
  onApplySeed,
  hasAudioGrid,
  estimated,
  bpmText,
  savingOffset,
  onShiftCountOne,
  skeleton,
  onToggleSkeleton,
  numbers,
  onToggleNumbers,
  topView,
  onToggleTopView,
  motion,
  plan,
  realization,
}: AdvancedSettingsProps) {
  return (
    <section className="grid gap-x-10 gap-y-5 border-b border-line2 bg-surface px-5 py-4 md:grid-cols-2 xl:grid-cols-3" aria-label="설정" data-testid="advanced">
      <Setting title="동작 맞춤" hint="같은 동작을 하는 사람들이 얼마나 똑같이 움직일지예요. 칼군무는 같은 실제 동작을 함께 써요.">
        <div className="flex items-center" role="group" aria-label="동작 맞춤">
          {(['tight', 'mid', 'loose'] as const).map((d) => (
            <button key={d} type="button" className="btn-quiet" onClick={() => onLooseness(d)} aria-pressed={looseness === d}>
              {LOOSENESS_LABEL[d]}
            </button>
          ))}
        </div>
      </Setting>
      <Setting title="레벨 동작" hint="무릎 꿇기·웅크리기·다리 들기가 들어간 실제 동작도 써요.">
        <button type="button" role="switch" aria-checked={allowLevel} onClick={onToggleAllowLevel} className="flex items-center gap-2.5 text-[13px] text-fg">
          <span className="switch" aria-hidden />
          {allowLevel ? '쓰는 중' : '안 써요'}
        </button>
      </Setting>
      <Setting title="안무 번호" hint="같은 번호와 설정이면 같은 안무가 나와요. 잠근 칸과 고정한 8카운트는 그대로 둬요.">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onApplySeed();
          }}
        >
          <input value={seedInput} onChange={(e) => onSeedInput(e.target.value)} className="field !h-8 w-[120px] !rounded-[4px] !text-[13px] tabular-nums" aria-label="안무 번호" />
          <button type="submit" className="btn-quiet">
            이 번호로 다시 만들기
          </button>
        </form>
      </Setting>
      <Setting title="1카운트 위치" hint="들리는 ‘하나’가 화면의 1과 다르면 한 박씩 옮겨요. 저장되고 안무가 새 박자에 맞춰 다시 만들어져요.">
        <div className="flex items-center">
          <button type="button" className="btn-quiet icon" disabled={!hasAudioGrid || estimated || savingOffset} onClick={() => onShiftCountOne(-1)} aria-label="1카운트를 한 박 앞으로">
            ‹
          </button>
          <span className="px-1 text-[12.5px] text-muted">한 박씩</span>
          <button type="button" className="btn-quiet icon" disabled={!hasAudioGrid || estimated || savingOffset} onClick={() => onShiftCountOne(1)} aria-label="1카운트를 한 박 뒤로">
            ›
          </button>
        </div>
        {hasAudioGrid && (
          <span className="flex items-center gap-1.5 text-[12px] text-muted" title={estimated ? '브라우저에서 간단히 추정한 박자예요. 정확한 분석은 박자 분석을 실행하세요.' : 'beat-this 박자 분석 결과(beats.json)'}>
            <span className={`size-1.5 rounded-full ${estimated ? 'bg-warn' : 'bg-perfect'}`} />
            {estimated ? '임시 추정 박자' : `분석 박자 · ${bpmText}`}
          </span>
        )}
      </Setting>
      <Setting title="무대에 함께 보기" hint="관절 선(COCO-17)이나 멤버 번호를 겹쳐 봐요.">
        <button type="button" className="btn-quiet" aria-pressed={skeleton} onClick={onToggleSkeleton}>
          관절 선
        </button>
        <button type="button" className="btn-quiet" aria-pressed={numbers} onClick={onToggleNumbers}>
          멤버 번호
        </button>
        <button type="button" className="btn-quiet" aria-pressed={topView} onClick={onToggleTopView}>
          대형도
        </button>
      </Setting>
      <Setting title="사용한 동작 데이터" hint="동작은 분석한 영상 속 실제 사람의 움직임으로 그려요.">
        {motion.status === 'ready' ? (
          <>
            <span
              className="flex items-center gap-1.5 text-[12px] text-muted"
              title={
                motion.provisional
                  ? `임시 모션 라이브러리: 분석된 영상 ${motion.library.sources.length}개에서 박자마다 잘라 모은 실제 사람 동작이에요. 자동 라벨이라 틀린 동작이 섞였을 수 있어요.`
                  : `분석기가 만든 모션 라이브러리(영상 ${motion.library.sources.length}개)`
              }
            >
              <span className={`size-1.5 rounded-full ${motion.provisional ? 'bg-warn' : 'bg-perfect'}`} />
              {motion.provisional ? '임시 라이브러리' : '모션 라이브러리'} · 영상 {motion.library.sources.length}개
            </span>
            {plan && realization && (
              <span
                className="text-[12px] tabular-nums text-muted"
                title={`영상 속 사람이 실제로 춘 8카운트/4카운트 구절을 그대로 이어 붙였어요. 칸 기준 ${Math.round((100 * realization.stats.phraseCounts) / Math.max(1, realization.stats.counts))}%가 실제 구절이고, 나머지는 자세별 동작이에요.`}
              >
                · 실제 구절 {plan.stats.phrase8Bars + plan.stats.phrase4Bars}/{plan.stats.bars}
              </span>
            )}
            {realization && realization.stats.substituted > 0 && (
              <span className="text-[12px] text-warn" title="라이브러리에 그 자세(또는 좌우 반전)가 없어 가장 가까운 동작으로 대신 보여준 칸이에요.">
                · 대체 동작 {realization.stats.substituted}칸
              </span>
            )}
            <Link href="/create/library" className="btn-quiet" title="영상 속 동작 조각을 보고 틀린 것을 제외하거나 바로잡아요 (검수 결과는 이 컴퓨터에만 저장돼요)">
              동작 검수하기{motion.curated ? ' ✓' : ''} ›
            </Link>
          </>
        ) : (
          <span className="text-[12.5px] text-faint">{motion.status === 'loading' ? '불러오는 중…' : '아직 없어요'}</span>
        )}
      </Setting>
    </section>
  );
}
