'use client';

/**
 * Root client view for `/create` (choreography generation studio).
 *
 * Composes song/beat loading (`useCreateMedia`), routine generation and editing
 * (`useRoutineEditor`), audio playback (`useAudioClock` + `useMetronome`), and the
 * studio panels (`CreateHeader`, `AdvancedSettings`, `StagePanel`, `PhraseStrip`,
 * `Timeline`, and `Inspector`).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { BAR_COUNTS } from '@kc/shared-domain';
import { exportSongSheet, routineToReferenceAnalysis } from '@kc/gen';
import { useMetronome } from '@/components/player/useMetronome';
import { lockedCountTotal } from '@/lib/create/edit';
import { sourceText } from '@/lib/create/phrases';
import {
  downloadTextFile,
  nextSeekTarget,
  stageStatusMessage,
  type Looseness,
} from '@/lib/create/studio';
import { useAudioClock } from '@/lib/create/useAudioClock';
import { AdvancedSettings } from './AdvancedSettings';
import { BeatsJob } from './BeatsJob';
import { CreateHeader } from './CreateHeader';
import { Inspector } from './Inspector';
import { PhraseStrip } from './PhraseStrip';
import { StagePanel } from './StagePanel';
import { Timeline } from './Timeline';
import { useCreateMedia } from './useCreateMedia';
import { useCurrentCount } from './useCurrentCount';
import { useRoutineEditor } from './useRoutineEditor';

/** Interactive choreography creation workspace mounted at `/create`. */
export function CreateClient() {
  const clockApi = useAudioClock();
  const { audioRef, timeRef, subscribe, time, playing, duration, rate } = clockApi;

  const [compare, setCompare] = useState(false);
  const [looseness, setLooseness] = useState<Looseness>('tight');
  const [skeleton, setSkeleton] = useState(false);
  const [numbers, setNumbers] = useState(true);
  const [topView, setTopView] = useState(true);
  const [metronome, setMetronome] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  // Multi-lane timeline is opt-in; 8-count phrase cards are the default view.
  const [lanes, setLanes] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Phones get a view-only mode (play, 8-count cards, exports); editing lives on larger screens.
  const [viewOnly, setViewOnly] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const resetRoutineRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const apply = () => setViewOnly(mq.matches);
    apply();
    // The small top-view map would cover most of a phone-sized stage: start with it off there.
    if (mq.matches) setTopView(false);
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('advanced') === '1') setAdvanced(true);
    if (q.get('lanes') === '1') setLanes(true);
  }, []);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((m) => (m === message ? null : m)), 2800);
  }, []);

  const media = useCreateMedia({
    clockApi,
    flash,
    onSongReset: () => resetRoutineRef.current(),
  });

  const editor = useRoutineEditor({
    audioGrid: media.audioGrid,
    songTitle: media.song?.title,
    decoded: media.decoded,
    decodeFailed: media.decodeFailed,
    motion: media.motion,
    looseness,
    flash,
  });
  resetRoutineRef.current = editor.resetForSong;

  const { audioGrid, song, songs, songId, grid, motion } = media;
  const { routine, shownRoutine, locks, selection, setSelection, countTimes, plan, views, model, realization } = editor;

  const current = useCurrentCount(model, timeRef);
  // Pose label leads the beat: dancers begin the snap into a count ~0.17 s before it lands.
  const lookAhead = model ? Math.min(0.17, 0.45 * model.period) : 0;
  const moving = useCurrentCount(model, timeRef, lookAhead);
  const poseBar = shownRoutine?.bars[Math.min(moving.bar, shownRoutine.bars.length - 1)];
  const activeBar = Math.min(selection?.bar ?? current.bar, (shownRoutine?.bars.length ?? 1) - 1);

  useMetronome({
    enabled: metronome,
    playing,
    rate,
    beats: audioGrid?.beats ?? [],
    downbeats: audioGrid ? audioGrid.counts.filter((c) => c.count === 1).map((c) => c.t) : [],
    timeRef,
  });

  const seekCount = useCallback(
    (bar: number, count: number) => {
      const t = countTimes[bar * BAR_COUNTS + count - 1];
      if (t !== undefined) clockApi.seek(t);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [countTimes],
  );

  // Global transport shortcuts (Space to play/pause, Left/Right arrows to step by count or 8-count).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        clockApi.toggle();
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && model) {
        e.preventDefault();
        const t = nextSeekTarget(current.k, e.key, e.shiftKey, countTimes);
        if (t !== null) clockApi.seek(t);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, current.k, countTimes]);

  const exportSheet = () => {
    if (!shownRoutine || !audioGrid) return;
    downloadTextFile(
      `${song?.title ?? 'routine'}-8count.md`,
      exportSongSheet(shownRoutine, countTimes, { songTitle: song?.title ?? '노래', seed: editor.seed }),
      'text/markdown',
    );
  };

  const exportReference = () => {
    if (!shownRoutine || !audioGrid) return;
    const doc = routineToReferenceAnalysis(shownRoutine, countTimes, audioGrid, {
      title: shownRoutine.title,
      seed: editor.seed,
      realization,
    });
    downloadTextFile(`${song?.title ?? 'routine'}-reference.kc-analysis-v3.json`, JSON.stringify(doc), 'application/json');
  };

  const curBarSpec = routine?.bars[Math.min(current.bar, routine.bars.length - 1)];
  const bpmText = audioGrid ? `${audioGrid.bpm.toFixed(1)} BPM` : '';
  const estimated = grid.status === 'ready' && grid.source === 'estimate';
  const stageMessage = stageStatusMessage({
    motionStatus: motion.status,
    hasAudioGrid: audioGrid !== null,
    ready: editor.ready,
    hasSong: song !== null,
    gridStatus: grid.status,
    hasRealization: realization !== null,
  });

  return (
    <div className="flex min-h-[calc(100dvh-48px)] flex-col bg-bg text-fg">
      <audio ref={audioRef} preload="auto" className="hidden" />

      <input
        ref={fileInput}
        type="file"
        accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void media.uploadSong(f);
          e.target.value = '';
        }}
      />

      {/* header: the song (as the title), members and level, then one primary action; the rest is under 설정 */}
      <CreateHeader
        songs={songs}
        songId={songId}
        onSelectSong={media.setSongId}
        hasAudioGrid={audioGrid !== null}
        bpmText={bpmText}
        barCount={routine ? routine.bars.length : null}
        estimated={estimated}
        viewOnly={viewOnly}
        onUploadClick={() => fileInput.current?.click()}
        memberCount={editor.memberCount}
        onMemberCount={editor.setMemberCount}
        difficulty={editor.difficulty}
        onDifficulty={editor.setDifficulty}
        advanced={advanced}
        onToggleAdvanced={() => setAdvanced((v) => !v)}
        hasRoutine={routine !== null}
        onExportSheet={exportSheet}
        onExportReference={exportReference}
        onRegenerateAll={editor.newSeed}
      />

      {advanced && !viewOnly && (
        <AdvancedSettings
          looseness={looseness}
          onLooseness={setLooseness}
          allowLevel={editor.allowLevel}
          onToggleAllowLevel={() => editor.setAllowLevel((v) => !v)}
          seedInput={editor.seedInput}
          onSeedInput={editor.setSeedInput}
          onApplySeed={editor.applySeedInput}
          hasAudioGrid={audioGrid !== null}
          estimated={estimated}
          bpmText={bpmText}
          savingOffset={media.savingOffset}
          onShiftCountOne={(delta) => void media.shiftCountOne(delta)}
          skeleton={skeleton}
          onToggleSkeleton={() => setSkeleton((v) => !v)}
          numbers={numbers}
          onToggleNumbers={() => setNumbers((v) => !v)}
          topView={topView}
          onToggleTopView={() => setTopView((v) => !v)}
          motion={motion}
          plan={plan}
          realization={realization}
        />
      )}

      {song && grid.status === 'missing' && (
        <div className="px-4 py-8">
          <BeatsJob key={song.songId} songId={song.songId} title={song.title} onReady={media.reloadBeats} canEstimate={!!media.decoded} onEstimate={media.estimate} flash={flash} />
        </div>
      )}
      {grid.status === 'error' && (
        <div className="mx-auto mt-12 w-full max-w-[720px] rounded-[4px] border border-line2 bg-surface px-6 py-8">
          <h2 className="text-[17px] font-[600]">박자 파일을 읽지 못했어요</h2>
          <p className="mt-2 text-[13px] text-off">{grid.message}</p>
          <button type="button" className="btn mt-4 !rounded-[4px]" onClick={() => songId && void media.loadBeats(songId)}>다시 시도</button>
        </div>
      )}
      {songs !== null && songs.length === 0 && (
        <div className="mx-auto mt-16 w-full max-w-[520px] rounded-[4px] border border-line2 bg-surface px-8 py-12 text-center" data-testid="create-empty">
          <h2 className="text-[19px] font-[600] tracking-[-0.01em]">먼저 노래를 올려 주세요</h2>
          <p className="mx-auto mt-2 max-w-[420px] text-[13.5px] leading-relaxed text-muted">{viewOnly ? '노래는 큰 화면에서 올릴 수 있어요. 올려 둔 노래가 생기면 여기서 볼 수 있어요.' : 'mp3 같은 음악 파일을 올리면 박자와 8카운트를 찾고, 실제 응원단 동작을 이어 붙여 안무를 만들어 줘요.'}</p>
          {!viewOnly && <button type="button" className="btn btn-primary mt-5 !rounded-[4px]" onClick={() => fileInput.current?.click()}>노래 올리기</button>}
        </div>
      )}

      {grid.status !== 'missing' && grid.status !== 'error' && !(songs !== null && songs.length === 0) && (
        <div className="flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-w-0 flex-col">
            <StagePanel
              realization={realization}
              timeRef={timeRef}
              subscribe={subscribe}
              skeleton={skeleton}
              numbers={numbers}
              topView={topView}
              curBarSpec={curBarSpec}
              poseBar={poseBar}
              hasRoutine={routine !== null}
              audioGrid={audioGrid}
              stageMessage={stageMessage}
              motion={motion}
              onRetryMotion={() => void media.loadMotion()}
              current={current}
              moving={moving}
              toast={toast}
              playing={playing}
              time={time}
              duration={duration}
              rate={rate}
              metronome={metronome}
              lockedCount={lockedCountTotal(locks)}
              onTogglePlay={clockApi.toggle}
              onSeek={clockApi.seek}
              onSetRate={clockApi.setRate}
              onToggleMetronome={() => setMetronome((v) => !v)}
            />

            {shownRoutine && model && (
              <PhraseStrip
                plan={plan}
                routine={shownRoutine}
                library={motion.status === 'ready' ? motion.library : null}
                real={realization}
                overrides={editor.phraseOverrides}
                blocked={editor.blockedBars}
                countTimes={countTimes}
                currentBar={Math.min(Math.max(0, current.bar), shownRoutine.bars.length - 1)}
                compare={compare}
                onToggleCompare={() => setCompare((v) => !v)}
                lanes={lanes}
                onToggleLanes={viewOnly ? undefined : () => setLanes((v) => !v)}
                peaks={editor.peaks}
                onSeekBar={(bar) => {
                  setSelection(null);
                  clockApi.seek(countTimes[bar * BAR_COUNTS]);
                }}
                onNext={editor.nextPhrase}
                onFlip={editor.flipPhrase}
                onToggleFix={editor.fixPhrase}
                onRevert={editor.revertDirect}
                readOnly={viewOnly}
              />
            )}

            {routine && model && (viewOnly || !lanes) ? null : routine && model ? (
              <Timeline
                routine={shownRoutine ?? routine}
                model={model}
                peaks={editor.peaks}
                locks={locks}
                selection={selection}
                currentBar={current.bar}
                currentCount={current.k >= 0 ? current.count : 0}
                timeRef={timeRef}
                playing={playing}
                views={views}
                direct={editor.directSet}
                onSelect={(s) => {
                  setSelection(s);
                  seekCount(s.bar, s.count);
                }}
                onSeekBar={(bar) => {
                  setSelection(null);
                  clockApi.seek(countTimes[bar * BAR_COUNTS]);
                }}
              />
            ) : (
              <div className="grid h-[160px] place-items-center px-4 text-center text-[13px] text-faint">{song ? '타임라인 준비 중…' : '노래를 올리면 8카운트가 여기에 나와요'}</div>
            )}
          </div>

          {/* inspector: the selected 8-count, count by count */}
          <aside className={`border-line2 bg-surface lg:sticky lg:top-12 lg:flex lg:h-[calc(100dvh-48px)] lg:flex-col lg:border-l ${viewOnly ? 'hidden' : 'border-t lg:border-t-0'}`}>
            {routine && audioGrid && !viewOnly ? (
              <Inspector
                routine={shownRoutine ?? routine}
                countTimes={countTimes}
                locks={locks}
                bar={activeBar}
                selection={selection}
                currentCount={current.bar === activeBar && current.k >= 0 ? current.count : null}
                warnings={editor.warnings}
                onSelect={setSelection}
                following={selection === null}
                currentBar={current.bar}
                onFollow={() => setSelection(null)}
                onPose={editor.applyPose}
                onStep={editor.applyStep}
                onPattern={editor.applyPattern}
                onFormation={editor.applyFormation}
                onToggleCountLock={editor.toggleCountLockAt}
                onToggleFlag={editor.toggleFlagAt}
                onRegenerate={editor.regenerateOne}
                onSeekCount={seekCount}
                views={views?.[activeBar] ?? null}
                kind={views?.[activeBar] ? 'real' : editor.directSet.has(activeBar) ? 'direct' : 'holds'}
                source={plan?.bars[activeBar] ? plan.bars[activeBar]!.slots.map((sl) => sourceText(sl)).join(' + ') : null}
                onRevert={editor.revertDirect}
              />
            ) : (
              <div className="hidden px-5 py-5 text-[12.5px] text-faint lg:block">8카운트를 고르면 여기서 박마다 동작을 바꿀 수 있어요.</div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
