import {
  BAR_COUNTS,
  ROUTINE_POSES,
  ROUTINE_STEPS,
  expandRoutine,
  formationPositions,
  parseRoutine,
  parseRoutineSession,
  routineRoleForMember,
  serializeRoutineSession,
  type FormationTemplate,
  type Routine,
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
  regenerateRoutineBar,
  type Difficulty,
  type RoutinePresetId,
} from '../../../packages/kc-gen/src/index.ts';
import {
  compareRoutineReports,
  evaluateRoutine,
  type RoutineEvaluationReport,
} from '../../../packages/kc-eval/src/index.ts';
import { MetronomePlayer } from './metronome.ts';
import { renderFrontSquadStage, renderTopDownStage } from './stage-renderer.ts';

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

function el<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element ${selector}`);
  return found;
}

const settingsForm = el<HTMLFormElement>('#settings-form');
const titleInput = el<HTMLInputElement>('#title-input');
const bpmInput = el<HTMLInputElement>('#bpm');
const difficultyInput = el<HTMLSelectElement>('#difficulty');
const barCountInput = el<HTMLSelectElement>('#bar-count');
const seedInput = el<HTMLInputElement>('#seed');
const membersInput = el<HTMLTextAreaElement>('#members');

const frontSvg = el<SVGSVGElement>('#front-stage-svg');
const topDownSvg = el<SVGSVGElement>('#topdown-stage-svg');
const playheadLabel = el<HTMLParagraphElement>('#playhead-label');
const playToggle = el<HTMLButtonElement>('#play-toggle');
const loopBarCheckbox = el<HTMLInputElement>('#loop-bar');
const metronomeCheckbox = el<HTMLInputElement>('#metronome-toggle');
const overlayCheckbox = el<HTMLInputElement>('#overlay-toggle');
const timelineContainer = el<HTMLDivElement>('#bar-timeline');

const barSectionSelect = el<HTMLSelectElement>('#bar-section');
const barMotifSelect = el<HTMLSelectElement>('#bar-motif');
const barPatternSelect = el<HTMLSelectElement>('#bar-pattern');
const barWaveWrap = el<HTMLLabelElement>('#bar-wave-wrap');
const barWaveSelect = el<HTMLSelectElement>('#bar-wave-dir');
const barFormationSelect = el<HTMLSelectElement>('#bar-formation');
const barTransitionSelect = el<HTMLSelectElement>('#bar-transition');
const patternLock = el<HTMLInputElement>('#pattern-lock');
const formationLock = el<HTMLInputElement>('#formation-lock');
const motifSyncCheckbox = el<HTMLInputElement>('#motif-sync');
const auditStrip = el<HTMLDivElement>('#audit-strip');

const syncStripEl = el<HTMLDivElement>('#sync-strip');
const barArrivalOffsetInput = el<HTMLInputElement>('#bar-arrival-offset');
const formationEvalDetail = el<HTMLParagraphElement>('#formation-eval-detail');

const editDialog = el<HTMLDialogElement>('#edit-dialog');
const editPose = el<HTMLSelectElement>('#edit-pose');
const editTiming = el<HTMLInputElement>('#edit-timing');
const editConfidence = el<HTMLInputElement>('#edit-confidence');
const editOccluded = el<HTMLInputElement>('#edit-occluded');
const editOverride = el<HTMLInputElement>('#edit-override');
const editOverrideReasonWrap = el<HTMLLabelElement>('#edit-override-reason-wrap');
const editOverrideReason = el<HTMLInputElement>('#edit-override-reason');

const sessionFile = el<HTMLInputElement>('#session-file');
const openSession = el<HTMLButtonElement>('#open-session');
const videoInput = el<HTMLInputElement>('#video-file');
const video = el<HTMLVideoElement>('#video-preview');
const closeVideo = el<HTMLButtonElement>('#video-clear');
const videoSyncStartBtn = el<HTMLButtonElement>('#video-sync-start');
const videoSyncClearBtn = el<HTMLButtonElement>('#video-sync-clear');
const videoSyncStatus = el<HTMLParagraphElement>('#video-sync-status');

const metronome = new MetronomePlayer();

let activePreset: RoutinePresetId | null = 'elka-5-front';
let routine: Routine = generateRoutine({ seed: 'elka-2026', preset: 'elka-5-front' });
let activeBarIndex = 0;
let playheadFloat = 0;
let rafId: number | null = null;
let lastRafTs: number | null = null;
let mode: 'reference' | 'consensus' = 'reference';
let syntheticScenario: 'wave-delay' | 'retry-improved' | null = 'wave-delay';

const locks = { upper: new Set<number>(), lower: new Set<number>() };
const manualCells = new Set<string>();
let observations: (RoutineSessionCellObservation | null)[][] = buildScenarioObservations(routine, 'wave-delay');
let formationObservations: RoutineFormationObservation[] = buildScenarioFormations(routine, 'wave-delay');
let overrides: RoutineSessionOverride[] = [];
let attempt1Snapshot: RoutineEvaluationReport | null = null;
let latestReport: RoutineEvaluationReport | null = null;
let editing: { memberIndex: number; globalIndex: number } | null = null;
let videoUrl: string | null = null;
let videoStartSeconds: number | null = null;
let importedMembers: { text: string; names: string[] } | null = null;

function playheadInt(): number {
  const total = routine.bars.length * BAR_COUNTS;
  return ((Math.floor(playheadFloat) % total) + total) % total;
}

function formValues() {
  const title = titleInput.value.trim();
  const bpm = bpmInput.valueAsNumber;
  const members =
    importedMembers?.text === membersInput.value
      ? importedMembers.names
      : membersInput.value
          .split(/[,\n]/)
          .map((n) => n.trim())
          .filter(Boolean);
  const seed = seedInput.value.trim();
  const barCount = Number(barCountInput.value);
  const difficulty = difficultyInput.value as Difficulty;

  if (!title) throw new Error('루틴 제목을 입력하세요.');
  if (!Number.isFinite(bpm) || bpm <= 0) throw new Error('유효한 양수 템포를 입력하세요.');
  if (!members.length || new Set(members).size !== members.length) {
    throw new Error('팀원 이름을 하나 이상 입력하고 중복되지 않게 해 주세요.');
  }
  if (!seed) throw new Error('생성 시드를 입력하세요.');

  return { title, bpm, members, seed, barCount, difficulty };
}

function setMessage(message: string, error = false, selector = '#settings-message') {
  const node = el<HTMLParagraphElement>(selector);
  node.textContent = message;
  node.dataset.error = String(error);
}

function blankObservations(target: Routine): (RoutineSessionCellObservation | null)[][] {
  const total = target.bars.length * BAR_COUNTS;
  return target.members.map(() => Array<null>(total).fill(null));
}

function buildScenarioObservations(
  target: Routine,
  scenario: 'wave-delay' | 'retry-improved',
): (RoutineSessionCellObservation | null)[][] {
  const expanded = expandRoutine(target);
  const grid = expanded.cells.map((row, m) =>
    row.map((cell, g): RoutineSessionCellObservation | null =>
      cell
        ? {
            pose: cell.pose,
            timingOffsetMs: ((m + g) % 5 - 2) * 14,
            confidence: 0.93,
          }
        : null,
    ),
  );

  const canonBarIndex = target.bars.findIndex((b) => b.pattern === 'canon');
  const chorusBarIndex = Math.min(2, target.bars.length - 1);

  if (scenario === 'wave-delay') {
    if (canonBarIndex >= 0) {
      const start = canonBarIndex * BAR_COUNTS;
      const end = start + BAR_COUNTS;
      target.members.forEach((_, m) => {
        for (let g = start; g < end; g++) {
          const cell = expanded.cells[m][g];
          if (cell && cell.sourceBarIndex === canonBarIndex && cell.sourceCountInBar === 1) {
            grid[m][g] = { ...grid[m][g], timingOffsetMs: 145 };
          }
        }
      });
    }
    const chorusStart = chorusBarIndex * BAR_COUNTS;
    if (expanded.cells[0][chorusStart + 3]) {
      const planned = expanded.cells[0][chorusStart + 3]!.pose;
      grid[0][chorusStart + 3] = {
        pose: planned === 't' ? 'high-v' : 't',
        timingOffsetMs: -135,
        confidence: 0.9,
      };
    }
    if (target.members.length > 1 && expanded.cells[1][chorusStart + 4]) {
      grid[1][chorusStart + 4] = {
        pose: 'neutral',
        timingOffsetMs: 220,
        occluded: true,
        confidence: 0.38,
      };
    }
    return grid;
  }

  const chorusStart = chorusBarIndex * BAR_COUNTS;
  if (target.members.length > 1 && expanded.cells[1][chorusStart + 4]) {
    grid[1][chorusStart + 4] = {
      pose: expanded.cells[1][chorusStart + 4]!.pose,
      timingOffsetMs: 125,
      confidence: 0.88,
    };
  }
  return grid;
}

function buildScenarioFormations(
  target: Routine,
  scenario: 'wave-delay' | 'retry-improved',
): RoutineFormationObservation[] {
  const chorusBarIndex = Math.min(2, target.bars.length - 1);
  const pts = formationPositions(target.bars[chorusBarIndex].formation, target.members.length).map(
    (pt) => ({ ...pt }),
  );
  if (scenario === 'wave-delay' && pts.length > 1) {
    const lastIdx = pts.length - 1;
    pts[lastIdx] = {
      x: Math.max(-0.95, pts[lastIdx].x - 0.21), // ~0.84m inward drift
      y: pts[lastIdx].y,
    };
    return [
      {
        barIndex: chorusBarIndex,
        observedPositions: pts,
        arrivalOffsetMs: 145,
      },
    ];
  }
  return [
    {
      barIndex: chorusBarIndex,
      observedPositions: pts,
      arrivalOffsetMs: 35,
    },
  ];
}

function realObservations(): (RoutineSessionCellObservation | null)[][] {
  if (!syntheticScenario) return observations;
  return observations.map((row, m) =>
    row.map((cell, g) => (manualCells.has(`${m}-${g}`) ? cell : null)),
  );
}

function confirmReplacement(): boolean {
  const hasManual = realObservations().some((row) =>
    row.some((cell) => cell?.pose != null || cell?.timingOffsetMs != null || cell?.occluded),
  );
  return (
    (!hasManual && overrides.length === 0) ||
    window.confirm('현재 직접 입력한 관찰값이나 의도 허용 기록이 초기화됩니다. 계속하시겠습니까?')
  );
}

function syncVideoToPlayhead() {
  if (videoStartSeconds === null || video.hidden) return;
  const targetTime = videoStartSeconds + playheadInt() * (60 / routine.bpm);
  if (!Number.isFinite(targetTime)) return;
  const clamped = Number.isFinite(video.duration)
    ? Math.min(video.duration, Math.max(0, targetTime))
    : Math.max(0, targetTime);
  video.currentTime = clamped;
}

function stopPlayback() {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
  lastRafTs = null;
  playheadFloat = playheadInt();
  playToggle.textContent = '재생';
}

function renderPreviewFrame(report: RoutineEvaluationReport) {
  const expanded = expandRoutine(routine);
  const curr = playheadInt();
  const playBar = Math.floor(curr / BAR_COUNTS);
  const countInBar = (curr % BAR_COUNTS) + 1;
  playheadLabel.textContent = `${playBar + 1}마디 · ${sectionLabels[routine.bars[playBar].section]} · ${countInBar}카운트 (${curr + 1} / ${expanded.totalCounts})`;

  renderFrontSquadStage(
    frontSvg,
    routine,
    expanded,
    playheadFloat,
    report,
    overlayCheckbox.checked,
  );
  const fObs = formationObservations.find((item) => item.barIndex === playBar);
  renderTopDownStage(topDownSvg, routine, expanded, playheadFloat, fObs);
}

function tickPlayback(now: number) {
  if (rafId === null) return;
  if (lastRafTs === null) lastRafTs = now;
  const dt = Math.max(0, Math.min(0.1, (now - lastRafTs) / 1000));
  lastRafTs = now;

  const prevGlobal = playheadInt();
  const total = routine.bars.length * BAR_COUNTS;
  const deltaBeats = dt * (routine.bpm / 60);

  if (loopBarCheckbox.checked) {
    const start = activeBarIndex * BAR_COUNTS;
    const rel = ((playheadFloat - start + deltaBeats) % BAR_COUNTS + BAR_COUNTS) % BAR_COUNTS;
    playheadFloat = start + rel;
  } else {
    playheadFloat = (playheadFloat + deltaBeats) % total;
  }

  const nextGlobal = playheadInt();
  if (nextGlobal !== prevGlobal) {
    if (!loopBarCheckbox.checked) {
      activeBarIndex = Math.floor(nextGlobal / BAR_COUNTS);
    }
    metronome.playCountClick((nextGlobal % BAR_COUNTS) + 1, !metronomeCheckbox.checked);
    renderAll();
  } else if (latestReport) {
    renderPreviewFrame(latestReport);
  }

  rafId = window.requestAnimationFrame(tickPlayback);
}

function stepPlayhead(delta: number, playAudio = false) {
  const total = routine.bars.length * BAR_COUNTS;
  const base = playheadInt();
  if (loopBarCheckbox.checked) {
    const start = activeBarIndex * BAR_COUNTS;
    const rel = (base - start + delta + BAR_COUNTS) % BAR_COUNTS;
    playheadFloat = start + rel;
  } else {
    playheadFloat = (base + delta + total) % total;
    activeBarIndex = Math.floor(playheadFloat / BAR_COUNTS);
  }
  if (playAudio) {
    metronome.playCountClick((playheadInt() % BAR_COUNTS) + 1, !metronomeCheckbox.checked);
  }
  syncVideoToPlayhead();
  renderAll();
}

function togglePlayback() {
  if (rafId !== null) {
    stopPlayback();
    renderAll();
    return;
  }
  playToggle.textContent = '일시정지';
  metronome.playCountClick((playheadInt() % BAR_COUNTS) + 1, !metronomeCheckbox.checked);
  lastRafTs = null;
  rafId = window.requestAnimationFrame(tickPlayback);
}

function insertHead(selector: string, firstLabel: string, highlightCol?: number) {
  const header = el<HTMLTableSectionElement>(selector);
  header.replaceChildren();
  const row = header.insertRow();
  [firstLabel, ...Array.from({ length: BAR_COUNTS }, (_, i) => String(i + 1))].forEach((label, col) => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    if (highlightCol !== undefined && col === highlightCol + 1) {
      th.dataset.activeCol = 'true';
    }
    row.append(th);
  });
}

function appendRowLabel(row: HTMLTableRowElement, label: string, role?: string) {
  const th = document.createElement('th');
  th.scope = 'row';
  th.textContent = label;
  if (role) {
    const span = document.createElement('span');
    span.className = 'role';
    span.textContent = role;
    th.append(span);
  }
  row.append(th);
}

function renderStageAndTimeline(report: RoutineEvaluationReport) {
  const currentBar = routine.bars[activeBarIndex];
  renderPreviewFrame(report);

  timelineContainer.replaceChildren();
  routine.bars.forEach((bar, barIndex) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bar-pill';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(barIndex === activeBarIndex));
    const barEval = report.bars[barIndex];
    const hasAlert =
      barEval.formationEval.hasAlert ||
      (barEval.waveAnalysis != null &&
        barEval.waveAnalysis.status !== 'ok' &&
        barEval.waveAnalysis.status !== 'insufficient');
    btn.dataset.alert = String(hasAlert);

    const title = document.createElement('strong');
    title.textContent = `${barIndex + 1}마디 · ${sectionLabels[bar.section]}${bar.motifId ? ` [${bar.motifId}]` : ''}`;
    const sub = document.createElement('span');
    sub.textContent = `${patternLabels[bar.pattern]} · ${formationLabels[bar.formation]}${bar.transitionCounts ? ` (${bar.transitionCounts}박 이동)` : ''}`;
    btn.append(title, sub);

    btn.addEventListener('click', () => {
      activeBarIndex = barIndex;
      playheadFloat = barIndex * BAR_COUNTS;
      locks.upper.clear();
      locks.lower.clear();
      syncVideoToPlayhead();
      renderAll();
    });
    timelineContainer.append(btn);
  });

  document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.preset === activePreset));
  });

  barSectionSelect.value = currentBar.section;
  barMotifSelect.value = currentBar.motifId ?? '';
  barPatternSelect.value = currentBar.pattern;
  barWaveWrap.hidden = currentBar.pattern !== 'canon';
  barWaveSelect.value = currentBar.waveDirection ?? 'left-to-right';
  barFormationSelect.value = currentBar.formation;
  barTransitionSelect.value = String(currentBar.transitionCounts);
  barTransitionSelect.disabled = activeBarIndex === 0;
}

function renderScore() {
  const currentBar = routine.bars[activeBarIndex];
  const totalCounts = routine.bars.length * BAR_COUNTS;
  el('#score-meta').textContent = `${routine.bpm} BPM · ${routine.members.length}명 · 총 ${totalCounts}카운트 · 현재 ${activeBarIndex + 1}마디 편집 중`;

  const currGlobal = playheadInt();
  const activeColInBar =
    Math.floor(currGlobal / BAR_COUNTS) === activeBarIndex ? currGlobal % BAR_COUNTS : undefined;
  insertHead('.track-grid thead', '트랙', activeColInBar);

  const body = el<HTMLTableSectionElement>('#tracks');
  body.replaceChildren();
  for (const track of ['upper', 'lower'] as const) {
    const title = track === 'upper' ? '상체' : '발동작';
    const row = body.insertRow();
    appendRowLabel(row, title);

    for (let index = 0; index < BAR_COUNTS; index++) {
      const count = index + 1;
      const cellDiv = document.createElement('div');
      cellDiv.className = 'track-cell';

      const select = document.createElement('select');
      select.className = 'cue-select';
      select.setAttribute('aria-label', `${activeBarIndex + 1}마디 ${title} ${count}카운트 동작 선택`);
      if (track === 'upper') {
        ROUTINE_POSES.forEach((pose) => {
          select.add(new Option(poseLabels[pose], pose));
        });
        select.value = currentBar.upper[index];
      } else {
        ROUTINE_STEPS.forEach((step) => {
          select.add(new Option(stepLabels[step], step));
        });
        select.value = currentBar.lower[index];
      }

      select.addEventListener('change', () => {
        const nextBars = routine.bars.map((bar, idx) => {
          const clone = structuredClone(bar);
          if (idx === activeBarIndex) {
            if (track === 'upper') clone.upper[index] = select.value as RoutinePose;
            else clone.lower[index] = select.value as RoutineStep;
          } else if (
            track === 'upper' &&
            motifSyncCheckbox.checked &&
            currentBar.motifId &&
            bar.motifId === currentBar.motifId
          ) {
            clone.upper[index] = select.value as RoutinePose;
          }
          return clone;
        });
        routine = parseRoutine({ ...routine, bars: nextBars });
        renderAll();
      });

      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = 'lock-btn';
      const locked = locks[track].has(count);
      lockBtn.textContent = locked ? '잠김' : '잠금';
      lockBtn.setAttribute('aria-label', `${activeBarIndex + 1}마디 ${title} ${count}카운트 잠금`);
      lockBtn.setAttribute('aria-pressed', String(locked));
      lockBtn.addEventListener('click', () => {
        if (!locks[track].delete(count)) locks[track].add(count);
        const nowLocked = locks[track].has(count);
        lockBtn.textContent = nowLocked ? '잠김' : '잠금';
        lockBtn.setAttribute('aria-pressed', String(nowLocked));
      });

      cellDiv.append(select, lockBtn);
      row.insertCell().append(cellDiv);
    }
  }

  const audit = auditRoutine(routine);
  auditStrip.replaceChildren();
  const badges: { text: string; warn: boolean }[] = [
    {
      text: audit.transitionWarnings.length
        ? `동선 주의 ${audit.transitionWarnings.length}건`
        : `동선·속도 안전 (최대 ${audit.maxTransitionSpeedMps}m/s · 최소간격 ${audit.minSeparationM}m)`,
      warn: audit.transitionWarnings.length > 0,
    },
    {
      text: `파도 꼬리 ${audit.canonTailPreserved}셀 다음 마디 연결`,
      warn: false,
    },
    {
      text: audit.motifConsistent ? '후렴 모티프 일관성 유지' : '후렴 모티프 분리됨',
      warn: !audit.motifConsistent,
    },
    {
      text: audit.sightlineWarnings.length
        ? `시야 참고 ${audit.sightlineWarnings.length}건`
        : audit.staminaWarnings.length
          ? `체력 주의 ${audit.staminaWarnings.length}건`
          : '시야·체력 기준 양호',
      warn: audit.staminaWarnings.length > 0 || audit.sightlineWarnings.length > 0,
    },
  ];
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = 'audit-badge';
    span.dataset.warn = String(b.warn);
    span.textContent = b.text;
    auditStrip.append(span);
  }
}

function renderSyncStrip(report: RoutineEvaluationReport) {
  syncStripEl.replaceChildren();
  const total = routine.bars.length * BAR_COUNTS;
  const currGlobal = playheadInt();

  routine.members.forEach((member, m) => {
    const rowDiv = document.createElement('div');
    rowDiv.className = 'sync-row';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'sync-member';
    nameSpan.textContent = member;
    rowDiv.append(nameSpan);

    for (let g = 0; g < total; g++) {
      const cell = report.cells[m][g];
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'sync-tile';
      tile.dataset.pose = cell.pose.status;
      tile.dataset.timingAlert = String(cell.timing.status === 'early' || cell.timing.status === 'late');
      tile.dataset.barEnd = String((g + 1) % BAR_COUNTS === 0 && g + 1 < total);
      tile.dataset.activeCol = String(g === currGlobal);
      const label = `${member} ${cell.barIndex + 1}마디 ${cell.countInBar}카운트`;
      tile.setAttribute('aria-label', label);
      tile.title = label;
      tile.addEventListener('click', () => {
        stopPlayback();
        activeBarIndex = cell.barIndex;
        playheadFloat = g;
        syncVideoToPlayhead();
        renderAll();
      });
      rowDiv.append(tile);
    }
    syncStripEl.append(rowDiv);
  });
}

function offsetLabel(offset: number | null): string {
  return offset === null ? '— ms' : `${offset > 0 ? '+' : ''}${offset} ms`;
}

function openEditor(memberIndex: number, globalIndex: number, evalCell: RoutineEvaluationReport['cells'][number][number]) {
  editing = { memberIndex, globalIndex };
  const existing = observations[memberIndex][globalIndex];
  const isExample = syntheticScenario !== null && existing !== null && !manualCells.has(`${memberIndex}-${globalIndex}`);
  el<HTMLParagraphElement>('#edit-example').hidden = !isExample;
  el('#edit-title').textContent = `${routine.members[memberIndex]} · ${evalCell.barIndex + 1}마디 ${evalCell.countInBar}카운트`;
  const target = evalCell.pose.expected;
  const source = mode === 'reference' ? '기준 안무' : '팀 다수';
  el('#edit-target').textContent = target
    ? `${source} 기대 자세 · ${poseLabels[target]}`
    : '이 카운트의 비교 목표가 없습니다.';

  editPose.value = existing?.pose ?? '';
  editTiming.value = existing?.timingOffsetMs != null ? String(existing.timingOffsetMs) : '';
  editConfidence.value = existing?.confidence != null ? String(existing.confidence) : '0.90';
  editOccluded.checked = Boolean(existing?.occluded || existing?.idSwitchRisk);

  const currentOverride = overrides.find(
    (ov) =>
      ov.barIndex === evalCell.barIndex &&
      ov.memberIndex === memberIndex &&
      ov.countInBar === evalCell.countInBar,
  );
  editOverride.checked = Boolean(currentOverride);
  editOverrideReason.value = currentOverride?.reason ?? '리더 의도 변형';
  editOverrideReasonWrap.hidden = !editOverride.checked;
  editDialog.showModal();
}

function renderEvaluation(): RoutineEvaluationReport {
  const expanded = expandRoutine(routine);
  const report = evaluateRoutine(routine, observations, {
    mode,
    formationObservations,
    overrides,
  });
  latestReport = report;

  el('#mode-hint').textContent =
    mode === 'reference'
      ? '생성/편집한 5-트랙 안무를 기준으로 자세·파도·대형·보류를 평가합니다.'
      : '같은 역할군 내 과반 일치 자세를 기준으로 비교합니다.';

  const hasExample =
    syntheticScenario !== null &&
    observations.some((row, m) => row.some((cell, g) => cell !== null && !manualCells.has(`${m}-${g}`)));
  el('#observation-status').textContent = hasExample
    ? syntheticScenario === 'wave-delay'
      ? '합성 시나리오 1 적용 중 (파도 전체 지연 + 3마디 대형 이탈 + 가림 보류 예시).'
      : '합성 시나리오 2 적용 중 (파도·대형·자세 교정 후 재시도 예시).'
    : '직접 입력한 관찰값을 기준으로 평가 중입니다.';

  renderSyncStrip(report);

  const {
    poseCompared,
    poseMatched,
    timingCompared,
    timingWithinTolerance,
    abstainedCount,
    overriddenCount,
    falseAlarmsPrevented,
    formationAlerts,
  } = report.summary;

  el('#pose-summary').textContent = poseCompared ? `${poseMatched} / ${poseCompared}` : '—';
  el('#timing-summary').textContent = timingCompared ? `${timingWithinTolerance} / ${timingCompared}` : '—';
  el('#timing-tolerance').textContent = `±${report.timingToleranceMs} ms`;
  el('#formation-summary').textContent = formationAlerts ? `${formationAlerts}마디 주의` : '안전 (0건)';
  el('#safety-summary').textContent = `보류 ${abstainedCount} · 허용 ${overriddenCount}${falseAlarmsPrevented ? ` (오경보 ${falseAlarmsPrevented}건 방지)` : ''}`;

  const barSummary = report.bars[activeBarIndex];
  const fObs = formationObservations.find((item) => item.barIndex === activeBarIndex);
  barArrivalOffsetInput.value = fObs?.arrivalOffsetMs != null ? String(fObs.arrivalOffsetMs) : '';
  formationEvalDetail.textContent = barSummary.formationEval.summary;

  const waveCard = el<HTMLDivElement>('#wave-card');
  if (barSummary.waveAnalysis) {
    waveCard.hidden = false;
    const w = barSummary.waveAnalysis;
    const stats = el<HTMLDivElement>('#wave-stats');
    stats.replaceChildren();
    const pills = [
      `진입 순서: ${w.orderCorrect ? '정상' : `역전 ${w.orderInversions}건`}`,
      `단원 간 간격 편차: ${w.intervalSpreadMs !== null ? `±${w.intervalSpreadMs}ms` : '—'}`,
      `전체 음악 지연: ${w.globalMusicOffsetMs !== null ? `${w.globalMusicOffsetMs > 0 ? '+' : ''}${w.globalMusicOffsetMs}ms` : '—'}`,
    ];
    pills.forEach((txt) => {
      const span = document.createElement('span');
      span.textContent = txt;
      stats.append(span);
    });
    el('#wave-diagnosis').textContent = w.diagnosis;
  } else {
    waveCard.hidden = true;
  }

  const currGlobal = playheadInt();
  const activeColInBar =
    Math.floor(currGlobal / BAR_COUNTS) === activeBarIndex ? currGlobal % BAR_COUNTS : undefined;
  insertHead('.observation-grid thead', `${activeBarIndex + 1}마디 팀원`, activeColInBar);

  const barStart = activeBarIndex * BAR_COUNTS;
  const currentBar = routine.bars[activeBarIndex];
  const body = el<HTMLTableSectionElement>('#observations');
  body.replaceChildren();

  routine.members.forEach((member, memberIndex) => {
    const role = routineRoleForMember(currentBar, memberIndex, routine.members.length);
    const row = body.insertRow();
    appendRowLabel(row, member, role.roleLabel);

    for (let col = 0; col < BAR_COUNTS; col++) {
      const globalIndex = barStart + col;
      const planned = expanded.cells[memberIndex][globalIndex];
      const evalCell = report.cells[memberIndex][globalIndex];
      const td = row.insertCell();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.position = `${memberIndex}-${col}`;
      td.append(btn);

      if (!planned) {
        btn.textContent = '진입 전';
        btn.disabled = true;
        continue;
      }

      btn.dataset.pose = evalCell.pose.status;
      btn.dataset.timing = evalCell.timing.status;

      const topSpan = document.createElement('span');
      topSpan.className = 'planned';
      topSpan.textContent = poseLabels[planned.pose];

      const footSpan = document.createElement('span');
      footSpan.className = 'footwork';
      footSpan.textContent = planned.tailCarry
        ? `파도 꼬리(${planned.sourceBarIndex + 1}마디)`
        : stepLabels[planned.step];

      const obsSpan = document.createElement('span');
      obsSpan.className = 'observation-value';
      if (evalCell.pose.status === 'abstained') {
        obsSpan.textContent = `보류 · ${evalCell.pose.abstentionReason}`;
      } else if (evalCell.pose.status === 'overridden') {
        obsSpan.textContent = `의도 허용 · ${evalCell.pose.overrideReason}`;
      } else {
        obsSpan.textContent = `관찰 · ${evalCell.pose.observed ? poseLabels[evalCell.pose.observed] : '미기록'}`;
      }

      const small = document.createElement('small');
      small.textContent = offsetLabel(evalCell.timing.offsetMs);

      btn.append(topSpan, footSpan, obsSpan, small);
      btn.addEventListener('click', () => openEditor(memberIndex, globalIndex, evalCell));
    }
  });

  if (attempt1Snapshot) {
    const diff = compareRoutineReports(attempt1Snapshot, report);
    el('#retry-diff-summary').textContent = diff.summaryLines.join(' · ');
  } else {
    el('#retry-diff-summary').textContent =
      '1차 시도를 저장한 뒤 관찰값을 수정하거나 시나리오 2를 불러오면 교정 변화를 비교합니다.';
  }

  const drillList = el<HTMLUListElement>('#feedback-list');
  const frag = document.createDocumentFragment();
  for (const card of report.drillCards) {
    const li = document.createElement('li');
    li.className = 'drill-card';
    li.dataset.category = card.category;
    const title = document.createElement('strong');
    title.textContent = card.title;
    const detail = document.createElement('span');
    detail.textContent = card.detail;
    li.append(title, detail);
    frag.append(li);
  }
  drillList.replaceChildren(frag);
  drillList.hidden = !report.drillCards.length;
  const empty = el<HTMLParagraphElement>('#feedback-empty');
  empty.hidden = report.drillCards.length > 0;
  empty.textContent =
    poseCompared || timingCompared
      ? '현재 기록된 범위에서 교정이 필요한 항목이 없습니다.'
      : '관찰값을 입력하면 근거 기반 드릴 카드가 표시됩니다.';

  return report;
}

function renderAll() {
  const report = renderEvaluation();
  renderScore();
  renderStageAndTimeline(report);
}

function syncFormFromRoutine(target: Routine) {
  titleInput.value = target.title;
  bpmInput.value = String(target.bpm);
  barCountInput.value = String(target.bars.length);
  membersInput.value = target.members.join(', ');
  importedMembers = { text: membersInput.value, names: [...target.members] };
}

function applyNewRoutine(next: Routine, msg: string, scenario: 'wave-delay' | null = null) {
  stopPlayback();
  routine = next;
  activeBarIndex = 0;
  playheadFloat = 0;
  locks.upper.clear();
  locks.lower.clear();
  overrides = [];
  attempt1Snapshot = null;
  manualCells.clear();
  syntheticScenario = scenario;
  observations = scenario ? buildScenarioObservations(next, scenario) : blankObservations(next);
  formationObservations = scenario ? buildScenarioFormations(next, scenario) : [];
  syncFormFromRoutine(next);
  renderAll();
  setMessage(msg);
}

document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const presetId = btn.dataset.preset as RoutinePresetId;
    if (!confirmReplacement()) return;
    activePreset = presetId;
    const presetCfg = ROUTINE_PRESETS[presetId];
    seedInput.value = `${presetId}-2026`;
    const next = generateRoutine({
      seed: seedInput.value,
      preset: presetId,
      difficulty: difficultyInput.value as Difficulty,
    });
    applyNewRoutine(next, `${presetCfg.label} 프리셋을 불러왔습니다.`, 'wave-delay');
  });
});

settingsForm.addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const vals = formValues();
    if (!confirmReplacement()) return;
    activePreset = null;
    const next = generateRoutine({
      title: vals.title,
      bpm: vals.bpm,
      members: vals.members,
      seed: vals.seed,
      barCount: vals.barCount,
      difficulty: vals.difficulty,
    });
    applyNewRoutine(next, '새 다중 마디 안무를 생성했습니다.', null);
  } catch (error) {
    setMessage(error instanceof Error ? error.message : '안무를 생성할 수 없습니다.', true);
  }
});

function updateActiveBarField(mutator: (draft: Routine['bars'][number]) => void) {
  const nextBars = routine.bars.map((bar, idx) => {
    if (idx !== activeBarIndex) return { ...bar };
    const clone = structuredClone(bar);
    mutator(clone);
    if (clone.pattern === 'canon' && !clone.waveDirection) clone.waveDirection = 'left-to-right';
    if (clone.pattern !== 'canon') delete clone.waveDirection;
    return clone;
  });
  routine = parseRoutine({ ...routine, bars: nextBars });
  renderAll();
}

barSectionSelect.addEventListener('change', () => {
  updateActiveBarField((bar) => {
    bar.section = barSectionSelect.value as SectionType;
  });
});
barMotifSelect.addEventListener('change', () => {
  updateActiveBarField((bar) => {
    bar.motifId = barMotifSelect.value === '' ? null : barMotifSelect.value;
  });
});
barPatternSelect.addEventListener('change', () => {
  updateActiveBarField((bar) => {
    bar.pattern = barPatternSelect.value as RoutinePattern;
  });
});
barWaveSelect.addEventListener('change', () => {
  updateActiveBarField((bar) => {
    bar.waveDirection = barWaveSelect.value as WaveDirection;
  });
});
barFormationSelect.addEventListener('change', () => {
  updateActiveBarField((bar) => {
    bar.formation = barFormationSelect.value as FormationTemplate;
  });
});
barTransitionSelect.addEventListener('change', () => {
  updateActiveBarField((bar) => {
    bar.transitionCounts = Number(barTransitionSelect.value);
  });
});

barArrivalOffsetInput.addEventListener('change', () => {
  const offset =
    barArrivalOffsetInput.value !== '' && Number.isFinite(barArrivalOffsetInput.valueAsNumber)
      ? barArrivalOffsetInput.valueAsNumber
      : null;
  const existing = formationObservations.find((item) => item.barIndex === activeBarIndex);
  if (existing) {
    existing.arrivalOffsetMs = offset;
  } else if (offset !== null) {
    formationObservations.push({ barIndex: activeBarIndex, arrivalOffsetMs: offset });
  }
  renderAll();
});

el<HTMLButtonElement>('#regenerate').addEventListener('click', () => {
  try {
    const vals = formValues();
    routine = regenerateRoutineBar(routine, activeBarIndex, {
      seed: `${vals.seed}-${Date.now()}`,
      difficulty: vals.difficulty,
      locks: {
        upper: [...locks.upper],
        lower: [...locks.lower],
        pattern: patternLock.checked,
        formation: formationLock.checked,
      },
      motifSync: motifSyncCheckbox.checked,
    });
    renderAll();
    setMessage(`${activeBarIndex + 1}마디를 잠금 조건에 맞춰 다시 생성했습니다.`);
  } catch (error) {
    setMessage(error instanceof Error ? error.message : '마디를 다시 생성할 수 없습니다.', true);
  }
});

function saveText(content: string, mime: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

el<HTMLButtonElement>('#download').addEventListener('click', () => {
  saveText(exportRoutineSheet(routine), 'text/markdown;charset=utf-8', 'kc-studio-routine-sheet.md');
});

el<HTMLButtonElement>('#save-session').addEventListener('click', () => {
  try {
    const json = serializeRoutineSession({
      routine,
      observations: realObservations(),
      formationObservations,
      overrides,
    });
    saveText(json, 'application/json;charset=utf-8', 'kc-studio-routine-session.json');
    setMessage('다중 마디 세션(v2)을 JSON으로 저장했습니다.', false, '#session-message');
  } catch (error) {
    setMessage(error instanceof Error ? error.message : '세션을 저장할 수 없습니다.', true, '#session-message');
  }
});

openSession.addEventListener('click', () => sessionFile.click());
sessionFile.addEventListener('change', async () => {
  const file = sessionFile.files?.[0];
  if (!file) return;
  sessionFile.value = '';
  openSession.disabled = true;
  try {
    const text = await file.text();
    let loadedRoutine: Routine;
    let loadedObs: (RoutineSessionCellObservation | null)[][];
    let loadedFormations: RoutineFormationObservation[] = [];
    let loadedOverrides: RoutineSessionOverride[] = [];

    try {
      const v2 = parseRoutineSession(text);
      loadedRoutine = v2.routine;
      loadedObs = v2.observations;
      loadedFormations = v2.formationObservations ?? [];
      loadedOverrides = v2.overrides ?? [];
    } catch {
      const v1 = parseSession(text);
      loadedRoutine = parseRoutine({
        title: '불러온 1마디 세션',
        bpm: v1.bar.bpm,
        members: v1.bar.members,
        bars: [
          {
            section: 'chorus',
            motifId: null,
            pattern: v1.bar.pattern,
            formation: 'line',
            transitionCounts: 0,
            upper: v1.bar.upper,
            lower: v1.bar.lower,
          },
        ],
      });
      loadedObs = v1.observations;
    }

    if (!confirmReplacement()) return;
    stopPlayback();
    activePreset = null;
    routine = loadedRoutine;
    observations = loadedObs;
    formationObservations = loadedFormations;
    overrides = loadedOverrides;
    syntheticScenario = null;
    manualCells.clear();
    loadedObs.forEach((row, m) =>
      row.forEach((cell, g) => {
        if (cell) manualCells.add(`${m}-${g}`);
      }),
    );
    activeBarIndex = 0;
    playheadFloat = 0;
    attempt1Snapshot = null;
    locks.upper.clear();
    locks.lower.clear();
    syncFormFromRoutine(routine);
    renderAll();
    setMessage('세션을 불러왔습니다.', false, '#session-message');
  } catch (error) {
    setMessage(error instanceof Error ? error.message : '세션을 열 수 없습니다.', true, '#session-message');
  } finally {
    openSession.disabled = false;
  }
});

playToggle.addEventListener('click', togglePlayback);
el<HTMLButtonElement>('#step-prev').addEventListener('click', () => {
  stopPlayback();
  stepPlayhead(-1, true);
});
el<HTMLButtonElement>('#step-next').addEventListener('click', () => {
  stopPlayback();
  stepPlayhead(1, true);
});
overlayCheckbox.addEventListener('change', renderAll);

document.querySelectorAll<HTMLInputElement>('input[name="mode"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    mode = radio.value === 'consensus' ? 'consensus' : 'reference';
    renderAll();
  });
});

el<HTMLButtonElement>('#load-demo').addEventListener('click', () => {
  if (!confirmReplacement()) return;
  syntheticScenario = 'wave-delay';
  manualCells.clear();
  observations = buildScenarioObservations(routine, 'wave-delay');
  formationObservations = buildScenarioFormations(routine, 'wave-delay');
  renderAll();
});

el<HTMLButtonElement>('#load-retry-demo').addEventListener('click', () => {
  if (!confirmReplacement()) return;
  syntheticScenario = 'retry-improved';
  manualCells.clear();
  observations = buildScenarioObservations(routine, 'retry-improved');
  formationObservations = buildScenarioFormations(routine, 'retry-improved');
  renderAll();
});

el<HTMLButtonElement>('#reset-observations').addEventListener('click', () => {
  if (!confirmReplacement()) return;
  syntheticScenario = null;
  manualCells.clear();
  overrides = [];
  formationObservations = [];
  observations = blankObservations(routine);
  renderAll();
});

el<HTMLButtonElement>('#snapshot-attempt1').addEventListener('click', () => {
  attempt1Snapshot = evaluateRoutine(routine, observations, {
    mode,
    formationObservations,
    overrides,
  });
  renderAll();
});

editOverride.addEventListener('change', () => {
  editOverrideReasonWrap.hidden = !editOverride.checked;
});

el<HTMLFormElement>('#edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!editing) return;
  const { memberIndex, globalIndex } = editing;
  const barIndex = Math.floor(globalIndex / BAR_COUNTS);
  const countInBar = (globalIndex % BAR_COUNTS) + 1;

  const pose = (editPose.value as RoutinePose | '') || null;
  const timingOffsetMs =
    editTiming.value !== '' && Number.isFinite(editTiming.valueAsNumber)
      ? editTiming.valueAsNumber
      : null;
  const confidence =
    editConfidence.value !== '' && Number.isFinite(editConfidence.valueAsNumber)
      ? Math.max(0, Math.min(1, editConfidence.valueAsNumber))
      : null;
  const occluded = editOccluded.checked;

  observations[memberIndex][globalIndex] =
    pose !== null || timingOffsetMs !== null || confidence !== null || occluded
      ? { pose, timingOffsetMs, confidence, occluded }
      : null;
  manualCells.add(`${memberIndex}-${globalIndex}`);

  overrides = overrides.filter(
    (ov) => !(ov.barIndex === barIndex && ov.memberIndex === memberIndex && ov.countInBar === countInBar),
  );
  if (editOverride.checked) {
    overrides.push({
      barIndex,
      memberIndex,
      countInBar,
      reason: editOverrideReason.value.trim() || '리더 의도 변형',
    });
  }

  editDialog.close();
  renderAll();
  const focusBtn = document.querySelector<HTMLButtonElement>(
    `button[data-position="${memberIndex}-${countInBar - 1}"]`,
  );
  focusBtn?.focus({ preventScroll: true });
});

el<HTMLButtonElement>('#cancel-edit').addEventListener('click', () => editDialog.close());
editDialog.addEventListener('close', () => {
  editing = null;
});

function removeVideo() {
  video.pause();
  video.removeAttribute('src');
  video.load();
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = null;
  videoStartSeconds = null;
  video.hidden = true;
  closeVideo.hidden = true;
  videoSyncStartBtn.hidden = true;
  videoSyncClearBtn.hidden = true;
  videoSyncStatus.textContent = '';
  el('#video-message').textContent = '';
}

videoInput.addEventListener('change', () => {
  const file = videoInput.files?.[0];
  if (!file) return;
  removeVideo();
  videoUrl = URL.createObjectURL(file);
  video.src = videoUrl;
  video.hidden = false;
  closeVideo.hidden = false;
  videoSyncStartBtn.hidden = false;
});
video.addEventListener('error', () => {
  if (videoUrl) el('#video-message').textContent = '이 브라우저에서 재생할 수 없는 영상입니다.';
});
videoSyncStartBtn.addEventListener('click', () => {
  videoStartSeconds = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  videoSyncClearBtn.hidden = false;
  videoSyncStatus.textContent = `1카운트 기준 ${videoStartSeconds.toFixed(2)}초로 동기화됨 (스텝·히트맵 클릭 시 영상 이동)`;
  syncVideoToPlayhead();
});
videoSyncClearBtn.addEventListener('click', () => {
  videoStartSeconds = null;
  videoSyncClearBtn.hidden = true;
  videoSyncStatus.textContent = '';
});
closeVideo.addEventListener('click', () => {
  removeVideo();
  videoInput.value = '';
  videoInput.focus();
});

ROUTINE_POSES.forEach((pose) => editPose.add(new Option(poseLabels[pose], pose)));
syncFormFromRoutine(routine);
renderAll();
