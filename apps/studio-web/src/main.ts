import {
  BAR_COUNTS,
  ROUTINE_POSES,
  ROUTINE_STEPS,
  expandRoutine,
  formationPositions,
  parseAudioAnalysis,
  parseCvTrackImport,
  parseRoutine,
  parseRoutineSession,
  routineRoleForMember,
  serializeRoutineSession,
  type AudioAnalysisResult,
  type ExpandedRoutine,
  type FormationTemplate,
  type Routine,
  type RoutineBar,
  type RoutineFormationObservation,
  type RoutinePattern,
  type RoutinePose,
  type RoutineSessionCellObservation,
  type RoutineSessionOverride,
  type RoutineStep,
  type SectionType,
  type WaveDirection,
} from '../../../packages/shared-domain/src/index.ts';
import { parseSession } from '../../../packages/shared-domain/src/session.ts';
import {
  ROUTINE_PRESETS,
  auditRoutine,
  exportRoutineSheet,
  generateRoutine,
  generateRoutineFromAudio,
  regenerateRoutineBar,
  type Difficulty,
  type RoutinePresetId,
} from '../../../packages/kc-gen/src/index.ts';
import {
  compareRoutineReports,
  evaluateRoutine,
  type RoutineCellEvaluation,
  type RoutineEvaluationReport,
} from '../../../packages/kc-eval/src/index.ts';
import { AudioTransport, analyzeAudioFile, type AudioAnalysisDiagnostics } from './audio-browser.ts';
import { MetronomePlayer } from './metronome.ts';
import { renderFrontSquadStage, renderTopDownStage } from './stage-renderer.ts';

/* ───────────────────────────── Labels ───────────────────────────── */

const poseLabels: Record<RoutinePose, string> = {
  neutral: '기본 자세',
  'high-v': '하이 V',
  'low-v': '로우 V',
  t: 'T 자세',
  'diagonal-left': '왼쪽 대각',
  'diagonal-right': '오른쪽 대각',
  touchdown: '터치다운',
  clasp: '클라스프',
  'punch-left': '왼팔 펀치',
  'punch-right': '오른팔 펀치',
  'broken-t': '브로큰 T',
  dagger: '대거',
  'bow-arrow-left': '왼 활시위',
  'bow-arrow-right': '오른 활시위',
  'k-left': 'K 왼하이',
  'k-right': 'K 오른하이',
};

const stepLabels: Record<RoutineStep, string> = {
  hold: '제자리',
  'step-left': '왼쪽 스텝',
  'step-right': '오른쪽 스텝',
  jump: '점프',
  bounce: '바운스',
  march: '마치',
  'v-step': 'V-스텝',
};

const patternLabels: Record<RoutinePattern, string> = {
  unison: '유니슨',
  mirror: '좌우 미러',
  alternating: '사이사이 교차',
  level: '앞뒤 높이차',
  canon: '파도타기',
};

const formationLabels: Record<FormationTemplate, string> = {
  line: '1열',
  'v-shape': 'V자',
  'two-rows': '2열 교차',
  diagonal: '사선',
  diamond: '다이아몬드',
};

const sectionLabels: Record<SectionType, string> = {
  intro: '인트로',
  verse: '절',
  'pre-chorus': '프리코러스',
  chorus: '후렴',
  outro: '아웃트로',
};

const drillCategoryLabels: Record<string, string> = {
  pose: 'POSE',
  timing: 'TIMING',
  wave: 'WAVE',
  formation: 'FORMATION',
  abstention: 'ABSTAIN',
};

/* ───────────────────────────── DOM ───────────────────────────── */

function el<T extends Element = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element ${selector}`);
  return found;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; attrs?: Record<string, string> } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

const ui = {
  settingsPop: el<HTMLElement>('#settings-pop'),
  musicPop: el<HTMLElement>('#music-pop'),
  settingsForm: el<HTMLFormElement>('#settings-form'),
  settingsNote: el<HTMLParagraphElement>('#settings-note'),
  titleInput: el<HTMLInputElement>('#title-input'),
  bpmInput: el<HTMLInputElement>('#bpm'),
  difficultyInput: el<HTMLSelectElement>('#difficulty'),
  barCountInput: el<HTMLSelectElement>('#bar-count'),
  seedInput: el<HTMLInputElement>('#seed'),
  membersInput: el<HTMLTextAreaElement>('#members'),

  musicPill: el<HTMLButtonElement>('#music-pill'),
  musicStatus: el<HTMLSpanElement>('#music-status'),
  musicClear: el<HTMLButtonElement>('#music-clear'),
  audioFile: el<HTMLInputElement>('#audio-file'),
  analysisFile: el<HTMLInputElement>('#analysis-file'),
  audioEl: el<HTMLAudioElement>('#audio-el'),

  playToggle: el<HTMLButtonElement>('#play-toggle'),
  lcdBar: el<HTMLElement>('#lcd-bar'),
  lcdBeat: el<HTMLElement>('#lcd-beat'),
  lcdDots: el<HTMLElement>('#lcd-dots'),
  bpmBadge: el<HTMLElement>('#bpm-badge'),
  loopToggle: el<HTMLButtonElement>('#loop-bar'),
  metronomeToggle: el<HTMLButtonElement>('#metronome-toggle'),
  overlayToggle: el<HTMLButtonElement>('#overlay-toggle'),

  frontSvg: el<SVGSVGElement>('#front-stage-svg'),
  topDownSvg: el<SVGSVGElement>('#topdown-stage-svg'),
  stageCaption: el<HTMLElement>('#stage-caption'),
  radarStats: el<HTMLElement>('#radar-stats'),
  radarCaption: el<HTMLElement>('#radar-caption'),
  timeline: el<HTMLDivElement>('#bar-timeline'),
  scoreMeta: el<HTMLElement>('#score-meta'),

  tabGen: el<HTMLAnchorElement>('#tab-gen'),
  tabEval: el<HTMLAnchorElement>('#tab-eval'),
  panelGen: el<HTMLElement>('#panel-gen'),
  panelEval: el<HTMLElement>('#panel-eval'),

  inspectorTitle: el<HTMLElement>('#inspector-title'),
  barSection: el<HTMLSelectElement>('#bar-section'),
  barMotif: el<HTMLSelectElement>('#bar-motif'),
  barPattern: el<HTMLSelectElement>('#bar-pattern'),
  barWaveWrap: el<HTMLLabelElement>('#bar-wave-wrap'),
  barWave: el<HTMLSelectElement>('#bar-wave-dir'),
  barFormation: el<HTMLSelectElement>('#bar-formation'),
  barTransition: el<HTMLSelectElement>('#bar-transition'),
  motifSync: el<HTMLButtonElement>('#motif-sync'),
  patternLock: el<HTMLButtonElement>('#pattern-lock'),
  formationLock: el<HTMLButtonElement>('#formation-lock'),
  trackHead: el<HTMLTableSectionElement>('.track-grid thead'),
  tracks: el<HTMLTableSectionElement>('#tracks'),
  auditStrip: el<HTMLDivElement>('#audit-strip'),
  auditDetails: el<HTMLUListElement>('#audit-details'),
  energyBars: el<HTMLDivElement>('#energy-bars'),
  energyCaption: el<HTMLElement>('#energy-caption'),
  energyEmpty: el<HTMLElement>('#energy-empty'),

  modeReference: el<HTMLButtonElement>('#mode-reference'),
  modeConsensus: el<HTMLButtonElement>('#mode-consensus'),
  cvFile: el<HTMLInputElement>('#cv-file'),
  observationStatus: el<HTMLElement>('#observation-status'),
  retryBanner: el<HTMLElement>('#retry-banner'),
  retryChips: el<HTMLElement>('#retry-chips'),
  retrySummary: el<HTMLElement>('#retry-diff-summary'),
  syncStrip: el<HTMLDivElement>('#sync-strip'),
  evalGridTitle: el<HTMLElement>('#eval-grid-title'),
  obsHead: el<HTMLTableSectionElement>('.observation-grid thead'),
  observationsBody: el<HTMLTableSectionElement>('#observations'),
  waveCard: el<HTMLElement>('#wave-card'),
  waveStats: el<HTMLElement>('#wave-stats'),
  waveDiagnosis: el<HTMLElement>('#wave-diagnosis'),
  arrivalOffset: el<HTMLInputElement>('#bar-arrival-offset'),
  formationDetail: el<HTMLElement>('#formation-eval-detail'),
  drillList: el<HTMLUListElement>('#feedback-list'),
  drillEmpty: el<HTMLElement>('#feedback-empty'),

  editDialog: el<HTMLDialogElement>('#edit-dialog'),
  editTitle: el<HTMLElement>('#edit-title'),
  editTarget: el<HTMLElement>('#edit-target'),
  editExample: el<HTMLElement>('#edit-example'),
  editPose: el<HTMLSelectElement>('#edit-pose'),
  editTiming: el<HTMLInputElement>('#edit-timing'),
  editConfidence: el<HTMLInputElement>('#edit-confidence'),
  editOccluded: el<HTMLInputElement>('#edit-occluded'),
  editIdSwitch: el<HTMLInputElement>('#edit-idswitch'),
  editOverride: el<HTMLInputElement>('#edit-override'),
  editOverrideReasonWrap: el<HTMLLabelElement>('#edit-override-reason-wrap'),
  editOverrideReason: el<HTMLInputElement>('#edit-override-reason'),

  sessionFile: el<HTMLInputElement>('#session-file'),
  openSession: el<HTMLButtonElement>('#open-session'),
  videoDrawer: el<HTMLDetailsElement>('#video-drawer'),
  videoInput: el<HTMLInputElement>('#video-file'),
  video: el<HTMLVideoElement>('#video-preview'),
  videoClear: el<HTMLButtonElement>('#video-clear'),
  videoSyncStart: el<HTMLButtonElement>('#video-sync-start'),
  videoSyncClear: el<HTMLButtonElement>('#video-sync-clear'),
  videoSyncStatus: el<HTMLElement>('#video-sync-status'),
  videoMessage: el<HTMLElement>('#video-message'),
  toast: el<HTMLElement>('#toast'),
};

/* ───────────────────────────── State ───────────────────────────── */

type Scenario = 'wave-delay' | 'retry-improved';
type ObservationGrid = (RoutineSessionCellObservation | null)[][];

const metronome = new MetronomePlayer();
const transport = new AudioTransport(ui.audioEl);

let activePreset: RoutinePresetId | null = 'elka-5-front';
let routine: Routine = generateRoutine({ seed: 'elka-5-front-2026', preset: 'elka-5-front' });
let expanded: ExpandedRoutine = expandRoutine(routine);
let report: RoutineEvaluationReport;
let activeBarIndex = 0;
let playheadFloat = 0;
let rafId: number | null = null;
let lastRafTs: number | null = null;
let lastCount = -1;

const prefs = { loopBar: false, metronome: true, overlay: true, motifSync: true, patternLock: false, formationLock: false };
let mode: 'reference' | 'consensus' = 'reference';
let syntheticScenario: Scenario | null = 'wave-delay';
let focusMember: number | null = null;

const locks = { upper: new Set<number>(), lower: new Set<number>() };
const manualCells = new Set<string>();
let observations: ObservationGrid = buildScenarioObservations(routine, 'wave-delay');
let formationObservations: RoutineFormationObservation[] = buildScenarioFormations(routine, 'wave-delay');
let overrides: RoutineSessionOverride[] = [];
let attempt1Snapshot: RoutineEvaluationReport | null = null;
let editing: { memberIndex: number; globalIndex: number } | null = null;

let audioAnalysis: AudioAnalysisResult | null = null;
let audioDiagnostics: AudioAnalysisDiagnostics | null = null;
let audioBusy = false;

let videoUrl: string | null = null;
let videoStartSeconds: number | null = null;
let importedMembers: { text: string; names: string[] } | null = null;

function totalCounts(): number {
  return routine.bars.length * BAR_COUNTS;
}

function playheadInt(): number {
  const total = totalCounts();
  return ((Math.floor(playheadFloat) % total) + total) % total;
}

function setRoutine(next: Routine): void {
  routine = next;
  expanded = expandRoutine(next);
  if (activeBarIndex >= next.bars.length) activeBarIndex = next.bars.length - 1;
  if (focusMember !== null && focusMember >= next.members.length) focusMember = null;
}

function audioSynced(): boolean {
  return transport.loaded && audioAnalysis !== null && Math.abs(audioAnalysis.bpm - routine.bpm) < 1e-6;
}

let toastTimer: number | undefined;
function toast(message: string, error = false): void {
  ui.toast.textContent = message;
  ui.toast.dataset.error = String(error);
  ui.toast.dataset.show = 'true';
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (ui.toast.dataset.show = 'false'), error ? 6000 : 3200);
}

/* ───────────────────────────── Synthetic scenarios ───────────────────────────── */

function blankObservations(target: Routine): ObservationGrid {
  const total = target.bars.length * BAR_COUNTS;
  return target.members.map(() => Array<null>(total).fill(null));
}

function buildScenarioObservations(target: Routine, scenario: Scenario): ObservationGrid {
  const exp = expandRoutine(target);
  const grid: ObservationGrid = exp.cells.map((row, m) =>
    row.map((cell, g): RoutineSessionCellObservation | null =>
      cell ? { pose: cell.pose, timingOffsetMs: (((m + g) % 5) - 2) * 14, confidence: 0.93 } : null,
    ),
  );
  const canonBarIndex = target.bars.findIndex((b) => b.pattern === 'canon');
  const chorusBarIndex = Math.min(2, target.bars.length - 1);
  const chorusStart = chorusBarIndex * BAR_COUNTS;

  if (scenario === 'wave-delay') {
    if (canonBarIndex >= 0) {
      const start = canonBarIndex * BAR_COUNTS;
      target.members.forEach((_, m) => {
        for (let g = start; g < start + BAR_COUNTS; g++) {
          const cell = exp.cells[m][g];
          if (cell && cell.sourceBarIndex === canonBarIndex && cell.sourceCountInBar === 1) {
            grid[m][g] = { ...grid[m][g], timingOffsetMs: 145 };
          }
        }
      });
    }
    const planned = exp.cells[0][chorusStart + 3];
    if (planned) {
      grid[0][chorusStart + 3] = { pose: planned.pose === 't' ? 'high-v' : 't', timingOffsetMs: -135, confidence: 0.9 };
    }
    if (target.members.length > 1 && exp.cells[1][chorusStart + 4]) {
      grid[1][chorusStart + 4] = { pose: 'neutral', timingOffsetMs: 220, occluded: true, confidence: 0.38 };
    }
    return grid;
  }

  const second = exp.cells[1]?.[chorusStart + 4];
  if (target.members.length > 1 && second) {
    grid[1][chorusStart + 4] = { pose: second.pose, timingOffsetMs: 125, confidence: 0.88 };
  }
  return grid;
}

function buildScenarioFormations(target: Routine, scenario: Scenario): RoutineFormationObservation[] {
  const chorusBarIndex = Math.min(2, target.bars.length - 1);
  const pts = formationPositions(target.bars[chorusBarIndex].formation, target.members.length).map((pt) => ({ ...pt }));
  if (scenario === 'wave-delay' && pts.length > 1) {
    const last = pts.length - 1;
    pts[last] = { x: Math.max(-0.95, pts[last].x - 0.21), y: pts[last].y }; // ≈0.84 m inward drift
    return [{ barIndex: chorusBarIndex, observedPositions: pts, arrivalOffsetMs: 145 }];
  }
  return [{ barIndex: chorusBarIndex, observedPositions: pts, arrivalOffsetMs: 35 }];
}

function realObservations(): ObservationGrid {
  if (!syntheticScenario) return observations;
  return observations.map((row, m) => row.map((cell, g) => (manualCells.has(`${m}-${g}`) ? cell : null)));
}

function confirmReplacement(): boolean {
  const hasManual = realObservations().some((row) =>
    row.some((cell) => cell?.pose != null || cell?.timingOffsetMs != null || cell?.occluded || cell?.idSwitchRisk),
  );
  return (
    (!hasManual && overrides.length === 0) ||
    window.confirm('직접 입력한 관찰값이나 의도 허용 기록이 초기화됩니다. 계속하시겠습니까?')
  );
}

/* ───────────────────────────── Playback ───────────────────────────── */

function syncVideoToPlayhead(): void {
  if (videoStartSeconds === null || ui.video.hidden) return;
  const target = videoStartSeconds + playheadInt() * (60 / routine.bpm);
  if (!Number.isFinite(target)) return;
  ui.video.currentTime = Number.isFinite(ui.video.duration)
    ? Math.min(ui.video.duration, Math.max(0, target))
    : Math.max(0, target);
}

function seekTo(beat: number): void {
  playheadFloat = beat;
  if (audioSynced() && audioAnalysis) transport.seekToBeat(playheadFloat, audioAnalysis);
  syncVideoToPlayhead();
}

function setPlayingUi(playing: boolean): void {
  ui.playToggle.setAttribute('aria-pressed', String(playing));
  ui.playToggle.setAttribute('aria-label', playing ? '일시정지 (Space)' : '재생 (Space)');
  document.body.dataset.playing = String(playing);
}

function stopPlayback(): void {
  if (rafId !== null) window.cancelAnimationFrame(rafId);
  rafId = null;
  lastRafTs = null;
  transport.pause();
  playheadFloat = playheadInt();
  setPlayingUi(false);
}

function startPlayback(): void {
  if (rafId !== null) return;
  setPlayingUi(true);
  if (audioSynced() && audioAnalysis) {
    transport.seekToBeat(playheadFloat, audioAnalysis);
    void transport.play().then((ok) => {
      if (!ok) toast('브라우저가 오디오 재생을 막았습니다. 다시 재생을 눌러 주세요.', true);
    });
  }
  metronome.playCountClick((playheadInt() % BAR_COUNTS) + 1, !prefs.metronome);
  lastRafTs = null;
  rafId = window.requestAnimationFrame(tick);
}

function togglePlayback(): void {
  if (rafId !== null) {
    stopPlayback();
    updatePlayhead(true);
    drawStage();
  } else {
    startPlayback();
  }
}

function tick(nowTs: number): void {
  if (rafId === null) return;
  const total = totalCounts();
  const barStart = activeBarIndex * BAR_COUNTS;

  if (audioSynced() && audioAnalysis && transport.loaded) {
    let beat = transport.beatAt(audioAnalysis);
    if (prefs.loopBar && (beat >= barStart + BAR_COUNTS || beat < barStart - 0.5)) {
      beat = barStart;
      transport.seekToBeat(beat, audioAnalysis);
    } else if (!prefs.loopBar && (beat >= total || transport.element.ended)) {
      beat = 0;
      transport.seekToBeat(0, audioAnalysis);
      if (transport.element.paused) void transport.play();
    }
    playheadFloat = Math.max(0, beat);
  } else {
    if (lastRafTs === null) lastRafTs = nowTs;
    const dt = Math.max(0, Math.min(0.1, (nowTs - lastRafTs) / 1000));
    const delta = dt * (routine.bpm / 60);
    playheadFloat = prefs.loopBar
      ? barStart + ((((playheadFloat - barStart + delta) % BAR_COUNTS) + BAR_COUNTS) % BAR_COUNTS)
      : (playheadFloat + delta) % total;
  }
  lastRafTs = nowTs;

  const curr = playheadInt();
  if (curr !== lastCount) {
    metronome.playCountClick((curr % BAR_COUNTS) + 1, !prefs.metronome);
    const bar = Math.floor(curr / BAR_COUNTS);
    if (!prefs.loopBar && bar !== activeBarIndex) {
      activeBarIndex = bar;
      locks.upper.clear();
      locks.lower.clear();
      refresh();
    } else {
      updatePlayhead();
    }
  }
  drawStage();
  rafId = window.requestAnimationFrame(tick);
}

function stepPlayhead(delta: number): void {
  stopPlayback();
  const total = totalCounts();
  const base = playheadInt();
  if (prefs.loopBar) {
    const start = activeBarIndex * BAR_COUNTS;
    seekTo(start + ((base - start + delta + BAR_COUNTS) % BAR_COUNTS));
  } else {
    seekTo((base + delta + total) % total);
  }
  metronome.playCountClick((playheadInt() % BAR_COUNTS) + 1, !prefs.metronome);
  const bar = Math.floor(playheadInt() / BAR_COUNTS);
  if (bar !== activeBarIndex) {
    activeBarIndex = bar;
    locks.upper.clear();
    locks.lower.clear();
    refresh();
  } else {
    updatePlayhead(true);
    drawStage();
  }
}

function jumpTo(globalIndex: number, member: number | null = focusMember): void {
  stopPlayback();
  const bar = Math.floor(globalIndex / BAR_COUNTS);
  if (bar !== activeBarIndex) {
    locks.upper.clear();
    locks.lower.clear();
  }
  activeBarIndex = bar;
  focusMember = member;
  seekTo(globalIndex);
  refresh();
}

/* ───────────────────────────── Per-frame + per-count ───────────────────────────── */

function drawStage(): void {
  const curr = playheadInt();
  const playBar = Math.floor(curr / BAR_COUNTS);
  renderFrontSquadStage(ui.frontSvg, routine, expanded, playheadFloat, {
    evaluation: report,
    showOverlay: prefs.overlay,
    focusMember,
  });
  renderTopDownStage(ui.topDownSvg, routine, expanded, playheadFloat, {
    formationObservation: formationObservations.find((f) => f.barIndex === playBar),
    focusMember,
  });
  const progress = ui.timeline.querySelector<HTMLElement>(`.bar-card[data-bar="${playBar}"] .bar-progress`);
  ui.timeline.querySelectorAll<HTMLElement>('.bar-progress').forEach((bar) => {
    if (bar !== progress) bar.style.width = '0';
  });
  if (progress) {
    const within = playheadFloat - playBar * BAR_COUNTS;
    progress.style.width = `${Math.max(0, Math.min(1, (within + (rafId === null ? 1 : 0)) / BAR_COUNTS)) * 100}%`;
  }
}

function updatePlayhead(force = false): void {
  const curr = playheadInt();
  if (!force && curr === lastCount) return;
  lastCount = curr;
  const playBar = Math.floor(curr / BAR_COUNTS);
  const countInBar = curr % BAR_COUNTS;
  const bar = routine.bars[playBar];

  ui.lcdBar.textContent = pad2(playBar + 1);
  ui.lcdBeat.textContent = `${pad2(curr + 1)}/${pad2(totalCounts())}`;
  ui.lcdDots.querySelectorAll('i').forEach((dot, i) => {
    dot.dataset.on = String(i === countInBar);
    dot.dataset.past = String(i < countInBar);
  });

  ui.stageCaption.textContent = `BAR ${pad2(playBar + 1)} · ${sectionLabels[bar.section]}${bar.motifId ? ` [${bar.motifId}]` : ''} · ${patternLabels[bar.pattern]} · ${formationLabels[bar.formation]} · ${countInBar + 1}카운트`;
  const tr = expanded.transitions[playBar];
  ui.radarStats.textContent =
    playBar > 0 && bar.transitionCounts > 0
      ? `${bar.transitionCounts}박 이동 · ${tr.maxDistanceM}m · ${tr.maxSpeedMps}m/s · 간격 ${tr.minSeparationM}m`
      : `${formationLabels[bar.formation]} 유지`;
  const fEval = report.bars[playBar].formationEval;
  ui.radarCaption.textContent = fEval.summary;
  ui.radarCaption.dataset.alert = String(fEval.hasAlert);

  const activeCol = playBar === activeBarIndex ? countInBar : -1;
  for (const head of [ui.trackHead, ui.obsHead]) {
    head.querySelectorAll<HTMLElement>('th[data-col]').forEach((th) => {
      th.dataset.activeCol = String(Number(th.dataset.col) === activeCol);
    });
  }
  ui.tracks.querySelectorAll<HTMLElement>('.track-cell').forEach((cell) => {
    cell.dataset.active = String(Number(cell.dataset.col) === activeCol);
  });
  ui.observationsBody.querySelectorAll<HTMLElement>('.obs-cell').forEach((cell) => {
    cell.dataset.active = String(Number(cell.dataset.col) === activeCol);
  });
  ui.syncStrip.querySelectorAll<HTMLElement>('.sync-tile[data-active-col="true"]').forEach((t) => (t.dataset.activeCol = 'false'));
  ui.syncStrip.querySelectorAll<HTMLElement>(`.sync-tile[data-g="${curr}"]`).forEach((t) => (t.dataset.activeCol = 'true'));
}

/* ───────────────────────────── Full refresh ───────────────────────────── */

function refresh(): void {
  report = evaluateRoutine(routine, observations, { mode, formationObservations, overrides });
  renderCommandBar();
  renderDock();
  renderInspector();
  renderTracks();
  renderAudit();
  renderEnergy();
  renderEvaluation();
  updatePlayhead(true);
  drawStage();
}

function renderCommandBar(): void {
  document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.preset === activePreset));
  });
  const synced = audioSynced();
  ui.bpmBadge.innerHTML = '';
  ui.bpmBadge.append(h('b', { text: String(routine.bpm) }), ' BPM');
  ui.bpmBadge.dataset.source = synced ? 'audio' : 'routine';
  ui.bpmBadge.title = synced ? '음원 분석 BPM에 동기화됨' : '루틴 템포';

  if (audioBusy) return;
  if (audioAnalysis) {
    const conf = audioDiagnostics ? ` · 신뢰 ${Math.round(audioDiagnostics.bpmConfidence * 100)}%` : '';
    const base = `${audioAnalysis.title} · ${audioAnalysis.bpm} BPM · ${audioAnalysis.bars.length}마디`;
    if (transport.loaded) {
      ui.musicPill.dataset.state = synced ? 'ready' : 'json';
      ui.musicStatus.textContent = synced ? `${base}${conf}` : `${base} · BPM 불일치로 동기화 해제`;
    } else {
      ui.musicPill.dataset.state = 'json';
      ui.musicStatus.textContent = `${base} · 분석 JSON`;
    }
    ui.musicClear.hidden = false;
  } else {
    ui.musicPill.dataset.state = 'empty';
    ui.musicStatus.textContent = '음원 드롭 · 선택';
    ui.musicClear.hidden = true;
  }
  ui.bpmInput.disabled = audioAnalysis !== null;
  ui.settingsNote.textContent = audioAnalysis
    ? `음원 분석(${audioAnalysis.bpm} BPM · ${audioAnalysis.bars.length}마디)으로 생성합니다. 마디 수는 음원 마디 수 이하로 제한됩니다.`
    : '시드가 같으면 같은 안무가 생성됩니다.';
  ui.scoreMeta.textContent = `${routine.title} · ${routine.bpm} BPM · ${routine.members.length}명 · ${routine.bars.length}마디 ${totalCounts()}카운트`;
}

function barHasAlert(barIndex: number): boolean {
  const b = report.bars[barIndex];
  return (
    b.formationEval.hasAlert ||
    (b.waveAnalysis !== null && b.waveAnalysis.status !== 'ok' && b.waveAnalysis.status !== 'insufficient') ||
    b.poseCompared - b.poseMatched > 0
  );
}

function renderDock(): void {
  const frag = document.createDocumentFragment();
  routine.bars.forEach((bar, barIndex) => {
    const btn = h('button', {
      className: 'bar-card',
      attrs: { type: 'button', role: 'option', 'aria-selected': String(barIndex === activeBarIndex), 'data-bar': String(barIndex) },
    });
    const top = h('span', { className: 'bar-card-top' }, h('span', { className: 'bar-idx', text: pad2(barIndex + 1) }), h('span', { className: 'bar-section', text: sectionLabels[bar.section] }));
    if (bar.motifId) top.append(h('span', { className: 'motif-tag', text: bar.motifId }));
    const issues = report.bars[barIndex];
    if (barHasAlert(barIndex)) {
      const count = (issues.poseCompared - issues.poseMatched) + Number(issues.formationEval.hasAlert) + Number(issues.waveAnalysis !== null && issues.waveAnalysis.status !== 'ok' && issues.waveAnalysis.status !== 'insufficient');
      top.append(h('span', { className: 'alert-tag', text: String(Math.min(9, count)), attrs: { title: '평가 경고' } }));
    }
    const pattern = bar.pattern === 'canon' && bar.waveDirection ? `${patternLabels.canon}·${bar.waveDirection === 'center-out' ? '센터' : bar.waveDirection === 'left-to-right' ? '→' : '←'}` : patternLabels[bar.pattern];
    const meta = h('span', { className: 'bar-meta' });
    meta.append(pattern, ' · ', h('b', { text: formationLabels[bar.formation] }), barIndex > 0 && bar.transitionCounts ? ` · ${bar.transitionCounts}박 이동` : '');
    btn.append(top, meta, h('span', { className: 'bar-progress' }));
    const audioBar = audioAnalysis?.bars[barIndex];
    if (audioBar) {
      const e = h('span', { className: 'bar-energy', attrs: { title: `에너지 ${Math.round(audioBar.energy * 100)}%` } }, h('i'));
      (e.firstChild as HTMLElement).style.width = `${audioBar.energy * 100}%`;
      btn.append(e);
    }
    btn.addEventListener('click', () => jumpTo(barIndex * BAR_COUNTS));
    frag.append(btn);
  });
  ui.timeline.replaceChildren(frag);
}

function renderInspector(): void {
  const bar = routine.bars[activeBarIndex];
  ui.inspectorTitle.textContent = `BAR ${pad2(activeBarIndex + 1)} 인스펙터`;
  ui.barSection.value = bar.section;
  if (bar.motifId && ![...ui.barMotif.options].some((o) => o.value === bar.motifId)) {
    ui.barMotif.add(new Option(bar.motifId, bar.motifId));
  }
  ui.barMotif.value = bar.motifId ?? '';
  ui.barPattern.value = bar.pattern;
  ui.barWave.value = bar.waveDirection ?? 'left-to-right';
  ui.barWave.disabled = bar.pattern !== 'canon';
  ui.barWaveWrap.dataset.disabled = String(bar.pattern !== 'canon');
  ui.barFormation.value = bar.formation;
  ui.barTransition.value = String(bar.transitionCounts);
  ui.barTransition.disabled = activeBarIndex === 0;
  ui.motifSync.setAttribute('aria-pressed', String(prefs.motifSync));
  ui.patternLock.setAttribute('aria-pressed', String(prefs.patternLock));
  ui.formationLock.setAttribute('aria-pressed', String(prefs.formationLock));
}

const LOCK_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.5" y="5.5" width="7" height="5" rx="1"/><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5"/></svg>';

function headerRow(head: HTMLTableSectionElement, first: string): void {
  const row = h('tr');
  row.append(h('th', { text: first, attrs: { scope: 'col' } }));
  for (let i = 0; i < BAR_COUNTS; i++) row.append(h('th', { text: String(i + 1), attrs: { scope: 'col', 'data-col': String(i) } }));
  head.replaceChildren(row);
}

function applyBarEdit(track: 'upper' | 'lower', index: number, value: string): void {
  const current = routine.bars[activeBarIndex];
  const nextBars = routine.bars.map((bar, idx) => {
    const clone = structuredClone(bar);
    if (idx === activeBarIndex) {
      if (track === 'upper') clone.upper[index] = value as RoutinePose;
      else clone.lower[index] = value as RoutineStep;
    } else if (track === 'upper' && prefs.motifSync && current.motifId && bar.motifId === current.motifId) {
      clone.upper[index] = value as RoutinePose;
    }
    return clone;
  });
  setRoutine(parseRoutine({ ...routine, bars: nextBars }));
  refresh();
}

function renderTracks(): void {
  const bar = routine.bars[activeBarIndex];
  headerRow(ui.trackHead, `BAR ${pad2(activeBarIndex + 1)}`);
  const body = document.createDocumentFragment();
  for (const track of ['upper', 'lower'] as const) {
    const title = track === 'upper' ? '상체 포즈' : '하체 스텝';
    const row = h('tr');
    const allLocked = locks[track].size === BAR_COUNTS;
    const labelBtn = h('button', {
      className: 'row-label-btn',
      attrs: { type: 'button', 'aria-pressed': String(allLocked), title: `${title} 전체 잠금 전환` },
    }, title, h('small', { text: allLocked ? '전체 잠김' : `${locks[track].size}/8 잠김` }));
    labelBtn.addEventListener('click', () => {
      if (locks[track].size === BAR_COUNTS) locks[track].clear();
      else for (let c = 1; c <= BAR_COUNTS; c++) locks[track].add(c);
      renderTracks();
      updatePlayhead(true);
    });
    row.append(h('th', { className: 'row-label', attrs: { scope: 'row' } }, labelBtn));

    for (let index = 0; index < BAR_COUNTS; index++) {
      const count = index + 1;
      const locked = locks[track].has(count);
      const cell = h('div', { className: 'track-cell', attrs: { 'data-col': String(index), 'data-locked': String(locked) } });
      const select = h('select', {
        className: 'cue-select',
        attrs: { 'aria-label': `${activeBarIndex + 1}마디 ${title} ${count}카운트` },
      });
      if (track === 'upper') ROUTINE_POSES.forEach((p) => select.add(new Option(poseLabels[p], p)));
      else ROUTINE_STEPS.forEach((s) => select.add(new Option(stepLabels[s], s)));
      select.value = track === 'upper' ? bar.upper[index] : bar.lower[index];
      select.addEventListener('change', () => applyBarEdit(track, index, select.value));

      const lock = h('button', {
        className: 'lock-pill',
        attrs: { type: 'button', 'aria-pressed': String(locked), 'aria-label': `${activeBarIndex + 1}마디 ${title} ${count}카운트 잠금` },
      });
      lock.innerHTML = `${LOCK_ICON}${locked ? '잠김' : '잠금'}`;
      lock.addEventListener('click', () => {
        if (!locks[track].delete(count)) locks[track].add(count);
        renderTracks();
        updatePlayhead(true);
      });
      cell.append(select, lock);
      row.append(h('td', {}, cell));
    }
    body.append(row);
  }
  ui.tracks.replaceChildren(body);
}

function renderAudit(): void {
  const audit = auditRoutine(routine);
  const pills: { tag: string; text: string; state: 'ok' | 'warn' | 'error' }[] = [
    {
      tag: '동선·속도',
      text: audit.transitionWarnings.length
        ? `주의 ${audit.transitionWarnings.length}건`
        : `최대 ${audit.maxTransitionSpeedMps}m/s · 최소간격 ${audit.minSeparationM}m`,
      state: audit.transitionWarnings.length ? 'error' : 'ok',
    },
    {
      tag: '파도 꼬리',
      text: `${audit.canonTailPreserved}셀 다음 마디 연결${audit.canonTailTruncated ? ` · ${audit.canonTailTruncated}셀 절단` : ''}`,
      state: audit.canonTailTruncated ? 'warn' : 'ok',
    },
    {
      tag: '후렴 모티프',
      text: audit.motifConsistent ? '일관성 유지' : '모티프 분리됨',
      state: audit.motifConsistent ? 'ok' : 'error',
    },
    {
      tag: '시야·체력',
      text:
        audit.sightlineWarnings.length || audit.staminaWarnings.length || audit.crossBarTransitionWarnings.length
          ? `시야 ${audit.sightlineWarnings.length} · 체력 ${audit.staminaWarnings.length} · 연결 ${audit.crossBarTransitionWarnings.length}`
          : '기준 양호',
      state: audit.staminaWarnings.length || audit.crossBarTransitionWarnings.length ? 'error' : audit.sightlineWarnings.length ? 'warn' : 'ok',
    },
  ];
  ui.auditStrip.replaceChildren(
    ...pills.map((p) =>
      h('span', {
        className: 'audit-pill',
        attrs: { 'data-warn': String(p.state === 'warn'), 'data-error': String(p.state === 'error') },
      }, h('b', { text: p.tag }), p.text),
    ),
  );
  const warnings = [
    ...audit.transitionWarnings,
    ...audit.staminaWarnings,
    ...audit.crossBarTransitionWarnings,
    ...audit.sightlineWarnings,
  ];
  ui.auditDetails.replaceChildren(...warnings.map((w) => h('li', { text: w })));
  ui.auditDetails.hidden = warnings.length === 0;
}

function renderEnergy(): void {
  if (!audioAnalysis) {
    ui.energyBars.replaceChildren();
    ui.energyBars.hidden = true;
    ui.energyEmpty.hidden = false;
    ui.energyCaption.textContent = '';
    return;
  }
  ui.energyBars.hidden = false;
  ui.energyEmpty.hidden = true;
  const conf = audioDiagnostics ? ` · 템포 신뢰 ${Math.round(audioDiagnostics.bpmConfidence * 100)}%` : '';
  ui.energyCaption.textContent = `${audioAnalysis.bpm} BPM · 시작 ${audioAnalysis.startSeconds.toFixed(2)}s${conf}`;
  ui.energyBars.replaceChildren(
    ...audioAnalysis.bars.map((bar, i) => {
      const col = h('button', {
        className: 'energy-col',
        attrs: {
          type: 'button',
          'data-chorus': String(bar.section === 'chorus'),
          'aria-current': String(i === activeBarIndex),
          title: `${i + 1}마디 ${sectionLabels[bar.section]} · 에너지 ${Math.round(bar.energy * 100)}% · onset ${Math.round(bar.onsetDensity * 100)}% · ${bar.startSeconds.toFixed(1)}s`,
        },
      });
      const stack = h('span', { className: 'energy-stack' }, h('i', { className: 'e' }), h('i', { className: 'o' }));
      (stack.children[0] as HTMLElement).style.height = `${Math.max(2, bar.energy * 100)}%`;
      (stack.children[1] as HTMLElement).style.height = `${Math.max(2, bar.onsetDensity * 100)}%`;
      col.append(stack, h('span', { text: `${pad2(i + 1)} ${sectionLabels[bar.section]}${bar.motifId ? `·${bar.motifId}` : ''}` }));
      col.disabled = i >= routine.bars.length;
      col.addEventListener('click', () => jumpTo(i * BAR_COUNTS));
      return col;
    }),
  );
}

/* ───────────────────────────── Coaching tab ───────────────────────────── */

function offsetLabel(offset: number | null): string {
  return offset === null ? '— ms' : `${offset > 0 ? '+' : ''}${offset} ms`;
}

function setMeter(id: string, ratio: number): void {
  el<HTMLElement>(id).style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

function setKpi(valueId: string, main: string, unit = ''): void {
  const node = el<HTMLElement>(valueId);
  node.replaceChildren(main);
  if (unit) node.append(h('small', { text: unit }));
}

function renderSyncStrip(): void {
  const total = totalCounts();
  const curr = playheadInt();
  const frag = document.createDocumentFragment();

  const ruler = h('div', { className: 'sync-ruler', attrs: { 'aria-hidden': 'true' } }, h('span'));
  const rulerCells = h('div', { className: 'sync-cells' });
  rulerCells.style.setProperty('--counts', String(total));
  for (let g = 0; g < total; g++) {
    const barStart = g % BAR_COUNTS === 0;
    rulerCells.append(h('span', { text: barStart ? `B${g / BAR_COUNTS + 1}` : String((g % BAR_COUNTS) + 1), attrs: { 'data-bar-start': String(barStart && g > 0) } }));
  }
  ruler.append(rulerCells);
  frag.append(ruler);

  routine.members.forEach((member, m) => {
    const cells = h('div', { className: 'sync-cells' });
    cells.style.setProperty('--counts', String(total));
    for (let g = 0; g < total; g++) {
      const cell = report.cells[m][g];
      const tile = h('button', {
        className: 'sync-tile',
        attrs: {
          type: 'button',
          'data-g': String(g),
          'data-pose': cell.pose.status,
          'data-timing-alert': String(cell.timing.status === 'early' || cell.timing.status === 'late'),
          'data-bar-start': String(g % BAR_COUNTS === 0 && g > 0),
          'data-active-col': String(g === curr),
        },
      });
      const label = `${member} ${cell.barIndex + 1}마디 ${cell.countInBar}카운트 · ${cell.pose.status}${cell.timing.offsetMs !== null ? ` · ${offsetLabel(cell.timing.offsetMs)}` : ''}`;
      tile.title = label;
      tile.setAttribute('aria-label', label);
      tile.addEventListener('click', () => jumpTo(g, m));
      cells.append(tile);
    }
    frag.append(h('div', { className: 'sync-row' }, h('span', { className: 'sync-member', text: member }), cells));
  });
  ui.syncStrip.replaceChildren(frag);
}

function renderKpis(): void {
  const s = report.summary;
  const posePct = s.poseCompared ? s.poseMatched / s.poseCompared : 0;
  setKpi('#pose-summary', s.poseCompared ? `${Math.round(posePct * 100)}%` : '—', s.poseCompared ? `${s.poseMatched}/${s.poseCompared}` : '');
  setMeter('#pose-meter', posePct);
  el('#pose-sub').textContent = s.poseCompared ? `불일치 ${s.poseCompared - s.poseMatched}셀 · ${mode === 'reference' ? '기준 안무' : '팀 다수'} 대비` : '관찰 자세가 없습니다';

  const timingPct = s.timingCompared ? s.timingWithinTolerance / s.timingCompared : 0;
  const waveIssues = report.bars.filter((b) => b.waveAnalysis && b.waveAnalysis.status !== 'ok' && b.waveAnalysis.status !== 'insufficient').length;
  setKpi('#timing-summary', s.timingCompared ? `${Math.round(timingPct * 100)}%` : '—', s.timingCompared ? `±${report.timingToleranceMs}ms` : '');
  setMeter('#timing-meter', timingPct);
  el('#timing-sub').textContent = `허용 ${s.timingWithinTolerance}/${s.timingCompared} · 파도 ${s.waveBarsEvaluated}마디 평가${waveIssues ? ` · 이상 ${waveIssues}` : ''}`;

  setKpi('#formation-summary', String(s.formationAlerts), `/${routine.bars.length}마디 주의`);
  setMeter('#formation-meter', s.formationAlerts / routine.bars.length);
  el('#formation-sub').textContent = s.formationAlerts ? `도착 허용 ±${report.formationToleranceM}m · 경로·속도·박자 포함` : '경로·도착·박자 모두 양호';

  const guarded = s.abstainedCount + s.overriddenCount;
  setKpi('#safety-summary', `${s.abstainedCount}·${s.overriddenCount}`, '보류·허용');
  setMeter('#safety-meter', guarded / Math.max(1, s.poseCompared + guarded));
  el('#safety-sub').textContent = `오경보 ${s.falseAlarmsPrevented}건 방지 · 신뢰도 < ${report.minConfidence}`;
}

function renderRetry(): void {
  if (!attempt1Snapshot) {
    ui.retryBanner.dataset.active = 'false';
    ui.retryChips.replaceChildren();
    ui.retrySummary.textContent = '1차 시도를 저장한 뒤 관찰값을 수정하거나 시나리오 2를 불러오면 교정 변화를 비교합니다.';
    return;
  }
  const diff = compareRoutineReports(attempt1Snapshot, report);
  ui.retryBanner.dataset.active = 'true';
  ui.retryChips.replaceChildren(
    h('span', { className: 'chip emerald', text: `해결 ${diff.resolvedIssues.length}` }),
    h('span', { className: 'chip amber', text: `유지 ${diff.persistingIssues.length}` }),
    h('span', { className: 'chip coral', text: `신규 ${diff.newlyIntroducedIssues.length}` }),
  );
  ui.retrySummary.textContent = diff.summaryLines[1] ?? '';
}

function openEditor(memberIndex: number, globalIndex: number, evalCell: RoutineCellEvaluation): void {
  editing = { memberIndex, globalIndex };
  focusMember = memberIndex;
  const existing = observations[memberIndex][globalIndex];
  ui.editExample.hidden = !(syntheticScenario !== null && existing !== null && !manualCells.has(`${memberIndex}-${globalIndex}`));
  ui.editTitle.textContent = `${routine.members[memberIndex]} · ${evalCell.barIndex + 1}마디 ${evalCell.countInBar}카운트`;
  const target = evalCell.pose.expected;
  ui.editTarget.textContent = target
    ? `${mode === 'reference' ? '기준 안무' : '팀 다수'} 기대 자세 · ${poseLabels[target]}`
    : '이 카운트의 비교 목표가 없습니다.';
  ui.editPose.value = existing?.pose ?? '';
  ui.editTiming.value = existing?.timingOffsetMs != null ? String(existing.timingOffsetMs) : '';
  ui.editConfidence.value = existing?.confidence != null ? String(existing.confidence) : '0.90';
  ui.editOccluded.checked = Boolean(existing?.occluded);
  ui.editIdSwitch.checked = Boolean(existing?.idSwitchRisk);
  const ov = overrides.find((o) => o.barIndex === evalCell.barIndex && o.memberIndex === memberIndex && o.countInBar === evalCell.countInBar);
  ui.editOverride.checked = Boolean(ov);
  ui.editOverrideReason.value = ov?.reason ?? '리더 의도 변형';
  ui.editOverrideReasonWrap.hidden = !ui.editOverride.checked;
  ui.editDialog.showModal();
  drawStage();
}

function renderEvalGrid(): void {
  const barStart = activeBarIndex * BAR_COUNTS;
  const bar = routine.bars[activeBarIndex];
  ui.evalGridTitle.textContent = `BAR ${pad2(activeBarIndex + 1)} 평가 그리드 · ${patternLabels[bar.pattern]}`;
  headerRow(ui.obsHead, '단원 · 역할');
  const body = document.createDocumentFragment();
  routine.members.forEach((member, memberIndex) => {
    const role = routineRoleForMember(bar, memberIndex, routine.members.length);
    const row = h('tr');
    row.append(h('th', { className: 'row-label', attrs: { scope: 'row' } }, h('span', { className: 'member-label' }, member, h('small', { text: role.roleLabel }))));
    for (let col = 0; col < BAR_COUNTS; col++) {
      const g = barStart + col;
      const planned = expanded.cells[memberIndex][g];
      const evalCell = report.cells[memberIndex][g];
      const btn = h('button', { className: 'obs-cell', attrs: { type: 'button', 'data-col': String(col), 'data-position': `${memberIndex}-${col}` } });
      if (!planned) {
        btn.textContent = '진입 전';
        btn.disabled = true;
      } else {
        btn.dataset.pose = evalCell.pose.status;
        btn.dataset.timing = evalCell.timing.status;
        const obsText =
          evalCell.pose.status === 'abstained'
            ? `보류 · ${evalCell.pose.abstentionReason}`
            : evalCell.pose.status === 'overridden'
              ? `의도 · ${evalCell.pose.overrideReason}`
              : `관찰 · ${evalCell.pose.observed ? poseLabels[evalCell.pose.observed] : '미기록'}`;
        btn.append(
          h('span', { className: 'planned', text: poseLabels[planned.pose] }),
          h('span', { className: 'footwork', text: planned.tailCarry ? `파도 꼬리 (${planned.sourceBarIndex + 1}마디)` : stepLabels[planned.step] }),
          h('span', { className: 'observation-value', text: obsText }),
          h('span', { className: 'ms', text: offsetLabel(evalCell.timing.offsetMs) }),
        );
        btn.title = `${member} ${activeBarIndex + 1}마디 ${col + 1}카운트 — ${obsText}`;
        btn.addEventListener('click', () => openEditor(memberIndex, g, evalCell));
      }
      row.append(h('td', {}, btn));
    }
    body.append(row);
  });
  ui.observationsBody.replaceChildren(body);
}

function renderBarDiagnostics(): void {
  const summary = report.bars[activeBarIndex];
  const w = summary.waveAnalysis;
  ui.waveCard.hidden = !w;
  if (w) {
    const stat = (label: string, value: string, bad: boolean) =>
      h('span', { className: 'wave-stat', attrs: { 'data-bad': String(bad) } }, label, h('b', { text: value }));
    ui.waveStats.replaceChildren(
      stat('진입 순서', w.orderCorrect ? '정상' : `역전 ${w.orderInversions}`, !w.orderCorrect),
      stat('간격 편차', w.intervalSpreadMs !== null ? `±${w.intervalSpreadMs}ms` : '—', w.status === 'spacing-drift'),
      stat('음악 대비', w.globalMusicOffsetMs !== null ? `${w.globalMusicOffsetMs > 0 ? '+' : ''}${w.globalMusicOffsetMs}ms` : '—', w.status === 'global-shift'),
    );
    ui.waveDiagnosis.textContent = w.diagnosis;
  }
  const fObs = formationObservations.find((f) => f.barIndex === activeBarIndex);
  if (document.activeElement !== ui.arrivalOffset) {
    ui.arrivalOffset.value = fObs?.arrivalOffsetMs != null ? String(fObs.arrivalOffsetMs) : '';
  }
  ui.formationDetail.textContent = summary.formationEval.summary;
  ui.formationDetail.dataset.alert = String(summary.formationEval.hasAlert);
}

function renderDrills(): void {
  const frag = document.createDocumentFragment();
  for (const card of report.drillCards) {
    const li = h('li', { className: 'drill-card', attrs: { 'data-category': card.category, tabindex: '0', role: 'button' } });
    li.append(
      h('span', { className: 'drill-top' }, h('span', { className: 'drill-cat', text: drillCategoryLabels[card.category] ?? card.category }), h('strong', { text: card.title })),
      h('span', { className: 'detail', text: card.detail }),
      h('span', { className: 'targets', text: `대상 · ${card.targetMembers.join(', ')}` }),
    );
    const go = () => jumpTo(card.barIndex * BAR_COUNTS);
    li.addEventListener('click', go);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go();
      }
    });
    frag.append(li);
  }
  ui.drillList.replaceChildren(frag);
  ui.drillList.hidden = report.drillCards.length === 0;
  ui.drillEmpty.hidden = report.drillCards.length > 0;
  ui.drillEmpty.textContent =
    report.summary.poseCompared || report.summary.timingCompared
      ? '현재 기록된 범위에서 교정이 필요한 항목이 없습니다.'
      : '관찰값을 입력하거나 CV 포즈 JSON을 불러오면 근거 기반 드릴 카드가 표시됩니다.';
}

function renderEvaluation(): void {
  const hasExample =
    syntheticScenario !== null &&
    observations.some((row, m) => row.some((cell, g) => cell !== null && !manualCells.has(`${m}-${g}`)));
  ui.observationStatus.textContent = hasExample
    ? syntheticScenario === 'wave-delay'
      ? '합성 시나리오 1 · 파도 전체 지연 + 3마디 대형 이탈 + 가림 보류 예시 (실측 아님)'
      : '합성 시나리오 2 · 교정 후 재시도 예시 (실측 아님)'
    : '직접 입력하거나 불러온 관찰값으로 평가 중입니다.';
  ui.modeReference.setAttribute('aria-checked', String(mode === 'reference'));
  ui.modeConsensus.setAttribute('aria-checked', String(mode === 'consensus'));
  renderSyncStrip();
  renderKpis();
  renderRetry();
  renderEvalGrid();
  renderBarDiagnostics();
  renderDrills();
}

/* ───────────────────────────── Routine lifecycle ───────────────────────────── */

function syncFormFromRoutine(target: Routine): void {
  ui.titleInput.value = target.title;
  ui.bpmInput.value = String(target.bpm);
  const bars = String(target.bars.length);
  if (![...ui.barCountInput.options].some((o) => o.value === bars)) {
    ui.barCountInput.add(new Option(`${bars}마디 (${target.bars.length * BAR_COUNTS})`, bars));
  }
  ui.barCountInput.value = bars;
  ui.membersInput.value = target.members.join(', ');
  importedMembers = { text: ui.membersInput.value, names: [...target.members] };
}

function applyNewRoutine(next: Routine, message: string, scenario: Scenario | null): void {
  stopPlayback();
  setRoutine(next);
  activeBarIndex = 0;
  playheadFloat = 0;
  focusMember = null;
  locks.upper.clear();
  locks.lower.clear();
  overrides = [];
  attempt1Snapshot = null;
  manualCells.clear();
  syntheticScenario = scenario;
  observations = scenario ? buildScenarioObservations(next, scenario) : blankObservations(next);
  formationObservations = scenario ? buildScenarioFormations(next, scenario) : [];
  syncFormFromRoutine(next);
  seekTo(0);
  refresh();
  toast(message);
}

function formValues() {
  const title = ui.titleInput.value.trim();
  const bpm = ui.bpmInput.valueAsNumber;
  const members =
    importedMembers?.text === ui.membersInput.value
      ? importedMembers.names
      : ui.membersInput.value.split(/[,\n]/).map((n) => n.trim()).filter(Boolean);
  const seed = ui.seedInput.value.trim();
  const barCount = Number(ui.barCountInput.value);
  const difficulty = ui.difficultyInput.value as Difficulty;
  if (!title) throw new Error('루틴 제목을 입력하세요.');
  if (!audioAnalysis && (!Number.isFinite(bpm) || bpm <= 0)) throw new Error('유효한 양수 템포를 입력하세요.');
  if (!members.length || new Set(members).size !== members.length) {
    throw new Error('팀원 이름을 하나 이상, 중복 없이 입력해 주세요.');
  }
  if (!seed) throw new Error('생성 시드를 입력하세요.');
  return { title, bpm, members, seed, barCount, difficulty };
}

function routineFromAudio(analysis: AudioAnalysisResult, members: readonly string[], seed: string, title?: string, maxBars?: number): Routine {
  return generateRoutineFromAudio(analysis, {
    seed,
    members,
    difficulty: ui.difficultyInput.value as Difficulty,
    title,
    maxBars: Math.min(maxBars ?? analysis.bars.length, analysis.bars.length),
  });
}

/* ───────────────────────────── Music input ───────────────────────────── */

function setMusicBusy(text: string): void {
  audioBusy = true;
  ui.musicPill.dataset.state = 'busy';
  ui.musicStatus.textContent = text;
}

function adoptAnalysis(analysis: AudioAnalysisResult, diagnostics: AudioAnalysisDiagnostics | null, sourceLabel: string): void {
  audioAnalysis = analysis;
  audioDiagnostics = diagnostics;
  activePreset = null;
  const members = importedMembers?.names ?? routine.members;
  const seed = ui.seedInput.value.trim() || 'audio-2026';
  const next = routineFromAudio(analysis, members, seed);
  if (transport.loaded && prefs.metronome) setPref('metronome', false);
  applyNewRoutine(
    next,
    `${sourceLabel}: ${analysis.bpm} BPM · ${analysis.bars.length}마디 · 후렴 ${analysis.bars.filter((b) => b.section === 'chorus').length}마디로 안무를 생성했습니다.`,
    null,
  );
}

async function loadAudioFile(file: File): Promise<void> {
  if (audioBusy || !confirmReplacement()) return;
  stopPlayback();
  setMusicBusy(`분석 중 · ${file.name}`);
  try {
    const { analysis, diagnostics } = await analyzeAudioFile(file);
    transport.load(file);
    audioBusy = false;
    adoptAnalysis(analysis, diagnostics, '음원 분석 완료');
  } catch (error) {
    audioBusy = false;
    renderCommandBar();
    ui.musicPill.dataset.state = 'error';
    ui.musicStatus.textContent = '분석 실패 · 다시 선택';
    toast(error instanceof Error ? error.message : '음원을 분석할 수 없습니다.', true);
  }
}

function loadAnalysisJson(raw: unknown): void {
  const analysis = parseAudioAnalysis(raw);
  if (!confirmReplacement()) return;
  stopPlayback();
  transport.unload();
  adoptAnalysis(analysis, null, '분석 JSON 적용');
}

function clearMusic(): void {
  stopPlayback();
  transport.unload();
  audioAnalysis = null;
  audioDiagnostics = null;
  ui.musicPop.hidePopover();
  refresh();
  toast('음원 연결을 해제했습니다. 현재 안무는 유지됩니다.');
}

/* ───────────────────────────── Sessions & CV ───────────────────────────── */

function loadSessionText(text: string): void {
  let loadedRoutine: Routine;
  let loadedObs: ObservationGrid;
  let loadedFormations: RoutineFormationObservation[] = [];
  let loadedOverrides: RoutineSessionOverride[] = [];
  let version = 2;
  try {
    const v2 = parseRoutineSession(text);
    loadedRoutine = v2.routine;
    loadedObs = v2.observations;
    loadedFormations = v2.formationObservations ?? [];
    loadedOverrides = v2.overrides ?? [];
  } catch (v2Error) {
    let v1;
    try {
      v1 = parseSession(text);
    } catch {
      throw v2Error;
    }
    version = 1;
    loadedRoutine = parseRoutine({
      title: '불러온 1마디 세션',
      bpm: v1.bar.bpm,
      members: v1.bar.members,
      bars: [{ section: 'chorus', motifId: null, pattern: v1.bar.pattern, formation: 'line', transitionCounts: 0, upper: v1.bar.upper, lower: v1.bar.lower }],
    });
    loadedObs = v1.observations;
  }
  if (!confirmReplacement()) return;
  stopPlayback();
  activePreset = null;
  setRoutine(loadedRoutine);
  observations = loadedObs;
  formationObservations = loadedFormations;
  overrides = loadedOverrides;
  syntheticScenario = null;
  manualCells.clear();
  loadedObs.forEach((row, m) => row.forEach((cell, g) => cell && manualCells.add(`${m}-${g}`)));
  activeBarIndex = 0;
  focusMember = null;
  attempt1Snapshot = null;
  locks.upper.clear();
  locks.lower.clear();
  syncFormFromRoutine(routine);
  seekTo(0);
  refresh();
  const syncNote = audioAnalysis && transport.loaded && !audioSynced() ? ' (BPM이 달라 음원 동기화는 해제됨)' : '';
  toast(`세션 v${version}을 불러왔습니다${syncNote}.`);
}

function importCvText(text: string): void {
  const result = parseCvTrackImport(text, routine.members.length, totalCounts());
  if (!confirmReplacement()) return;
  if (syntheticScenario) formationObservations = [];
  observations = result.observations;
  syntheticScenario = null;
  manualCells.clear();
  observations.forEach((row, m) => row.forEach((cell, g) => cell && manualCells.add(`${m}-${g}`)));
  attempt1Snapshot = null;
  setTab('eval');
  refresh();
  const { detector, glitchesRepaired, abstainedCells, idSwitchRiskCells } = result.summary;
  const labelNote = result.memberLabels.length !== routine.members.length ? ` · 트랙 ${result.memberLabels.length}/${routine.members.length}명` : '';
  toast(`CV 포즈(${detector}) 적용 · 보정 ${glitchesRepaired} · 보류 ${abstainedCells} · ID 위험 ${idSwitchRiskCells}${labelNote}`);
}

function saveText(content: string, mime: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = h('a', { attrs: { href: url, download: filename } });
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function readJsonFile(file: File): Promise<{ text: string; json: unknown }> {
  const text = await file.text();
  try {
    return { text, json: JSON.parse(text) as unknown };
  } catch {
    throw new SyntaxError(`${file.name}: 유효한 JSON이 아닙니다.`);
  }
}

async function routeDroppedFile(file: File): Promise<void> {
  const name = file.name.toLowerCase();
  if (file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/.test(name)) {
    await loadAudioFile(file);
    return;
  }
  if (file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/.test(name)) {
    loadVideo(file);
    return;
  }
  const { text, json } = await readJsonFile(file);
  const schema = json && typeof json === 'object' ? (json as Record<string, unknown>).schema : undefined;
  const version = json && typeof json === 'object' ? (json as Record<string, unknown>).version : undefined;
  if (schema === 'kc-audio-analysis-v1') loadAnalysisJson(json);
  else if (schema === 'kc-pose-track-v2') importCvText(text);
  else if (version === 1 || version === 2) loadSessionText(text);
  else throw new TypeError('인식할 수 없는 JSON입니다 (kc-audio-analysis-v1 · kc-pose-track-v2 · 세션 v1/v2 지원).');
}

/* ───────────────────────────── Video ───────────────────────────── */

function removeVideo(): void {
  ui.video.pause();
  ui.video.removeAttribute('src');
  ui.video.load();
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = null;
  videoStartSeconds = null;
  ui.video.hidden = true;
  ui.videoClear.hidden = true;
  ui.videoSyncStart.hidden = true;
  ui.videoSyncClear.hidden = true;
  ui.videoSyncStatus.textContent = '';
  ui.videoMessage.textContent = '';
}

function loadVideo(file: File): void {
  removeVideo();
  videoUrl = URL.createObjectURL(file);
  ui.video.src = videoUrl;
  ui.video.hidden = false;
  ui.videoClear.hidden = false;
  ui.videoSyncStart.hidden = false;
  ui.videoDrawer.open = true;
  setTab('eval');
}

/* ───────────────────────────── Tabs, prefs, shortcuts ───────────────────────────── */

function setTab(tab: 'gen' | 'eval', updateHash = true): void {
  const isEval = tab === 'eval';
  ui.tabGen.setAttribute('aria-selected', String(!isEval));
  ui.tabEval.setAttribute('aria-selected', String(isEval));
  ui.tabGen.tabIndex = isEval ? -1 : 0;
  ui.tabEval.tabIndex = isEval ? 0 : -1;
  ui.panelGen.hidden = isEval;
  ui.panelEval.hidden = !isEval;
  if (updateHash && location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
}

function tabFromHash(): 'gen' | 'eval' {
  return location.hash === '#eval' ? 'eval' : 'gen';
}

type PrefKey = keyof typeof prefs;
const prefButtons: Record<PrefKey, HTMLButtonElement> = {
  loopBar: ui.loopToggle,
  metronome: ui.metronomeToggle,
  overlay: ui.overlayToggle,
  motifSync: ui.motifSync,
  patternLock: ui.patternLock,
  formationLock: ui.formationLock,
};

function setPref(key: PrefKey, value: boolean): void {
  prefs[key] = value;
  prefButtons[key].setAttribute('aria-pressed', String(value));
  if (key === 'overlay') drawStage();
  if (key === 'loopBar' && value) {
    const bar = Math.floor(playheadInt() / BAR_COUNTS);
    if (bar !== activeBarIndex) {
      activeBarIndex = bar;
      refresh();
    }
  }
}

(Object.keys(prefButtons) as PrefKey[]).forEach((key) => {
  prefButtons[key].addEventListener('click', () => setPref(key, !prefs[key]));
});

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName));
}

document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || ui.editDialog.open || isTypingTarget(event.target)) return;
  if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    togglePlayback();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    stepPlayhead(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    stepPlayhead(1);
  } else if (event.key === 'l' || event.key === 'L') setPref('loopBar', !prefs.loopBar);
  else if (event.key === 'm' || event.key === 'M') setPref('metronome', !prefs.metronome);
  else if (event.key === 'o' || event.key === 'O') setPref('overlay', !prefs.overlay);
});

for (const tabEl of [ui.tabGen, ui.tabEval]) {
  tabEl.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = tabEl === ui.tabGen ? ui.tabEval : ui.tabGen;
    setTab(next === ui.tabEval ? 'eval' : 'gen');
    next.focus();
  });
  tabEl.addEventListener('click', (event) => {
    event.preventDefault();
    setTab(tabEl === ui.tabEval ? 'eval' : 'gen');
  });
}
window.addEventListener('hashchange', () => setTab(tabFromHash(), false));

/* ───────────────────────────── Event wiring ───────────────────────────── */

ui.playToggle.addEventListener('click', togglePlayback);
el<HTMLButtonElement>('#step-prev').addEventListener('click', () => stepPlayhead(-1));
el<HTMLButtonElement>('#step-next').addEventListener('click', () => stepPlayhead(1));

document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const presetId = btn.dataset.preset as RoutinePresetId;
    if (!confirmReplacement()) return;
    const preset = ROUTINE_PRESETS[presetId];
    ui.seedInput.value = `${presetId}-2026`;
    try {
      const next = audioAnalysis
        ? routineFromAudio(audioAnalysis, preset.members, ui.seedInput.value, preset.title)
        : generateRoutine({ seed: ui.seedInput.value, preset: presetId, difficulty: ui.difficultyInput.value as Difficulty });
      activePreset = presetId;
      applyNewRoutine(
        next,
        audioAnalysis ? `${preset.label} 인원으로 음원 기반 안무를 생성했습니다.` : `${preset.label} 프리셋을 불러왔습니다.`,
        'wave-delay',
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : '프리셋을 불러올 수 없습니다.', true);
    }
  });
});

ui.settingsForm.addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const vals = formValues();
    if (!confirmReplacement()) return;
    const next = audioAnalysis
      ? routineFromAudio(audioAnalysis, vals.members, vals.seed, vals.title, vals.barCount)
      : generateRoutine({ title: vals.title, bpm: vals.bpm, members: vals.members, seed: vals.seed, barCount: vals.barCount, difficulty: vals.difficulty });
    activePreset = null;
    ui.settingsPop.hidePopover();
    applyNewRoutine(next, audioAnalysis ? '음원 구조에 맞춰 새 안무를 생성했습니다.' : '새 다중 마디 안무를 생성했습니다.', null);
  } catch (error) {
    toast(error instanceof Error ? error.message : '안무를 생성할 수 없습니다.', true);
  }
});

function updateActiveBarField(mutator: (draft: RoutineBar) => void): void {
  const nextBars = routine.bars.map((bar, idx) => {
    if (idx !== activeBarIndex) return { ...bar };
    const clone = structuredClone(bar);
    mutator(clone);
    if (clone.pattern === 'canon' && !clone.waveDirection) clone.waveDirection = 'left-to-right';
    if (clone.pattern !== 'canon') delete clone.waveDirection;
    return clone;
  });
  try {
    setRoutine(parseRoutine({ ...routine, bars: nextBars }));
  } catch (error) {
    toast(error instanceof Error ? error.message : '마디를 수정할 수 없습니다.', true);
  }
  refresh();
}

ui.barSection.addEventListener('change', () => updateActiveBarField((b) => (b.section = ui.barSection.value as SectionType)));
ui.barMotif.addEventListener('change', () => updateActiveBarField((b) => (b.motifId = ui.barMotif.value || null)));
ui.barPattern.addEventListener('change', () => updateActiveBarField((b) => (b.pattern = ui.barPattern.value as RoutinePattern)));
ui.barWave.addEventListener('change', () => updateActiveBarField((b) => (b.waveDirection = ui.barWave.value as WaveDirection)));
ui.barFormation.addEventListener('change', () => updateActiveBarField((b) => (b.formation = ui.barFormation.value as FormationTemplate)));
ui.barTransition.addEventListener('change', () => updateActiveBarField((b) => (b.transitionCounts = Number(ui.barTransition.value))));

el<HTMLButtonElement>('#regenerate').addEventListener('click', () => {
  try {
    const seed = ui.seedInput.value.trim() || 'kc';
    setRoutine(
      regenerateRoutineBar(routine, activeBarIndex, {
        seed: `${seed}-${Date.now()}`,
        difficulty: ui.difficultyInput.value as Difficulty,
        locks: { upper: [...locks.upper], lower: [...locks.lower], pattern: prefs.patternLock, formation: prefs.formationLock },
        motifSync: prefs.motifSync,
      }),
    );
    refresh();
    toast(`${activeBarIndex + 1}마디를 잠금 조건에 맞춰 다시 생성했습니다.`);
  } catch (error) {
    toast(error instanceof Error ? error.message : '마디를 다시 생성할 수 없습니다.', true);
  }
});

ui.arrivalOffset.addEventListener('change', () => {
  const offset = ui.arrivalOffset.value !== '' && Number.isFinite(ui.arrivalOffset.valueAsNumber) ? ui.arrivalOffset.valueAsNumber : null;
  const existing = formationObservations.find((f) => f.barIndex === activeBarIndex);
  if (existing) existing.arrivalOffsetMs = offset;
  else if (offset !== null) formationObservations.push({ barIndex: activeBarIndex, arrivalOffsetMs: offset });
  refresh();
});

el<HTMLButtonElement>('#download').addEventListener('click', () => {
  saveText(exportRoutineSheet(routine), 'text/markdown;charset=utf-8', 'kc-studio-routine-sheet.md');
  toast('동아리 8카운트 동작표(.md)를 내보냈습니다.');
});

el<HTMLButtonElement>('#save-session').addEventListener('click', () => {
  try {
    const json = serializeRoutineSession({ routine, observations: realObservations(), formationObservations, overrides });
    saveText(json, 'application/json;charset=utf-8', 'kc-studio-routine-session.json');
    toast('세션 v2 JSON을 저장했습니다.');
  } catch (error) {
    toast(error instanceof Error ? error.message : '세션을 저장할 수 없습니다.', true);
  }
});

function bindFileInput(input: HTMLInputElement, handler: (file: File) => Promise<void> | void): void {
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      await handler(file);
    } catch (error) {
      toast(error instanceof Error ? error.message : '파일을 열 수 없습니다.', true);
    }
  });
}

ui.openSession.addEventListener('click', () => ui.sessionFile.click());
bindFileInput(ui.sessionFile, async (file) => loadSessionText(await file.text()));
el<HTMLButtonElement>('#audio-file-btn').addEventListener('click', () => {
  ui.musicPop.hidePopover();
  ui.audioFile.click();
});
el<HTMLButtonElement>('#analysis-file-btn').addEventListener('click', () => {
  ui.musicPop.hidePopover();
  ui.analysisFile.click();
});
ui.musicClear.addEventListener('click', clearMusic);
ui.musicPop.addEventListener('beforetoggle', () => {
  const rect = ui.musicPill.getBoundingClientRect();
  ui.musicPop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 336))}px`;
  ui.musicPop.style.top = `${rect.bottom + 6}px`;
});
bindFileInput(ui.audioFile, loadAudioFile);
bindFileInput(ui.analysisFile, async (file) => loadAnalysisJson((await readJsonFile(file)).json));
el<HTMLButtonElement>('#cv-import-btn').addEventListener('click', () => ui.cvFile.click());
bindFileInput(ui.cvFile, async (file) => importCvText(await file.text()));

ui.audioEl.addEventListener('error', () => {
  if (transport.loaded) toast('이 브라우저에서 재생할 수 없는 음원 형식입니다. 분석 결과는 유지됩니다.', true);
});

// Drag & drop anywhere
let dragDepth = 0;
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
document.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  document.body.dataset.dragging = 'true';
});
document.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
document.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) document.body.dataset.dragging = 'false';
});
document.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.dataset.dragging = 'false';
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  routeDroppedFile(file).catch((error: unknown) => toast(error instanceof Error ? error.message : '파일을 열 수 없습니다.', true));
});

function setMode(next: 'reference' | 'consensus'): void {
  if (mode === next) return;
  mode = next;
  refresh();
}
ui.modeReference.addEventListener('click', () => setMode('reference'));
ui.modeConsensus.addEventListener('click', () => setMode('consensus'));
for (const seg of [ui.modeReference, ui.modeConsensus]) {
  seg.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const target = seg === ui.modeReference ? ui.modeConsensus : ui.modeReference;
    setMode(target === ui.modeReference ? 'reference' : 'consensus');
    target.focus();
  });
}

function loadScenario(scenario: Scenario): void {
  if (!confirmReplacement()) return;
  syntheticScenario = scenario;
  manualCells.clear();
  observations = buildScenarioObservations(routine, scenario);
  formationObservations = buildScenarioFormations(routine, scenario);
  refresh();
}
el<HTMLButtonElement>('#load-demo').addEventListener('click', () => loadScenario('wave-delay'));
el<HTMLButtonElement>('#load-retry-demo').addEventListener('click', () => loadScenario('retry-improved'));
el<HTMLButtonElement>('#reset-observations').addEventListener('click', () => {
  if (!confirmReplacement()) return;
  syntheticScenario = null;
  manualCells.clear();
  overrides = [];
  formationObservations = [];
  observations = blankObservations(routine);
  attempt1Snapshot = null;
  refresh();
});
el<HTMLButtonElement>('#snapshot-attempt1').addEventListener('click', () => {
  attempt1Snapshot = report;
  refresh();
  toast('현재 평가를 1차 시도로 저장했습니다. 이후 변경과 비교합니다.');
});

// Cell editor
ui.editOverride.addEventListener('change', () => {
  ui.editOverrideReasonWrap.hidden = !ui.editOverride.checked;
});

function commitEdit(clear: boolean): void {
  if (!editing) return;
  const { memberIndex, globalIndex } = editing;
  const barIndex = Math.floor(globalIndex / BAR_COUNTS);
  const countInBar = (globalIndex % BAR_COUNTS) + 1;
  overrides = overrides.filter((o) => !(o.barIndex === barIndex && o.memberIndex === memberIndex && o.countInBar === countInBar));

  if (clear) {
    observations[memberIndex][globalIndex] = null;
  } else {
    const pose = (ui.editPose.value as RoutinePose | '') || null;
    const timingOffsetMs = ui.editTiming.value !== '' && Number.isFinite(ui.editTiming.valueAsNumber) ? ui.editTiming.valueAsNumber : null;
    const confidence =
      ui.editConfidence.value !== '' && Number.isFinite(ui.editConfidence.valueAsNumber)
        ? Math.max(0, Math.min(1, ui.editConfidence.valueAsNumber))
        : null;
    const occluded = ui.editOccluded.checked;
    const idSwitchRisk = ui.editIdSwitch.checked;
    observations[memberIndex][globalIndex] =
      pose !== null || timingOffsetMs !== null || confidence !== null || occluded || idSwitchRisk
        ? { pose, timingOffsetMs, confidence, occluded, idSwitchRisk }
        : null;
    if (ui.editOverride.checked) {
      overrides.push({ barIndex, memberIndex, countInBar, reason: ui.editOverrideReason.value.trim() || '리더 의도 변형' });
    }
  }
  manualCells.add(`${memberIndex}-${globalIndex}`);
  ui.editDialog.close();
  refresh();
  document.querySelector<HTMLButtonElement>(`button[data-position="${memberIndex}-${countInBar - 1}"]`)?.focus({ preventScroll: true });
}

el<HTMLFormElement>('#edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  commitEdit(false);
});
el<HTMLButtonElement>('#edit-clear').addEventListener('click', () => commitEdit(true));
el<HTMLButtonElement>('#cancel-edit').addEventListener('click', () => ui.editDialog.close());
el<HTMLButtonElement>('#cancel-edit-x').addEventListener('click', () => ui.editDialog.close());
ui.editDialog.addEventListener('close', () => {
  editing = null;
});
ui.editDialog.addEventListener('click', (e) => {
  if (e.target === ui.editDialog) ui.editDialog.close();
});

// Video drawer
ui.videoInput.addEventListener('change', () => {
  const file = ui.videoInput.files?.[0];
  if (file) loadVideo(file);
});
ui.video.addEventListener('error', () => {
  if (videoUrl) ui.videoMessage.textContent = '이 브라우저에서 재생할 수 없는 영상입니다.';
});
ui.videoSyncStart.addEventListener('click', () => {
  videoStartSeconds = Number.isFinite(ui.video.currentTime) ? ui.video.currentTime : 0;
  ui.videoSyncClear.hidden = false;
  ui.videoSyncStatus.textContent = `1카운트 = ${videoStartSeconds.toFixed(2)}s · 스텝·히트맵 이동 시 영상이 따라갑니다`;
  syncVideoToPlayhead();
});
ui.videoSyncClear.addEventListener('click', () => {
  videoStartSeconds = null;
  ui.videoSyncClear.hidden = true;
  ui.videoSyncStatus.textContent = '';
});
ui.videoClear.addEventListener('click', () => {
  removeVideo();
  ui.videoInput.value = '';
});

/* ───────────────────────────── Boot ───────────────────────────── */

ROUTINE_POSES.forEach((pose) => ui.editPose.add(new Option(poseLabels[pose], pose)));
ui.lcdDots.replaceChildren(...Array.from({ length: BAR_COUNTS }, () => h('i')));
ui.seedInput.value = 'elka-5-front-2026';
(Object.keys(prefButtons) as PrefKey[]).forEach((key) => prefButtons[key].setAttribute('aria-pressed', String(prefs[key])));
syncFormFromRoutine(routine);
setTab(tabFromHash(), false);
setPlayingUi(false);
refresh();
