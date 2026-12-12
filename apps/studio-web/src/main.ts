import {
  BAR_COUNTS,
  FORMATION_TEMPLATES,
  ROUTINE_PATTERNS,
  ROUTINE_POSES,
  ROUTINE_STEPS,
  WAVE_DIRECTIONS,
  analyzeFormationTransition,
  expandRoutine,
  formationPositions,
  parseAudioAnalysis,
  parseCvTrackImport,
  parseRoutine,
  parseRoutineSession,
  serializeRoutineSession,
  type AudioAnalysisResult,
  type CvOverlayDancer,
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
  type WaveDirection,
} from '../../../packages/shared-domain/src/index.ts';
import { parseSession } from '../../../packages/shared-domain/src/session.ts';
import {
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
  type RoutineDrillCard,
  type RoutineEvaluationReport,
} from '../../../packages/kc-eval/src/index.ts';
import { AudioTransport, analyzeAudioFile } from './audio-browser.ts';
import { poseThumbnail } from './figure.ts';
import {
  FORMATION_LABELS,
  PATTERN_HINTS,
  PATTERN_LABELS,
  SECTION_LABELS,
  STEP_LABELS,
  WAVE_LABELS,
  plainCoachText,
  poseHint,
  poseLabel,
} from './labels.ts';
import { MetronomePlayer } from './metronome.ts';
import { buildPracticeDemo } from './practice-demo.ts';
import { SONG_TEMPLATES, TEMPLATE_MEMBERS, type SongTemplateId } from './song-templates.ts';
import { frontStageMarkup, topStageMarkup } from './stage.ts';
import { VideoOverlay, type DancerJudge, type Judgement } from './video-overlay.ts';

/* ───────────────────────────── DOM ───────────────────────────── */

function el<T extends Element = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`화면 요소를 찾을 수 없어요: ${selector}`);
  return found;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; html?: string; attrs?: Record<string, string> } = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.html !== undefined) node.innerHTML = props.html;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

const ui = {
  tabGen: el<HTMLAnchorElement>('#tabGen'),
  tabEval: el<HTMLAnchorElement>('#tabEval'),
  viewGen: el('#viewGen'),
  viewEval: el('#viewEval'),
  exportSheet: el<HTMLButtonElement>('#exportSheet'),
  moreBtn: el<HTMLButtonElement>('#moreBtn'),
  moreMenu: el('#moreMenu'),
  menuSave: el<HTMLButtonElement>('#menuSave'),
  menuOpen: el<HTMLButtonElement>('#menuOpen'),
  menuSettings: el<HTMLButtonElement>('#menuSettings'),

  songCards: el('#songCards'),
  uploadSongCard: el<HTMLButtonElement>('#uploadSongCard'),
  analysisJsonBtn: el<HTMLButtonElement>('#analysisJsonBtn'),
  songStatus: el('#songStatus'),
  songStatusText: el('#songStatusText'),
  songClear: el<HTMLButtonElement>('#songClear'),

  viewFront: el<HTMLButtonElement>('#viewFront'),
  viewTop: el<HTMLButtonElement>('#viewTop'),
  frontStage: el<SVGSVGElement>('#frontStage'),
  topStage: el<SVGSVGElement>('#topStage'),
  stageCaption: el('#stageCaption'),
  playBtn: el<HTMLButtonElement>('#playBtn'),
  prevBtn: el<HTMLButtonElement>('#prevBtn'),
  nextBtn: el<HTMLButtonElement>('#nextBtn'),
  beatSlider: el<HTMLInputElement>('#beatSlider'),
  beatLabel: el('#beatLabel'),
  slowBtn: el<HTMLButtonElement>('#slowBtn'),
  clickBtn: el<HTMLButtonElement>('#clickBtn'),
  songAudio: el<HTMLAudioElement>('#songAudio'),

  barCardSection: el('#barCardSection'),
  formationChips: el('#formationChips'),
  patternChips: el('#patternChips'),
  patternHint: el('#patternHint'),
  waveRow: el('#waveRow'),
  waveChips: el('#waveChips'),
  moveChips: el('#moveChips'),
  safetyPill: el('#safetyPill'),
  regenBar: el<HTMLButtonElement>('#regenBar'),

  energyCurve: el<SVGSVGElement>('#energyCurve'),
  barChips: el('#barChips'),
  countCards: el('#countCards'),
  pickerTitle: el('#pickerTitle'),
  lockCount: el<HTMLButtonElement>('#lockCount'),
  motifSync: el<HTMLButtonElement>('#motifSync'),
  posePicker: el('#posePicker'),
  stepChips: el('#stepChips'),

  videoSource: el('#videoSource'),
  addVideoBtn: el<HTMLButtonElement>('#addVideoBtn'),
  addJsonBtn: el<HTMLButtonElement>('#addJsonBtn'),
  videoBox: el('#videoBox'),
  practiceVideo: el<HTMLVideoElement>('#practiceVideo'),
  overlayCanvas: el<HTMLCanvasElement>('#overlayCanvas'),
  videoEmpty: el('#videoEmpty'),
  emptyVideoBtn: el<HTMLButtonElement>('#emptyVideoBtn'),
  emptyJsonBtn: el<HTMLButtonElement>('#emptyJsonBtn'),
  emptyDemoBtn: el<HTMLButtonElement>('#emptyDemoBtn'),
  vPlay: el<HTMLButtonElement>('#vPlay'),
  vSlider: el<HTMLInputElement>('#vSlider'),
  vTime: el('#vTime'),
  optSkeleton: el<HTMLButtonElement>('#optSkeleton'),
  optTarget: el<HTMLButtonElement>('#optTarget'),
  optSlow: el<HTMLButtonElement>('#optSlow'),
  syncCount: el<HTMLButtonElement>('#syncCount'),

  coachSource: el('#coachSource'),
  metricPose: el('#metricPose'),
  metricPoseSub: el('#metricPoseSub'),
  metricWave: el('#metricWave'),
  metricWaveSub: el('#metricWaveSub'),
  metricHold: el('#metricHold'),
  metricHoldSub: el('#metricHoldSub'),
  drillList: el('#drillList'),
  drillEmpty: el('#drillEmpty'),
  snapshotBtn: el<HTMLButtonElement>('#snapshotBtn'),
  compareBox: el('#compareBox'),
  modeConsensus: el<HTMLButtonElement>('#modeConsensus'),
  modeReference: el<HTMLButtonElement>('#modeReference'),
  timeline: el('#timeline'),

  cellDialog: el<HTMLDialogElement>('#cellDialog'),
  cellDialogTitle: el('#cellDialogTitle'),
  cellExpected: el('#cellExpected'),
  cellPose: el<HTMLSelectElement>('#cellPose'),
  cellTiming: el<HTMLInputElement>('#cellTiming'),
  cellOccluded: el<HTMLInputElement>('#cellOccluded'),
  cellIdSwitch: el<HTMLInputElement>('#cellIdSwitch'),
  cellIntent: el<HTMLInputElement>('#cellIntent'),
  cellIntentReason: el<HTMLInputElement>('#cellIntentReason'),
  cellSave: el<HTMLButtonElement>('#cellSave'),
  cellClear: el<HTMLButtonElement>('#cellClear'),
  cellCancel: el<HTMLButtonElement>('#cellCancel'),

  settingsDialog: el<HTMLDialogElement>('#settingsDialog'),
  setMembers: el<HTMLInputElement>('#setMembers'),
  setMembersOut: el<HTMLOutputElement>('#setMembersOut'),
  setNames: el<HTMLInputElement>('#setNames'),
  setBpm: el<HTMLInputElement>('#setBpm'),
  setBpmOut: el<HTMLOutputElement>('#setBpmOut'),
  bpmNote: el('#bpmNote'),
  setBars: el<HTMLInputElement>('#setBars'),
  setBarsOut: el<HTMLOutputElement>('#setBarsOut'),
  setLevelEasy: el<HTMLButtonElement>('#setLevelEasy'),
  setLevelHard: el<HTMLButtonElement>('#setLevelHard'),
  settingsApply: el<HTMLButtonElement>('#settingsApply'),
  settingsCancel: el<HTMLButtonElement>('#settingsCancel'),

  fileAudio: el<HTMLInputElement>('#fileAudio'),
  fileAnalysis: el<HTMLInputElement>('#fileAnalysis'),
  fileSession: el<HTMLInputElement>('#fileSession'),
  fileVideo: el<HTMLInputElement>('#fileVideo'),
  fileTrack: el<HTMLInputElement>('#fileTrack'),
  dropZone: el('#dropZone'),
  toast: el('#toast'),
};

/* ───────────────────────────── State ───────────────────────────── */

type Tab = 'gen' | 'eval';
type TemplateId = RoutinePresetId | SongTemplateId;
type Grid = (RoutineSessionCellObservation | null)[][];
type EvalSource = 'none' | 'demo' | 'track' | 'session' | 'manual';

const PRESET_IDS: readonly RoutinePresetId[] = ['elka-5-front', 'wave-showcase', 'standard-32'];
const SONG_IDS: readonly SongTemplateId[] = ['jilpung', 'returns'];

let seed = 'kc-studio';
let seedCounter = 0;
let difficulty: Difficulty = 'beginner';
let template: TemplateId | null = 'elka-5-front';
let routine: Routine = generateRoutine({ seed, preset: 'elka-5-front', difficulty });
let expanded: ExpandedRoutine = expandRoutine(routine);

let audio: AudioAnalysisResult | null = null;
const transport = new AudioTransport(ui.songAudio);
const metronome = new MetronomePlayer();

let tab: Tab = 'gen';
let stageView: 'front' | 'top' = 'front';
let playhead = 0;
let playing = false;
let rafId: number | null = null;
let lastTs = 0;
let lastCount = -1;
let slowGen = false;
let slowEval = false;
let clickOn = true;

let barIndex = 0;
let countIndex = 0;
const locks = new Set<string>();
let motifSync = true;

let observations: Grid = blankGrid(routine);
let formationObservations: RoutineFormationObservation[] = [];
let overrides: RoutineSessionOverride[] = [];
let evalSource: EvalSource = 'none';
let evalMode: 'reference' | 'consensus' = 'reference';
let report: RoutineEvaluationReport | null = null;
let attempt1: RoutineEvaluationReport | null = null;

const overlay = new VideoOverlay(ui.overlayCanvas, ui.practiceVideo);
let videoUrl: string | null = null;
let videoName = '';
let videoStart = 0;
let trackBpm: number | null = null;
let editing: { m: number; g: number } | null = null;

/* ───────────────────────────── Helpers ───────────────────────────── */

function blankGrid(target: Routine): Grid {
  const total = target.bars.length * BAR_COUNTS;
  return target.members.map(() => Array<RoutineSessionCellObservation | null>(total).fill(null));
}

function totalCounts(): number {
  return expanded.totalCounts;
}

function countAt(beat = playhead): number {
  return Math.max(0, Math.min(totalCounts() - 1, Math.floor(beat)));
}

function positionText(g: number): string {
  return `${Math.floor(g / BAR_COUNTS) + 1}마디 · ${(g % BAR_COUNTS) + 1}카운트`;
}

function hasEvalData(): boolean {
  return observations.some((row) => row.some((cell) => cell !== null));
}

function audioSynced(): boolean {
  return audio !== null && transport.loaded && Math.abs(audio.bpm - routine.bpm) < 0.01;
}

let toastTimer = 0;
function toast(message: string, error = false): void {
  ui.toast.textContent = message;
  ui.toast.dataset.error = String(error);
  ui.toast.dataset.show = 'true';
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (ui.toast.dataset.show = 'false'), error ? 5500 : 3000);
}

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  console.error(error);
  return /[가-힣]/.test(message) ? message : '파일 내용을 읽지 못했어요. 올바른 파일인지 확인해 주세요.';
}

function guard<A extends unknown[]>(fn: (...args: A) => unknown): (...args: A) => void {
  return (...args: A) => {
    try {
      const result = fn(...args);
      if (result instanceof Promise) result.catch((e: unknown) => toast(friendlyError(e), true));
    } catch (e) {
      toast(friendlyError(e), true);
    }
  };
}

function pressed(button: HTMLElement, on: boolean): void {
  button.setAttribute('aria-pressed', String(on));
}

const thumbCache = new Map<string, string>();
function thumb(pose: RoutinePose, step: RoutineStep = 'hold'): string {
  const key = `${pose}|${step}`;
  let svg = thumbCache.get(key);
  if (!svg) {
    svg = poseThumbnail(pose, step);
    thumbCache.set(key, svg);
  }
  return svg;
}

function saveText(content: string, mime: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = h('a', { attrs: { href: url, download: filename } });
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFileName(text: string): string {
  return text.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-').slice(0, 40) || '응원안무';
}

/* ───────────────────────────── Routine changes ───────────────────────────── */

/**
 * Replace the routine. Practice data survives only for in-place edits (same members and length);
 * `fresh` marks a brand-new routine (template, song, session, settings) that always starts clean.
 */
function setRoutine(next: Routine, fresh = false): void {
  const sameShape =
    !fresh &&
    next.members.length === routine.members.length &&
    next.members.every((m, i) => m === routine.members[i]) &&
    next.bars.length === routine.bars.length;
  routine = next;
  expanded = expandRoutine(routine);
  if (!sameShape) {
    observations = blankGrid(routine);
    formationObservations = [];
    overrides = [];
    attempt1 = null;
    if (evalSource === 'demo') overlay.frames = [];
    evalSource = 'none';
    locks.clear();
  }
  barIndex = Math.min(barIndex, routine.bars.length - 1);
  playhead = Math.min(playhead, totalCounts() - 1);
  recomputeReport();
}

function cloneBars(): RoutineBar[] {
  return routine.bars.map((bar) => {
    const copy: RoutineBar = { ...bar, upper: [...bar.upper], lower: [...bar.lower] };
    if (bar.alternateUpper) copy.alternateUpper = [...bar.alternateUpper];
    return copy;
  });
}

function mutateBars(mutator: (bars: RoutineBar[]) => void): void {
  const bars = cloneBars();
  mutator(bars);
  setRoutine(parseRoutine({ ...routine, bars }));
  renderGen();
  renderEval();
}

function isSafeMove(from: FormationTemplate, to: FormationTemplate, counts: number): boolean {
  const n = routine.members.length;
  const t = analyzeFormationTransition(formationPositions(from, n), formationPositions(to, n), counts, routine.bpm);
  return !t.isTooFast && !t.hasCollisionRisk;
}

function safeMoveCounts(from: FormationTemplate, to: FormationTemplate, current: number): number {
  if (from === to || isSafeMove(from, to, current)) return current;
  for (let c = Math.max(1, current + 1); c <= 4; c++) if (isSafeMove(from, to, c)) return c;
  return 4;
}

function confirmDropPractice(): boolean {
  if (!hasEvalData() || evalSource === 'demo') return true;
  return window.confirm('지금 불러온 연습 기록이 지워져요. 계속할까요?');
}

function routineForTemplate(id: TemplateId): Routine {
  if (id === 'jilpung' || id === 'returns') {
    const song = SONG_TEMPLATES[id];
    return generateRoutineFromAudio(song, { seed, members: TEMPLATE_MEMBERS, difficulty, title: `${song.title} 응원 안무` });
  }
  return generateRoutine({ seed, preset: id, difficulty });
}

function applyTemplate(id: TemplateId): void {
  if (!confirmDropPractice()) return;
  pause();
  clearSong(false);
  template = id;
  setRoutine(routineForTemplate(id), true);
  barIndex = 0;
  countIndex = 0;
  playhead = 0;
  renderAll();
  toast(`‘${templateName(id)}’ 안무를 만들었어요. 카운트를 눌러 바꿔 보세요!`);
}

function templateName(id: TemplateId): string {
  const card = ui.songCards.querySelector<HTMLElement>(`[data-template="${id}"] b`);
  return card?.textContent ?? '기본';
}

/* ───────────────────────────── Song (audio) ───────────────────────────── */

/** Callers confirm dropping practice data before analysis work starts. */
function adoptAnalysis(analysis: AudioAnalysisResult, withPlayback: boolean): void {
  pause();
  audio = analysis;
  if (!withPlayback) transport.unload();
  template = null;
  setRoutine(generateRoutineFromAudio(analysis, { seed, members: routine.members, difficulty }), true);
  barIndex = 0;
  countIndex = 0;
  playhead = 0;
  renderAll();
}

async function loadAudioFile(file: File): Promise<void> {
  if (!confirmDropPractice()) return;
  setTab('gen');
  const card = ui.uploadSongCard.parentElement!;
  card.dataset.busy = 'true';
  ui.songStatus.hidden = false;
  ui.songStatusText.textContent = `‘${file.name}’ 박자를 찾는 중…`;
  try {
    const { analysis, diagnostics } = await analyzeAudioFile(file);
    transport.load(file);
    adoptAnalysis(analysis, true);
    const sure = diagnostics.bpmConfidence >= 0.35 ? '' : ' (박자가 애매하면 다른 구간의 노래로 다시 시도해 보세요)';
    toast(`노래 박자를 찾았어요 · ${analysis.bpm} BPM · ${analysis.bars.length}마디${sure}`);
  } catch (e) {
    transport.unload();
    renderSongStatus();
    throw e;
  } finally {
    delete card.dataset.busy;
  }
}

function loadAnalysisJson(raw: unknown): void {
  const analysis = parseAudioAnalysis(raw);
  if (!confirmDropPractice()) return;
  adoptAnalysis(analysis, false);
  setTab('gen');
  toast(`분석 파일로 안무를 만들었어요 · ${analysis.bpm} BPM. 소리는 MP3를 올리면 함께 나와요.`);
}

function clearSong(render = true): void {
  pause();
  transport.unload();
  audio = null;
  if (render) {
    renderSongStatus();
    renderBarChips();
  }
}

/* ───────────────────────────── Playback ───────────────────────────── */

type ClockKind = 'video' | 'audio' | 'internal';

function clockKind(): ClockKind {
  if (tab === 'eval' && overlay.hasVideo) return 'video';
  if (tab === 'gen' && audioSynced()) return 'audio';
  return 'internal';
}

function overlayBpm(): number {
  return trackBpm ?? routine.bpm;
}

function videoBeat(): number {
  return ((ui.practiceVideo.currentTime - videoStart) * overlayBpm()) / 60;
}

function seekVideoToBeat(beat: number): void {
  if (!overlay.hasVideo) return;
  const target = videoStart + (beat * 60) / overlayBpm();
  const max = Number.isFinite(ui.practiceVideo.duration) ? ui.practiceVideo.duration : target;
  ui.practiceVideo.currentTime = Math.max(0, Math.min(max, target));
}

function setPlayingUi(): void {
  for (const b of [ui.playBtn, ui.vPlay]) {
    b.dataset.playing = String(playing);
    b.setAttribute('aria-label', playing ? '일시정지' : '재생');
  }
}

function play(): void {
  if (playing) return;
  const kind = clockKind();
  if (playhead >= totalCounts() - 0.01) playhead = 0;
  playing = true;
  if (kind === 'video') {
    ui.practiceVideo.playbackRate = slowEval ? 0.5 : 1;
    if (ui.practiceVideo.ended || videoBeat() >= totalCounts()) seekVideoToBeat(0);
    void ui.practiceVideo.play().catch(() => pause());
  } else if (kind === 'audio' && audio) {
    transport.seekToBeat(playhead, audio);
    ui.songAudio.playbackRate = slowGen ? 0.5 : 1;
    void transport.play().then((ok) => {
      if (!ok) toast('노래를 재생하지 못했어요. 한 번 더 눌러 주세요.', true);
    });
  }
  lastTs = performance.now();
  lastCount = Math.floor(playhead) - 1;
  rafId = requestAnimationFrame(tick);
  setPlayingUi();
}

function pause(): void {
  playing = false;
  ui.practiceVideo.pause();
  transport.pause();
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = null;
  setPlayingUi();
}

function togglePlay(): void {
  if (playing) pause();
  else play();
}

function tick(ts: number): void {
  const kind = clockKind();
  const total = totalCounts();
  if (kind === 'video') {
    playhead = videoBeat();
    if (ui.practiceVideo.ended) pause();
  } else if (kind === 'audio' && audio) {
    playhead = transport.beatAt(audio);
    if (playhead >= total || ui.songAudio.ended) {
      transport.seekToBeat(0, audio);
      playhead = 0;
    }
  } else {
    const rate = (tab === 'gen' ? slowGen : slowEval) ? 0.5 : 1;
    playhead += (((ts - lastTs) / 1000) * routine.bpm * rate) / 60;
    if (playhead >= total) playhead = 0;
  }
  lastTs = ts;

  const count = Math.floor(playhead);
  if (count !== lastCount && count >= 0) {
    if (tab === 'gen') metronome.playCountClick((count % BAR_COUNTS) + 1, !clickOn);
    lastCount = count;
    if (tab === 'gen') {
      const bar = Math.min(routine.bars.length - 1, Math.floor(countAt() / BAR_COUNTS));
      if (bar !== barIndex) {
        barIndex = bar;
        renderBarCard();
        renderBarChips();
        renderCountCards();
        renderPicker();
      }
    }
  }
  renderPlayhead();
  if (playing) rafId = requestAnimationFrame(tick);
}

function seekTo(beat: number): void {
  playhead = Math.max(0, Math.min(totalCounts() - 1, beat));
  lastCount = Math.floor(playhead);
  if (audioSynced() && audio) transport.seekToBeat(playhead, audio);
  seekVideoToBeat(playhead);
  renderPlayhead();
}

function stepCount(delta: number): void {
  pause();
  const g = Math.max(0, Math.min(totalCounts() - 1, countAt() + delta));
  selectCount(g);
}

function selectCount(g: number): void {
  barIndex = Math.floor(g / BAR_COUNTS);
  countIndex = g % BAR_COUNTS;
  seekTo(g);
  renderBarCard();
  renderBarChips();
  renderCountCards();
  renderPicker();
}

/* ───────────────────────────── Render: Gen ───────────────────────────── */

function renderPlayhead(): void {
  const g = countAt();
  const label = positionText(g);
  if (tab === 'gen') {
    const bar = routine.bars[Math.floor(g / BAR_COUNTS)];
    ui.stageCaption.textContent = `${label} · ${SECTION_LABELS[bar.section]}`;
    if (stageView === 'front') ui.frontStage.innerHTML = frontStageMarkup(routine, expanded, Math.max(0, playhead));
    else ui.topStage.innerHTML = topStageMarkup(routine, expanded, Math.max(0, playhead));
    ui.beatSlider.max = String(totalCounts() - 1);
    ui.beatSlider.value = String(g);
    ui.beatLabel.textContent = label;
    ui.countCards.querySelectorAll<HTMLElement>('.count-card').forEach((card, i) => {
      card.dataset.now = String(playing && barIndex * BAR_COUNTS + i === g);
    });
  } else {
    drawOverlay();
    if (overlay.hasVideo) {
      const v = ui.practiceVideo;
      const dur = Number.isFinite(v.duration) ? v.duration : 0;
      ui.vSlider.max = '1000';
      ui.vSlider.value = String(dur > 0 ? Math.round((v.currentTime / dur) * 1000) : 0);
      ui.vTime.textContent = `${clock(v.currentTime)} · ${playhead < 0 ? '시작 전' : label}`;
    } else {
      ui.vSlider.max = String(totalCounts() - 1);
      ui.vSlider.value = String(g);
      ui.vTime.textContent = label;
    }
    if (g !== lastTimelineCount) {
      ui.timeline.querySelectorAll('[data-now="true"]').forEach((c) => c.removeAttribute('data-now'));
      ui.timeline.querySelectorAll<HTMLElement>(`.cell[data-g="${g}"]`).forEach((c) => (c.dataset.now = 'true'));
      lastTimelineCount = g;
    }
  }
}
let lastTimelineCount = -1;

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function renderSongStatus(): void {
  ui.songCards.querySelectorAll<HTMLElement>('[data-template]').forEach((card) => {
    pressed(card, card.dataset.template === template);
  });
  ui.uploadSongCard.parentElement!.dataset.active = String(audio !== null);
  if (audio) {
    ui.songStatus.hidden = false;
    const sound = transport.loaded ? '노래와 함께 재생돼요' : '소리 없이 박자만';
    ui.songStatusText.textContent = `${audio.title} · ${audio.bpm} BPM · ${sound}`;
  } else {
    ui.songStatus.hidden = true;
  }
}

function formationIcon(f: FormationTemplate): string {
  const pts = formationPositions(f, 5);
  const dots = pts.map((p) => `<circle cx="${(11 + p.x * 9).toFixed(1)}" cy="${(14 - p.y * 12).toFixed(1)}" r="2.2"/>`).join('');
  return `<svg viewBox="0 0 22 16" aria-hidden="true" fill="currentColor">${dots}</svg>`;
}

function chip(label: string, on: boolean, data: Record<string, string>, html = ''): HTMLButtonElement {
  const b = h('button', { className: 'chip', attrs: { type: 'button', 'aria-pressed': String(on) }, html: `${html}${label}` });
  for (const [k, v] of Object.entries(data)) b.dataset[k] = v;
  return b;
}

function barWarnings(b: number): { tone: 'ok' | 'warn' | 'danger'; text: string } {
  const bar = routine.bars[b];
  const tr = expanded.transitions[b];
  if (b > 0 && tr.hasCollisionRisk) {
    return { tone: 'danger', text: '이동할 때 서로 너무 가까워져요. 이동 박자를 늘리거나 대형을 바꿔 보세요.' };
  }
  if (b > 0 && tr.isTooFast) return { tone: 'warn', text: '이동이 너무 빨라요. 이동 박자를 늘려 보세요.' };
  const jumps = bar.lower.filter((s) => s === 'jump').length;
  if (jumps > 2 || bar.lower.some((s, i) => i > 0 && s === 'jump' && bar.lower[i - 1] === 'jump')) {
    return { tone: 'warn', text: '점프가 많아 금방 지칠 수 있어요. 점프 사이에 쉬는 카운트를 넣어 보세요.' };
  }
  if (b > 0) {
    const prevEnd = routine.bars[b - 1].upper[BAR_COUNTS - 1];
    const start = bar.upper[0];
    if ((prevEnd === 'high-v' && start === 'low-v') || (prevEnd === 'low-v' && start === 'high-v')) {
      return { tone: 'warn', text: '앞 마디 끝에서 바로 넘어오기 어려운 동작이에요. 1카운트를 바꿔 보세요.' };
    }
  }
  if (
    (bar.formation === 'two-rows' || bar.formation === 'diamond') &&
    bar.pattern !== 'level' &&
    bar.upper.some((p) => p === 'high-v' || p === 'touchdown')
  ) {
    return { tone: 'warn', text: '앞줄이 팔을 높이 들면 뒷줄이 가려질 수 있어요. ‘앞뒤 높낮이’를 써 보세요.' };
  }
  return { tone: 'ok', text: b === 0 ? '첫 대형이에요 · 안전해요' : '안전해요 · 부딪힐 걱정 없어요' };
}

function renderBarCard(): void {
  const bar = routine.bars[barIndex];
  ui.barCardSection.textContent = `${barIndex + 1}마디 · ${SECTION_LABELS[bar.section]}`;
  ui.formationChips.replaceChildren(
    ...FORMATION_TEMPLATES.map((f) => chip(FORMATION_LABELS[f], bar.formation === f, { formation: f }, formationIcon(f))),
  );
  ui.patternChips.replaceChildren(...ROUTINE_PATTERNS.map((p) => chip(PATTERN_LABELS[p], bar.pattern === p, { pattern: p })));
  ui.patternHint.textContent = PATTERN_HINTS[bar.pattern];
  ui.waveRow.hidden = bar.pattern !== 'canon';
  ui.waveChips.replaceChildren(
    ...WAVE_DIRECTIONS.map((w) => chip(WAVE_LABELS[w], (bar.waveDirection ?? 'left-to-right') === w, { wave: w })),
  );
  ui.moveChips.replaceChildren(
    ...[0, 1, 2, 3, 4].map((c) => {
      const b = chip(c === 0 ? '바로' : `${c}박`, bar.transitionCounts === c, { move: String(c) });
      b.disabled = barIndex === 0;
      return b;
    }),
  );
  const w = barWarnings(barIndex);
  ui.safetyPill.dataset.tone = w.tone;
  ui.safetyPill.textContent = w.text;
}

function renderBarChips(): void {
  const chorusSeen = new Map<string, number>();
  ui.barChips.replaceChildren(
    ...routine.bars.map((bar, i) => {
      let sub = PATTERN_LABELS[bar.pattern];
      if (bar.motifId) {
        const n = (chorusSeen.get(bar.motifId) ?? 0) + 1;
        chorusSeen.set(bar.motifId, n);
        if (n > 1) sub = `후렴 반복 · ${sub}`;
      }
      const b = h('button', {
        className: 'bar-chip',
        attrs: { type: 'button', role: 'tab', 'aria-selected': String(i === barIndex) },
        text: `${i + 1}마디 · ${SECTION_LABELS[bar.section]}`,
      }, [h('span', { text: sub })]);
      b.dataset.bar = String(i);
      b.dataset.warn = String(barWarnings(i).tone !== 'ok');
      return b;
    }),
  );
  // Scroll only the chip row horizontally — never the page — so playback does not yank the view
  const active = ui.barChips.querySelector<HTMLElement>('[aria-selected="true"]');
  if (active) {
    const row = ui.barChips;
    const left = active.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + active.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = Math.max(0, left - row.clientWidth / 2 + active.offsetWidth / 2);
    }
  }

  if (audio) {
    const bars = audio.bars.slice(0, routine.bars.length);
    const n = bars.length;
    const pts = bars.map((b, i) => `${(((i + 0.5) / n) * 1000).toFixed(1)},${(40 - b.energy * 34).toFixed(1)}`);
    const active = (((barIndex + 0.5) / n) * 1000).toFixed(1);
    ui.energyCurve.innerHTML =
      `<defs><linearGradient id="ecFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F43F5E" stop-opacity=".28"/><stop offset="1" stop-color="#F43F5E" stop-opacity="0"/></linearGradient></defs>` +
      `<polygon points="0,44 ${pts.join(' ')} 1000,44" fill="url(#ecFill)"/>` +
      `<polyline points="${pts.join(' ')}" fill="none" stroke="#F43F5E" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>` +
      `<line x1="${active}" x2="${active}" y1="0" y2="44" stroke="#2563EB" stroke-width="2" vector-effect="non-scaling-stroke" stroke-dasharray="3 3"/>`;
    ui.energyCurve.removeAttribute('hidden');
  } else {
    ui.energyCurve.setAttribute('hidden', '');
  }
}

const LOCK_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.6" fill="currentColor"/><path d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>';

function renderCountCards(): void {
  const bar = routine.bars[barIndex];
  ui.countCards.replaceChildren(
    ...bar.upper.map((pose, c) => {
      const locked = locks.has(`${barIndex}:${c}`);
      const card = h('div', {
        className: 'count-card',
        attrs: { role: 'button', tabindex: '0', 'aria-selected': String(c === countIndex), 'aria-label': `${c + 1}카운트 ${poseLabel(pose)}` },
        html:
          `<span class="count-num">${c + 1}</span>${thumb(pose, bar.lower[c])}` +
          `<span class="count-pose">${poseLabel(pose)}</span><span class="step-pill">${STEP_LABELS[bar.lower[c]]}</span>`,
      });
      card.dataset.count = String(c);
      const lock = h('button', {
        className: 'lock-mini',
        attrs: { type: 'button', 'aria-pressed': String(locked), 'aria-label': `${c + 1}카운트 잠금`, title: '새로 짜기에서 지키기' },
        html: LOCK_SVG,
      });
      lock.dataset.lock = String(c);
      card.append(lock);
      return card;
    }),
  );
}

function buildPicker(): void {
  ui.posePicker.replaceChildren(
    ...ROUTINE_POSES.map((pose) => {
      const b = h('button', {
        className: 'pose-option',
        attrs: { type: 'button', role: 'option', 'aria-selected': 'false', title: poseHint(pose) },
        html: `${thumb(pose)}<b>${poseLabel(pose)}</b><span>${poseHint(pose)}</span>`,
      });
      b.dataset.pose = pose;
      return b;
    }),
  );
}

function renderPicker(): void {
  const bar = routine.bars[barIndex];
  const pose = bar.upper[countIndex];
  ui.pickerTitle.textContent = `${barIndex + 1}마디 ${countIndex + 1}카운트 동작 고르기`;
  ui.posePicker.querySelectorAll<HTMLElement>('.pose-option').forEach((opt) => {
    opt.setAttribute('aria-selected', String(opt.dataset.pose === pose));
  });
  ui.stepChips.replaceChildren(...ROUTINE_STEPS.map((s) => chip(STEP_LABELS[s], bar.lower[countIndex] === s, { step: s })));
  pressed(ui.lockCount, locks.has(`${barIndex}:${countIndex}`));
  pressed(ui.motifSync, motifSync);
  ui.motifSync.hidden = bar.motifId === null || routine.bars.filter((b) => b.motifId === bar.motifId).length < 2;
}

function renderStageView(): void {
  pressed(ui.viewFront, stageView === 'front');
  pressed(ui.viewTop, stageView === 'top');
  ui.frontStage.toggleAttribute('hidden', stageView !== 'front');
  ui.topStage.toggleAttribute('hidden', stageView !== 'top');
}

function renderGen(): void {
  renderSongStatus();
  renderStageView();
  renderBarCard();
  renderBarChips();
  renderCountCards();
  renderPicker();
  pressed(ui.slowBtn, slowGen);
  pressed(ui.clickBtn, clickOn);
  if (tab === 'gen') renderPlayhead();
}

/* ───────────────────────────── Evaluation ───────────────────────────── */

function recomputeReport(): void {
  try {
    report = evaluateRoutine(routine, observations, { mode: evalMode, formationObservations, overrides });
  } catch (e) {
    console.error(e);
    report = null;
  }
}

function cellTone(c: RoutineCellEvaluation): 'good' | 'fix' | 'hold' | 'intent' | 'none' {
  if (c.pose.status === 'overridden') return 'intent';
  if (c.pose.status === 'abstained') return 'hold';
  if (c.pose.status === 'mismatch' || c.timing.status === 'early' || c.timing.status === 'late') return 'fix';
  if (c.pose.status === 'match' || c.timing.status === 'within') return 'good';
  return 'none';
}

function judgeDancer(dancer: CvOverlayDancer): DancerJudge {
  const cell = report?.cells[dancer.memberIndex]?.[countAt()];
  if (!cell || !hasEvalData()) return { judgement: 'none', target: null };
  const byStatus: Partial<Record<RoutineCellEvaluation['pose']['status'], Judgement>> = {
    match: 'match',
    mismatch: 'mismatch',
    abstained: 'hold',
    overridden: 'intent',
  };
  return { judgement: byStatus[cell.pose.status] ?? 'none', target: cell.pose.expected };
}

function drawOverlay(): void {
  const hasContent = overlay.hasVideo || overlay.frames.length > 0;
  ui.videoEmpty.hidden = hasContent;
  if (!hasContent) {
    overlay.drawIdle();
    return;
  }
  const t = overlay.hasVideo ? ui.practiceVideo.currentTime : videoStart + (Math.max(0, playhead) * 60) / overlayBpm();
  overlay.draw({ t, hud: playhead < 0 ? '시작 전' : positionText(countAt()), judge: judgeDancer });
}

const DRILL_META: Record<RoutineDrillCard['category'], { icon: string; title: (bar: number) => string }> = {
  pose: { icon: '🙆', title: (b) => `${b}마디 · 팔 모양 맞추기` },
  timing: { icon: '⏱️', title: (b) => `${b}마디 · 박자에 딱 맞추기` },
  wave: { icon: '🌊', title: (b) => `${b}마디 · 파도 순서와 간격` },
  formation: { icon: '📍', title: (b) => `${b}마디 · 자리 이동` },
  abstention: { icon: '👀', title: (b) => `${b}마디 · 가려진 장면 직접 확인` },
};

function drillJumpCount(card: RoutineDrillCard): number {
  const start = card.barIndex * BAR_COUNTS;
  if (!report) return start;
  const targets = new Set(card.targetMembers);
  for (let g = start; g < start + BAR_COUNTS; g++) {
    for (let m = 0; m < report.members.length; m++) {
      if (!targets.has(report.members[m])) continue;
      const c = report.cells[m][g];
      const hit =
        (card.category === 'pose' && c.pose.status === 'mismatch') ||
        (card.category === 'timing' && (c.timing.status === 'early' || c.timing.status === 'late')) ||
        (card.category === 'abstention' && c.pose.status === 'abstained');
      if (hit) return g;
    }
  }
  return start;
}

function renderMetrics(): void {
  const tone = (node: HTMLElement, value: 'good' | 'fix' | '') => {
    const metric = node.parentElement!;
    if (value) metric.dataset.tone = value;
    else delete metric.dataset.tone;
  };
  if (!report || !hasEvalData()) {
    ui.metricPose.textContent = '—';
    ui.metricPoseSub.textContent = '기록이 아직 없어요';
    ui.metricWave.textContent = '—';
    ui.metricWaveSub.textContent = '기록이 아직 없어요';
    ui.metricHold.textContent = '—';
    ui.metricHoldSub.textContent = '가려진 장면은 점수에서 빼요';
    tone(ui.metricPose, '');
    tone(ui.metricWave, '');
    return;
  }
  const s = report.summary;
  const posePct = s.poseCompared ? Math.round((s.poseMatched / s.poseCompared) * 100) : null;
  ui.metricPose.textContent = posePct === null ? '—' : `${posePct}%`;
  ui.metricPoseSub.textContent = s.poseCompared ? `${s.poseCompared}칸 중 ${s.poseMatched}칸` : '비교할 칸이 없어요';
  tone(ui.metricPose, posePct === null ? '' : posePct >= 85 ? 'good' : 'fix');

  const timingPct = s.timingCompared ? Math.round((s.timingWithinTolerance / s.timingCompared) * 100) : null;
  const waveIssues = report.bars.filter((b) => b.waveAnalysis && b.waveAnalysis.status !== 'ok' && b.waveAnalysis.status !== 'insufficient').length;
  ui.metricWave.textContent = timingPct === null ? '—' : `${timingPct}%`;
  ui.metricWaveSub.textContent = waveIssues
    ? `파도 ${waveIssues}곳 다시 맞추기`
    : s.waveBarsEvaluated
      ? '파도 순서·간격 좋아요'
      : '박자에 맞은 비율';
  tone(ui.metricWave, timingPct === null ? '' : timingPct >= 85 && waveIssues === 0 ? 'good' : 'fix');

  ui.metricHold.textContent = `${s.abstainedCount}칸`;
  ui.metricHoldSub.textContent = s.overriddenCount
    ? `의도 허용 ${s.overriddenCount}칸 · 감점 안 해요`
    : s.abstainedCount
      ? '가려진 장면은 점수에서 뺐어요'
      : '모두 잘 보였어요';
}

function renderDrills(): void {
  const cards = report && hasEvalData() ? [...report.drillCards] : [];
  cards.sort((a, b) => (a.severity === b.severity ? a.barIndex - b.barIndex : a.severity === 'action' ? -1 : 1));
  ui.drillEmpty.hidden = cards.length > 0;
  ui.drillEmpty.textContent = hasEvalData() ? '고칠 점이 없어요. 아주 잘했어요! 🎉' : '영상 분석 결과를 불러오면 고칠 점을 골라 드려요.';
  ui.drillList.replaceChildren(
    ...cards.map((card) => {
      const meta = DRILL_META[card.category];
      const detail =
        card.category === 'abstention'
          ? '다른 사람에 가려졌거나 사람이 겹쳐 잡힌 장면이라 점수에서 뺐어요. 영상을 보고 직접 확인해 주세요.'
          : plainCoachText(card.detail);
      const li = h('li', { className: 'drill' }, [
        h('span', { className: 'drill-icon', text: meta.icon, attrs: { 'aria-hidden': 'true' } }),
        h('div', {}, [
          h('b', { text: meta.title(card.barIndex + 1) }),
          h('p', { text: detail }),
          h('div', { className: 'who', text: card.targetMembers.length === report!.members.length ? '팀 전체' : card.targetMembers.join(', ') }),
        ]),
        h('button', { className: 'jump-btn', text: '이 장면 보기 ▶', attrs: { type: 'button' } }),
      ]);
      li.dataset.cat = card.category;
      li.querySelector<HTMLButtonElement>('.jump-btn')!.dataset.jump = String(drillJumpCount(card));
      return li;
    }),
  );
}

function renderTimeline(): void {
  pressed(ui.modeConsensus, evalMode === 'consensus');
  pressed(ui.modeReference, evalMode === 'reference');
  const grid = h('div', { className: 'tl-grid' });
  const head = h('div', { className: 'tl-row' }, [h('span', { className: 'tl-name', text: '' })]);
  routine.bars.forEach((bar, b) => {
    const label = h('div', { className: 'tl-bar tl-head', attrs: { style: `width:${BAR_COUNTS * 25 - 3 + 10}px` } }, [
      h('button', { text: `${b + 1}마디 · ${SECTION_LABELS[bar.section]}`, attrs: { type: 'button', 'data-jump': String(b * BAR_COUNTS) } }),
    ]);
    head.append(label);
  });
  grid.append(head);
  routine.members.forEach((name, m) => {
    const row = h('div', { className: 'tl-row' }, [h('span', { className: 'tl-name', text: name, attrs: { title: name } })]);
    routine.bars.forEach((_, b) => {
      const group = h('div', { className: 'tl-bar' });
      for (let c = 0; c < BAR_COUNTS; c++) {
        const g = b * BAR_COUNTS + c;
        const ev = report?.cells[m]?.[g];
        const t = ev ? cellTone(ev) : 'none';
        const expectedText = ev?.pose.expected ? poseLabel(ev.pose.expected) : '없음';
        const observedText = ev?.pose.observed ? poseLabel(ev.pose.observed) : '기록 없음';
        const btn = h('button', {
          className: `cell ${t}`,
          attrs: { type: 'button', title: `${name} · ${positionText(g)} · 목표 ${expectedText} / 실제 ${observedText}`, 'aria-label': `${name} ${positionText(g)}` },
        });
        btn.dataset.m = String(m);
        btn.dataset.g = String(g);
        group.append(btn);
      }
      row.append(group);
    });
    grid.append(row);
  });
  ui.timeline.replaceChildren(grid);
  lastTimelineCount = -1;
}

function renderCompare(): void {
  if (!attempt1) {
    ui.compareBox.hidden = true;
    return;
  }
  ui.compareBox.hidden = false;
  ui.compareBox.replaceChildren();
  if (!report || attempt1 === report) {
    ui.compareBox.append(
      h('b', { text: '1차 연습을 기록했어요 ✍️' }),
      h('span', { text: '다시 연습한 영상 결과를 불러온 뒤 버튼을 한 번 더 눌러 주세요.' }),
    );
  } else {
    const cmp = compareRoutineReports(attempt1, report);
    const delta = cmp.poseMatchedDelta;
    ui.compareBox.append(
      h('b', { text: `고친 점 ${cmp.resolvedIssues.length}개 · 아직 남은 점 ${cmp.persistingIssues.length}개 · 새로 생긴 점 ${cmp.newlyIntroducedIssues.length}개` }),
      h('span', { text: `자세 맞은 칸이 ${delta >= 0 ? `${delta}칸 늘었어요` : `${-delta}칸 줄었어요`}.` }),
    );
    if (cmp.resolvedIssues.length) {
      ui.compareBox.append(h('ul', {}, cmp.resolvedIssues.slice(0, 3).map((i) => h('li', { text: `✓ ${i.label}` }))));
    }
  }
  const actions = h('div', { className: 'chip-row' });
  if (evalSource === 'demo') {
    actions.append(h('button', { className: 'link-btn', text: '예시 2차 연습 불러오기', attrs: { type: 'button', 'data-action': 'demo-retry' } }));
  }
  actions.append(h('button', { className: 'link-btn', text: '1차 기록 지우기', attrs: { type: 'button', 'data-action': 'reset-attempt' } }));
  ui.compareBox.append(actions);
}

function renderEval(): void {
  const sourceText: Record<EvalSource, string> = { none: '', demo: '예시 결과', track: 'AI 분석', session: '불러온 기록', manual: '직접 입력' };
  ui.coachSource.textContent = sourceText[evalSource];
  ui.videoSource.textContent = overlay.hasVideo ? videoName : overlay.frames.length ? '영상 없이 뼈대만' : '';
  pressed(ui.optSkeleton, overlay.showSkeleton);
  pressed(ui.optTarget, overlay.showTarget);
  pressed(ui.optSlow, slowEval);
  renderMetrics();
  renderDrills();
  renderTimeline();
  renderCompare();
  if (tab === 'eval') renderPlayhead();
}

function renderAll(): void {
  renderGen();
  renderEval();
}

/* ───────────────────────────── Practice data ───────────────────────────── */

function loadDemo(improved = false): void {
  pause();
  removeVideo(false);
  const demo = buildPracticeDemo(routine);
  if (improved) {
    // A second, better attempt: arm shapes and late hits fixed, occlusion still there
    demo.observations = demo.observations.map((row, m) =>
      row.map((cell, g) => {
        if (!cell) return cell;
        const planned = expanded.cells[m][g];
        return {
          ...cell,
          pose: cell.occluded ? cell.pose : planned?.pose ?? cell.pose,
          timingOffsetMs: Math.abs(cell.timingOffsetMs ?? 0) > 100 ? 20 : cell.timingOffsetMs,
        };
      }),
    );
    demo.formationObservations = [];
  }
  observations = demo.observations;
  formationObservations = demo.formationObservations;
  overrides = [];
  overlay.frames = demo.overlayFrames;
  videoStart = demo.startSeconds;
  trackBpm = null;
  evalSource = 'demo';
  if (!improved) attempt1 = null;
  recomputeReport();
  playhead = 0;
  setTab('eval');
  renderEval();
  toast(improved ? '예시 2차 연습을 불러왔어요. 비교 버튼을 눌러 보세요.' : '예시 연습 결과예요. 초록=좋아요, 빨강=고치기, 주황=가림 보류');
  play();
}

function importTrackText(text: string): void {
  const result = parseCvTrackImport(text, routine.members.length, totalCounts());
  if (!confirmDropPractice()) return;
  const raw = JSON.parse(text) as Record<string, unknown>;
  pause();
  if (evalSource === 'demo') formationObservations = [];
  observations = result.observations;
  overrides = [];
  overlay.frames = result.overlayFrames ?? [];
  videoStart = typeof raw.startSeconds === 'number' && Number.isFinite(raw.startSeconds) ? raw.startSeconds : 0;
  trackBpm = typeof raw.bpm === 'number' && Number.isFinite(raw.bpm) && raw.bpm > 0 ? raw.bpm : null;
  evalSource = 'track';
  recomputeReport();
  setTab('eval');
  seekTo(0);
  renderEval();
  const frames = overlay.frames.length ? '' : ' (뼈대 그림 정보는 없어요)';
  toast(`AI 분석을 불러왔어요 · 가림 ${result.summary.abstainedCells}칸 자동 보류${frames}`);
}

function loadSessionText(text: string): void {
  let loaded: Routine;
  let grid: Grid;
  let formations: RoutineFormationObservation[] = [];
  let ovs: RoutineSessionOverride[] = [];
  let version = 2;
  try {
    const v2 = parseRoutineSession(text);
    loaded = v2.routine;
    grid = v2.observations;
    formations = v2.formationObservations ?? [];
    ovs = v2.overrides ?? [];
  } catch (v2Error) {
    let v1;
    try {
      v1 = parseSession(text);
    } catch {
      throw v2Error;
    }
    version = 1;
    loaded = parseRoutine({
      title: '불러온 1마디 세션',
      bpm: v1.bar.bpm,
      members: v1.bar.members,
      bars: [{ section: 'chorus', motifId: null, pattern: v1.bar.pattern, formation: 'line', transitionCounts: 0, upper: v1.bar.upper, lower: v1.bar.lower }],
    });
    grid = v1.observations;
  }
  if (!confirmDropPractice()) return;
  pause();
  template = null;
  if (evalSource === 'demo' || !overlay.hasVideo) overlay.frames = [];
  setRoutine(loaded, true);
  observations = grid;
  formationObservations = formations;
  overrides = ovs;
  evalSource = hasEvalData() ? 'session' : 'none';
  barIndex = 0;
  countIndex = 0;
  playhead = 0;
  recomputeReport();
  renderAll();
  const note = audio && !audioSynced() ? ' 노래 속도와 달라 노래는 함께 재생되지 않아요.' : '';
  toast(`세션(v${version})을 불러왔어요.${note}`);
}

/* ───────────────────────────── Video ───────────────────────────── */

function removeVideo(render = true): void {
  ui.practiceVideo.pause();
  if (videoUrl) {
    ui.practiceVideo.removeAttribute('src');
    ui.practiceVideo.load();
    URL.revokeObjectURL(videoUrl);
  }
  videoUrl = null;
  videoName = '';
  if (render) renderEval();
}

function loadVideo(file: File): void {
  pause();
  removeVideo(false);
  if (evalSource === 'demo') {
    overlay.frames = [];
    observations = blankGrid(routine);
    formationObservations = [];
    evalSource = 'none';
    recomputeReport();
  }
  videoUrl = URL.createObjectURL(file);
  videoName = file.name;
  ui.practiceVideo.src = videoUrl;
  ui.practiceVideo.load();
  setTab('eval');
  renderEval();
  toast(overlay.frames.length ? '영상을 열었어요. 뼈대를 겹쳐 보여 드릴게요.' : '영상을 열었어요. AI 분석 JSON을 불러오면 뼈대가 겹쳐 보여요.');
}

/* ───────────────────────────── Files ───────────────────────────── */

async function readJson(file: File): Promise<{ text: string; json: unknown }> {
  const text = await file.text();
  try {
    return { text, json: JSON.parse(text) as unknown };
  } catch {
    throw new SyntaxError(`‘${file.name}’은(는) 열 수 있는 JSON 파일이 아니에요.`);
  }
}

async function routeFile(file: File): Promise<void> {
  const name = file.name.toLowerCase();
  if (file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/.test(name)) return loadAudioFile(file);
  if (file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/.test(name)) return loadVideo(file);
  const { text, json } = await readJson(file);
  const obj = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
  if (obj.schema === 'kc-audio-analysis-v1') return loadAnalysisJson(json);
  if (obj.schema === 'kc-pose-track-v2') return importTrackText(text);
  if (obj.version === 1 || obj.version === 2) return loadSessionText(text);
  throw new TypeError('어떤 파일인지 알 수 없어요. 노래·영상·분석·세션 파일을 올려 주세요.');
}

function bindFile(input: HTMLInputElement, handler: (file: File) => Promise<void> | void): void {
  input.addEventListener(
    'change',
    guard(async () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) await handler(file);
    }),
  );
}

/* ───────────────────────────── Tabs ───────────────────────────── */

function tabFromHash(): Tab {
  return location.hash === '#eval' ? 'eval' : 'gen';
}

function setTab(next: Tab): void {
  if (location.hash !== `#${next}`) history.replaceState(null, '', `#${next}`);
  pause();
  tab = next;
  const isEval = tab === 'eval';
  ui.viewGen.hidden = isEval;
  ui.viewEval.hidden = !isEval;
  ui.tabGen.setAttribute('aria-selected', String(!isEval));
  ui.tabEval.setAttribute('aria-selected', String(isEval));
  if (isEval && overlay.hasVideo) seekVideoToBeat(Math.max(0, playhead));
  lastTimelineCount = -1;
  renderPlayhead();
}

/* ───────────────────────────── Dialogs ───────────────────────────── */

function openCellEditor(m: number, g: number): void {
  editing = { m, g };
  const obs = observations[m]?.[g] ?? null;
  const ev = report?.cells[m]?.[g];
  const bar = Math.floor(g / BAR_COUNTS);
  const countInBar = (g % BAR_COUNTS) + 1;
  const ov = overrides.find((o) => o.barIndex === bar && o.memberIndex === m && o.countInBar === countInBar);
  ui.cellDialogTitle.textContent = `${routine.members[m]} · ${positionText(g)}`;
  ui.cellExpected.textContent = ev?.pose.expected ? `목표 동작: ${poseLabel(ev.pose.expected)}` : '이 카운트엔 비교할 목표 동작이 없어요.';
  ui.cellPose.replaceChildren(
    h('option', { text: '모름 / 안 보였어요', attrs: { value: '' } }),
    ...ROUTINE_POSES.map((p) => h('option', { text: poseLabel(p), attrs: { value: p } })),
  );
  ui.cellPose.value = obs?.pose ?? '';
  ui.cellTiming.value = obs?.timingOffsetMs != null ? String(Math.round(obs.timingOffsetMs)) : '';
  ui.cellOccluded.checked = obs?.occluded === true;
  ui.cellIdSwitch.checked = obs?.idSwitchRisk === true;
  ui.cellIntent.checked = ov !== undefined;
  ui.cellIntentReason.value = ov?.reason ?? '';
  ui.cellIntentReason.hidden = !ui.cellIntent.checked;
  ui.cellDialog.showModal();
}

function commitCell(clear: boolean): void {
  if (!editing) return;
  const { m, g } = editing;
  const bar = Math.floor(g / BAR_COUNTS);
  const countInBar = (g % BAR_COUNTS) + 1;
  overrides = overrides.filter((o) => !(o.barIndex === bar && o.memberIndex === m && o.countInBar === countInBar));
  if (clear) {
    observations[m][g] = null;
  } else {
    const timing = ui.cellTiming.value.trim() === '' ? null : Number(ui.cellTiming.value);
    const occluded = ui.cellOccluded.checked;
    const idSwitchRisk = ui.cellIdSwitch.checked;
    const prev = observations[m][g];
    observations[m][g] = {
      pose: (ui.cellPose.value || null) as RoutinePose | null,
      timingOffsetMs: timing !== null && Number.isFinite(timing) ? timing : null,
      confidence: occluded || idSwitchRisk ? prev?.confidence ?? 0.5 : 1,
      occluded,
      idSwitchRisk,
    };
    if (ui.cellIntent.checked) {
      overrides.push({ barIndex: bar, memberIndex: m, countInBar, reason: ui.cellIntentReason.value.trim() || '리더가 의도한 동작' });
    }
  }
  if (evalSource === 'none') evalSource = 'manual';
  editing = null;
  ui.cellDialog.close();
  recomputeReport();
  renderEval();
}

let settingsLevel: Difficulty = 'beginner';

function openSettings(): void {
  ui.setMembers.value = String(routine.members.length);
  ui.setNames.value = routine.members.join(', ');
  ui.setBpm.value = String(Math.round(routine.bpm));
  ui.setBpm.disabled = audio !== null;
  ui.bpmNote.hidden = audio === null;
  ui.setBars.max = String(audio ? audio.bars.length : 8);
  ui.setBars.value = String(routine.bars.length);
  settingsLevel = difficulty;
  syncSettingsOutputs();
  ui.settingsDialog.showModal();
}

function syncSettingsOutputs(): void {
  ui.setMembersOut.value = `${ui.setMembers.value}명`;
  ui.setBpmOut.value = `${ui.setBpm.value} BPM`;
  ui.setBarsOut.value = `${ui.setBars.value}마디`;
  pressed(ui.setLevelEasy, settingsLevel === 'beginner');
  pressed(ui.setLevelHard, settingsLevel === 'advanced');
}

function applySettings(): void {
  const count = Number(ui.setMembers.value);
  const names: string[] = [];
  for (const raw of ui.setNames.value.split(/[,，\n]/)) {
    const name = raw.trim();
    if (name && !names.includes(name) && names.length < count) names.push(name);
  }
  for (let i = 1; names.length < count; i++) if (!names.includes(`단원${i}`)) names.push(`단원${i}`);
  if (!confirmDropPractice()) return;
  pause();
  difficulty = settingsLevel;
  const bars = Number(ui.setBars.value);
  const next = audio
    ? generateRoutineFromAudio(audio, { seed, members: names, difficulty, maxBars: Math.min(bars, audio.bars.length) })
    : generateRoutine({ seed: `${seed}:${++seedCounter}`, bpm: Number(ui.setBpm.value), members: names, barCount: bars, difficulty, title: routine.title });
  if (!audio) template = null;
  setRoutine(next, true);
  barIndex = 0;
  countIndex = 0;
  playhead = 0;
  ui.settingsDialog.close();
  renderAll();
  toast(`${names.length}명 · ${next.bars.length}마디 안무를 새로 만들었어요.`);
}

/* ───────────────────────────── Events ───────────────────────────── */

function setMenu(open: boolean): void {
  ui.moreMenu.hidden = !open;
  ui.moreBtn.setAttribute('aria-expanded', String(open));
}

ui.moreBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setMenu(ui.moreMenu.hidden);
});
document.addEventListener('click', (e) => {
  if (!ui.moreMenu.hidden && !ui.moreMenu.contains(e.target as Node)) setMenu(false);
});
ui.menuSave.addEventListener(
  'click',
  guard(() => {
    setMenu(false);
    const text = serializeRoutineSession({ routine, observations, formationObservations, overrides });
    saveText(text, 'application/json', `${safeFileName(routine.title)}-세션.json`);
    toast('세션 파일을 저장했어요.');
  }),
);
ui.menuOpen.addEventListener('click', () => {
  setMenu(false);
  ui.fileSession.click();
});
ui.menuSettings.addEventListener('click', () => {
  setMenu(false);
  openSettings();
});
ui.exportSheet.addEventListener(
  'click',
  guard(() => {
    saveText(exportRoutineSheet(routine), 'text/markdown;charset=utf-8', `${safeFileName(routine.title)}-동작표.md`);
    toast('동작표를 받았어요. 단톡방에 바로 공유해 보세요!');
  }),
);

// Song strip
ui.songCards.addEventListener(
  'click',
  guard((e: MouseEvent) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-template]');
    const id = card?.dataset.template as TemplateId | undefined;
    if (id && ([...PRESET_IDS, ...SONG_IDS] as string[]).includes(id)) applyTemplate(id);
  }),
);
ui.uploadSongCard.addEventListener('click', () => ui.fileAudio.click());
ui.analysisJsonBtn.addEventListener('click', () => ui.fileAnalysis.click());
ui.songClear.addEventListener('click', () => {
  clearSong();
  toast('노래를 뺐어요. 안무는 그대로 남아 있어요.');
});

// Stage & transport
ui.viewFront.addEventListener('click', () => {
  stageView = 'front';
  renderStageView();
  renderPlayhead();
});
ui.viewTop.addEventListener('click', () => {
  stageView = 'top';
  renderStageView();
  renderPlayhead();
});
ui.playBtn.addEventListener('click', togglePlay);
ui.vPlay.addEventListener('click', togglePlay);
ui.prevBtn.addEventListener('click', () => stepCount(-1));
ui.nextBtn.addEventListener('click', () => stepCount(1));
ui.beatSlider.addEventListener('input', () => {
  pause();
  selectCount(Number(ui.beatSlider.value));
});
ui.slowBtn.addEventListener('click', () => {
  slowGen = !slowGen;
  ui.songAudio.playbackRate = slowGen ? 0.5 : 1;
  pressed(ui.slowBtn, slowGen);
});
ui.clickBtn.addEventListener('click', () => {
  clickOn = !clickOn;
  pressed(ui.clickBtn, clickOn);
});

// Bar settings
ui.formationChips.addEventListener('click', (e) => {
  const f = (e.target as HTMLElement).closest<HTMLElement>('[data-formation]')?.dataset.formation as FormationTemplate | undefined;
  if (!f || f === routine.bars[barIndex].formation) return;
  mutateBars((bars) => {
    bars[barIndex].formation = f;
    if (barIndex > 0) bars[barIndex].transitionCounts = safeMoveCounts(bars[barIndex - 1].formation, f, bars[barIndex].transitionCounts);
    const next = bars[barIndex + 1];
    if (next) next.transitionCounts = safeMoveCounts(f, next.formation, next.transitionCounts);
  });
});
ui.patternChips.addEventListener('click', (e) => {
  const p = (e.target as HTMLElement).closest<HTMLElement>('[data-pattern]')?.dataset.pattern as RoutinePattern | undefined;
  if (!p) return;
  mutateBars((bars) => {
    bars[barIndex].pattern = p;
    if (p === 'canon') bars[barIndex].waveDirection = bars[barIndex].waveDirection ?? 'left-to-right';
    else delete bars[barIndex].waveDirection;
  });
});
ui.waveChips.addEventListener('click', (e) => {
  const w = (e.target as HTMLElement).closest<HTMLElement>('[data-wave]')?.dataset.wave as WaveDirection | undefined;
  if (w) mutateBars((bars) => (bars[barIndex].waveDirection = w));
});
ui.moveChips.addEventListener('click', (e) => {
  const v = (e.target as HTMLElement).closest<HTMLElement>('[data-move]')?.dataset.move;
  if (v !== undefined && barIndex > 0) mutateBars((bars) => (bars[barIndex].transitionCounts = Number(v)));
});
ui.regenBar.addEventListener('click', () => {
  const locked = Array.from({ length: BAR_COUNTS }, (_, c) => c).filter((c) => locks.has(`${barIndex}:${c}`)).map((c) => c + 1);
  try {
    const next = regenerateRoutineBar(routine, barIndex, {
      seed: `${seed}:regen:${++seedCounter}`,
      difficulty,
      motifSync,
      locks: { upper: locked, lower: locked, pattern: true, formation: true },
      transitionCounts: routine.bars[barIndex].transitionCounts,
    });
    setRoutine(next);
    renderGen();
    renderEval();
    toast(locked.length ? `잠근 ${locked.length}개는 그대로 두고 새로 짰어요.` : `${barIndex + 1}마디를 새로 짰어요.`);
  } catch (e) {
    console.error(e);
    toast('잠근 카운트가 많아서 새로 짤 수 없어요. 잠금을 몇 개 풀어 주세요.', true);
  }
});

// Picture editor
ui.barChips.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-bar]')?.dataset.bar;
  if (b === undefined) return;
  pause();
  selectCount(Number(b) * BAR_COUNTS);
});
ui.countCards.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const lock = target.closest<HTMLElement>('[data-lock]')?.dataset.lock;
  if (lock !== undefined) {
    const key = `${barIndex}:${lock}`;
    if (locks.has(key)) locks.delete(key);
    else locks.add(key);
    renderCountCards();
    renderPicker();
    return;
  }
  const c = target.closest<HTMLElement>('[data-count]')?.dataset.count;
  if (c === undefined) return;
  pause();
  selectCount(barIndex * BAR_COUNTS + Number(c));
});
ui.countCards.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const c = (e.target as HTMLElement).dataset.count;
  if (c === undefined) return;
  e.preventDefault();
  selectCount(barIndex * BAR_COUNTS + Number(c));
});
ui.posePicker.addEventListener('click', (e) => {
  const pose = (e.target as HTMLElement).closest<HTMLElement>('[data-pose]')?.dataset.pose as RoutinePose | undefined;
  if (!pose) return;
  const motif = routine.bars[barIndex].motifId;
  mutateBars((bars) => {
    bars.forEach((bar, i) => {
      if (i === barIndex || (motifSync && motif !== null && bar.motifId === motif)) {
        bar.upper[countIndex] = pose;
        if (bar.alternateUpper) delete bar.alternateUpper;
      }
    });
  });
  seekTo(barIndex * BAR_COUNTS + countIndex);
});
ui.stepChips.addEventListener('click', (e) => {
  const step = (e.target as HTMLElement).closest<HTMLElement>('[data-step]')?.dataset.step as RoutineStep | undefined;
  if (step) mutateBars((bars) => (bars[barIndex].lower[countIndex] = step));
});
ui.lockCount.addEventListener('click', () => {
  const key = `${barIndex}:${countIndex}`;
  if (locks.has(key)) locks.delete(key);
  else locks.add(key);
  renderCountCards();
  renderPicker();
});
ui.motifSync.addEventListener('click', () => {
  motifSync = !motifSync;
  pressed(ui.motifSync, motifSync);
});

// Eval controls
ui.addVideoBtn.addEventListener('click', () => ui.fileVideo.click());
ui.addJsonBtn.addEventListener('click', () => ui.fileTrack.click());
ui.emptyVideoBtn.addEventListener('click', () => ui.fileVideo.click());
ui.emptyJsonBtn.addEventListener('click', () => ui.fileTrack.click());
ui.emptyDemoBtn.addEventListener('click', guard(() => loadDemo()));
ui.vSlider.addEventListener('input', () => {
  pause();
  if (overlay.hasVideo) {
    const dur = ui.practiceVideo.duration;
    if (Number.isFinite(dur)) ui.practiceVideo.currentTime = (Number(ui.vSlider.value) / 1000) * dur;
    playhead = videoBeat();
    renderPlayhead();
  } else {
    seekTo(Number(ui.vSlider.value));
  }
});
ui.optSkeleton.addEventListener('click', () => {
  overlay.showSkeleton = !overlay.showSkeleton;
  pressed(ui.optSkeleton, overlay.showSkeleton);
  renderPlayhead();
});
ui.optTarget.addEventListener('click', () => {
  overlay.showTarget = !overlay.showTarget;
  pressed(ui.optTarget, overlay.showTarget);
  renderPlayhead();
});
ui.optSlow.addEventListener('click', () => {
  slowEval = !slowEval;
  ui.practiceVideo.playbackRate = slowEval ? 0.5 : 1;
  pressed(ui.optSlow, slowEval);
});
ui.syncCount.addEventListener('click', () => {
  if (!overlay.hasVideo) {
    toast('먼저 연습 영상을 올려 주세요.');
    return;
  }
  pause();
  videoStart = ui.practiceVideo.currentTime;
  playhead = 0;
  renderPlayhead();
  toast('지금 화면을 1마디 1카운트로 맞췄어요.');
});
ui.practiceVideo.addEventListener('loadedmetadata', () => {
  playhead = videoBeat();
  renderEval();
});
ui.practiceVideo.addEventListener('seeked', () => {
  if (!playing) {
    playhead = videoBeat();
    renderPlayhead();
  }
});
ui.practiceVideo.addEventListener('ended', pause);
ui.practiceVideo.addEventListener('error', () => {
  if (!videoUrl) return;
  removeVideo();
  toast('이 영상은 브라우저에서 열 수 없어요. MP4(H.264)로 바꿔서 올려 주세요.', true);
});

ui.drillList.addEventListener('click', (e) => {
  const g = (e.target as HTMLElement).closest<HTMLElement>('[data-jump]')?.dataset.jump;
  if (g === undefined) return;
  pause();
  seekTo(Number(g));
  ui.videoBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});
ui.snapshotBtn.addEventListener('click', () => {
  if (!report || !hasEvalData()) {
    toast('먼저 연습 결과를 불러와 주세요.');
    return;
  }
  if (!attempt1) {
    attempt1 = report;
    toast('1차 연습을 기록했어요.');
  } else if (attempt1 === report) {
    toast('다시 연습한 결과를 불러온 뒤 눌러 주세요.');
  }
  renderCompare();
});
ui.compareBox.addEventListener('click', (e) => {
  const action = (e.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action;
  if (action === 'demo-retry') loadDemo(true);
  if (action === 'reset-attempt') {
    attempt1 = null;
    renderCompare();
  }
});
ui.modeConsensus.addEventListener('click', () => {
  evalMode = 'consensus';
  recomputeReport();
  renderEval();
});
ui.modeReference.addEventListener('click', () => {
  evalMode = 'reference';
  recomputeReport();
  renderEval();
});
ui.timeline.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const jump = target.closest<HTMLElement>('[data-jump]')?.dataset.jump;
  if (jump !== undefined) {
    pause();
    seekTo(Number(jump));
    return;
  }
  const cell = target.closest<HTMLElement>('.cell');
  if (!cell?.dataset.m || !cell.dataset.g) return;
  pause();
  seekTo(Number(cell.dataset.g));
  openCellEditor(Number(cell.dataset.m), Number(cell.dataset.g));
});

// Dialogs
ui.cellIntent.addEventListener('change', () => (ui.cellIntentReason.hidden = !ui.cellIntent.checked));
ui.cellSave.addEventListener('click', () => commitCell(false));
ui.cellClear.addEventListener('click', () => commitCell(true));
ui.cellCancel.addEventListener('click', () => ui.cellDialog.close());
ui.cellDialog.addEventListener('close', () => (editing = null));
for (const input of [ui.setMembers, ui.setBpm, ui.setBars]) input.addEventListener('input', syncSettingsOutputs);
ui.setLevelEasy.addEventListener('click', () => ((settingsLevel = 'beginner'), syncSettingsOutputs()));
ui.setLevelHard.addEventListener('click', () => ((settingsLevel = 'advanced'), syncSettingsOutputs()));
ui.settingsApply.addEventListener('click', guard(applySettings));
ui.settingsCancel.addEventListener('click', () => ui.settingsDialog.close());

// Files
bindFile(ui.fileAudio, loadAudioFile);
bindFile(ui.fileAnalysis, async (file) => loadAnalysisJson((await readJson(file)).json));
bindFile(ui.fileSession, async (file) => loadSessionText(await file.text()));
bindFile(ui.fileVideo, loadVideo);
bindFile(ui.fileTrack, async (file) => importTrackText(await file.text()));

// Global drag & drop
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  dragDepth++;
  ui.dropZone.hidden = false;
});
window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) ui.dropZone.hidden = true;
});
window.addEventListener(
  'drop',
  guard(async (e: DragEvent) => {
    e.preventDefault();
    dragDepth = 0;
    ui.dropZone.hidden = true;
    const files = Array.from(e.dataTransfer?.files ?? []);
    // Videos before track JSON so the overlay lands on the right clip
    files.sort((a, b) => Number(!/^video\//.test(a.type)) - Number(!/^video\//.test(b.type)));
    for (const file of files) await routeFile(file);
  }),
);

// Keyboard
function isTyping(target: EventTarget | null): boolean {
  const node = target as HTMLElement | null;
  return !!node && (node.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(node.tagName));
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setMenu(false);
  if (isTyping(e.target) || ui.cellDialog.open || ui.settingsDialog.open || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    stepCount(-1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    stepCount(1);
  }
});

window.addEventListener('hashchange', () => setTab(tabFromHash()));
new ResizeObserver(() => {
  if (tab === 'eval' && !playing) renderPlayhead();
}).observe(ui.videoBox);
window.addEventListener('beforeunload', () => {
  transport.unload();
  if (videoUrl) URL.revokeObjectURL(videoUrl);
});

/* ───────────────────────────── Boot ───────────────────────────── */

buildPicker();
recomputeReport();
renderAll();
setTab(tabFromHash());
renderPlayhead();
