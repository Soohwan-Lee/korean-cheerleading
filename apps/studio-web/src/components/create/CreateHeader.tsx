'use client';

/**
 * Top control bar for the `/create` page.
 *
 * Presents song selection and upload, member count and difficulty controls, the
 * advanced-settings toggle, export menu, and the primary regenerate action.
 */

import { MAX_MEMBERS, MIN_MEMBERS, type Difficulty } from '@kc/gen';
import type { SongInfo } from '@/lib/create/studio';
import { ExportMenu } from './CreateBar';

function Stepper({
  value,
  min,
  max,
  onChange,
  suffix,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  suffix: string;
}) {
  return (
    <div className="flex items-center">
      <button type="button" aria-label="줄이기" disabled={value <= min} onClick={() => onChange(value - 1)} className="btn-quiet icon !h-7 !w-7 text-[15px]">
        −
      </button>
      <span className="min-w-[38px] text-center text-[13px] font-[550] tabular-nums">
        {value}
        <span className="ml-0.5 text-[12px] font-normal text-muted">{suffix}</span>
      </span>
      <button type="button" aria-label="늘리기" disabled={value >= max} onClick={() => onChange(value + 1)} className="btn-quiet icon !h-7 !w-7 text-[15px]">
        +
      </button>
    </div>
  );
}

export interface CreateHeaderProps {
  songs: SongInfo[] | null;
  songId: string | null;
  onSelectSong: (songId: string) => void;
  hasAudioGrid: boolean;
  bpmText: string;
  barCount: number | null;
  estimated: boolean;
  viewOnly: boolean;
  onUploadClick: () => void;
  memberCount: number;
  onMemberCount: (count: number) => void;
  difficulty: Difficulty;
  onDifficulty: (difficulty: Difficulty) => void;
  advanced: boolean;
  onToggleAdvanced: () => void;
  hasRoutine: boolean;
  onExportSheet: () => void;
  onExportReference: () => void;
  onRegenerateAll: () => void;
}

/** Header toolbar rendered at the top of `/create`. */
export function CreateHeader({
  songs,
  songId,
  onSelectSong,
  hasAudioGrid,
  bpmText,
  barCount,
  estimated,
  viewOnly,
  onUploadClick,
  memberCount,
  onMemberCount,
  difficulty,
  onDifficulty,
  advanced,
  onToggleAdvanced,
  hasRoutine,
  onExportSheet,
  onExportReference,
  onRegenerateAll,
}: CreateHeaderProps) {
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line2 bg-surface px-3 py-2 sm:px-4" aria-label="안무 만들기 순서" data-testid="create-steps">
      <div className="flex min-w-0 items-center gap-1">
        {songs && songs.length > 0 ? (
          <label className="relative flex min-w-0 items-center">
            <span className="sr-only">노래 고르기</span>
            <select
              className="max-w-[260px] cursor-pointer appearance-none truncate rounded-[4px] bg-transparent py-1.5 pl-2 pr-7 text-[15px] font-[600] tracking-[-0.01em] text-fg outline-none transition-colors hover:bg-subtle focus-visible:ring-2 focus-visible:ring-accent [&>option]:bg-surface"
              value={songId ?? ''}
              onChange={(e) => onSelectSong(e.target.value)}
              aria-label="노래 고르기"
              data-testid="song-select"
            >
              {songs.map((s) => (
                <option key={s.songId} value={s.songId}>
                  {s.title}
                  {s.hasBeats ? '' : ' · 박자 분석 필요'}
                </option>
              ))}
            </select>
            <svg viewBox="0 0 16 16" className="pointer-events-none absolute right-2 size-3.5 text-faint" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m4 6 4 4 4-4" />
            </svg>
          </label>
        ) : (
          <span className="px-2 text-[13px] text-faint">{songs === null ? '불러오는 중…' : '노래가 아직 없어요'}</span>
        )}
        {hasAudioGrid && (
          <span className="hidden whitespace-nowrap text-[12px] tabular-nums text-faint sm:inline">
            {bpmText}
            {barCount !== null ? ` · 8카운트 ${barCount}개` : ''}
            {estimated ? ' · 임시 박자' : ''}
          </span>
        )}
        {!viewOnly && (
          <button type="button" className="btn-quiet ml-1" onClick={onUploadClick} title="mp3 같은 음악 파일을 올리면 박자와 8카운트를 찾아 줘요">
            <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
              <path d="M8 3v10M3 8h10" />
            </svg>
            노래 올리기
          </button>
        )}
      </div>

      {!viewOnly && (
        <div className="flex items-center gap-3 border-line2 lg:border-l lg:pl-4">
          <span className="text-[12px] text-faint">인원</span>
          <Stepper value={memberCount} min={MIN_MEMBERS} max={MAX_MEMBERS} onChange={onMemberCount} suffix="명" />
          <div className="flex items-center" role="group" aria-label="난이도" title="입문은 기본 자세 위주, 숙련은 빠른 전환과 어려운 동작이 섞여요">
            {(['beginner', 'advanced'] as const).map((d) => (
              <button key={d} type="button" className="btn-quiet" onClick={() => onDifficulty(d)} aria-pressed={difficulty === d}>
                {d === 'beginner' ? '입문' : '숙련'}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="ml-auto flex items-center gap-1">
        {!viewOnly && (
          <button type="button" className="btn-quiet" aria-expanded={advanced} onClick={onToggleAdvanced} data-testid="advanced-toggle">
            설정
            <svg viewBox="0 0 16 16" className={`size-3 transition-transform ${advanced ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m4 6 4 4 4-4" />
            </svg>
          </button>
        )}
        <ExportMenu disabled={!hasRoutine} onSheet={onExportSheet} onReference={onExportReference} />
        {!viewOnly && (
          <button type="button" className="btn btn-primary ml-1 !h-8 !rounded-[4px] !px-3.5 !text-[13px]" disabled={!hasRoutine} onClick={onRegenerateAll} title="같은 노래·인원으로 다른 안무를 만들어요. 고정한 8카운트와 잠근 칸은 그대로예요." data-testid="make">
            {hasRoutine ? '다른 안무 만들기' : '안무 만들기'}
          </button>
        )}
      </div>
      {viewOnly && (
        <p className="w-full px-2 text-[12px] leading-relaxed text-faint" data-testid="view-only-note">
          폰에서는 보기 전용이에요. 재생하고 8카운트별 동작을 보고, 표를 받을 수 있어요. 고치거나 새로 만드는 건 큰 화면에서 해 주세요.
        </p>
      )}
    </header>
  );
}
