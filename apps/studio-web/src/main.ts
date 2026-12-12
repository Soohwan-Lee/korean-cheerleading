import {
  BAR_COUNTS, POSES, expandBar, roleForMember,
  type Bar, type Pattern, type Pose, type Step,
} from '../../../packages/shared-domain/src/index.ts';
import { parseSession, serializeSession } from '../../../packages/shared-domain/src/session.ts';
import {
  exportClubSheet, generateBar, regenerateBar, toEvaluationReference, type Difficulty,
} from '../../../packages/kc-gen/src/index.ts';
import { evaluateObservations, type CellEvaluation, type Observation } from '../../../packages/kc-eval/src/index.ts';

const poseLabels: Record<Pose, string> = {
  neutral: '기본 자세', 'high-v': '하이 V', 'low-v': '로우 V', t: 'T 자세',
  'diagonal-left': '왼쪽 대각', 'diagonal-right': '오른쪽 대각',
};
const stepLabels: Record<Step, string> = {
  hold: '제자리', 'step-left': '왼쪽 스텝', 'step-right': '오른쪽 스텝', jump: '점프',
};
const patternLabels: Record<Pattern, string> = { unison: '유니슨', mirror: '좌우 미러', canon: '캐논' };
const poseStatuses = {
  match: '자세 일치', mismatch: '자세 불일치', unavailable: '자세 미기록', 'no-target': '비교 자세 없음',
};
const timingStatuses = {
  within: '허용 범위 안', early: '이른 박자', late: '늦은 박자', unavailable: '편차 미기록', 'no-target': '박자 기준 없음',
};

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element ${selector}`);
  return found;
}

const settings = element<HTMLFormElement>('#settings-form');
const bpmInput = element<HTMLInputElement>('#bpm');
const seedInput = element<HTMLInputElement>('#seed');
const membersInput = element<HTMLTextAreaElement>('#members');
const patternInput = element<HTMLSelectElement>('#pattern');
const difficultyInput = element<HTMLSelectElement>('#difficulty');
const patternLock = element<HTMLInputElement>('#pattern-lock');
const editDialog = element<HTMLDialogElement>('#edit-dialog');
const editPose = element<HTMLSelectElement>('#edit-pose');
const editTiming = element<HTMLInputElement>('#edit-timing');
const sessionFile = element<HTMLInputElement>('#session-file');
const openSession = element<HTMLButtonElement>('#open-session');
const videoInput = element<HTMLInputElement>('#video-file');
const video = element<HTMLVideoElement>('#video-preview');
const closeVideo = element<HTMLButtonElement>('#video-clear');
let importedMembers: { text: string; names: string[] } | null = null;

function formValues() {
  const bpm = bpmInput.valueAsNumber;
  const members = importedMembers?.text === membersInput.value
    ? importedMembers.names
    : membersInput.value.split(/[,\n]/).map((name) => name.trim()).filter(Boolean);
  const seed = seedInput.value.trim();
  if (!Number.isFinite(bpm) || bpm <= 0 || !Number.isFinite(BAR_COUNTS * 60_000 / bpm)) {
    throw new Error('유효한 양수 템포를 입력하세요.');
  }
  if (!members.length || new Set(members).size !== members.length) {
    throw new Error('팀원 이름을 하나 이상 입력하고, 이름이 중복되지 않게 해 주세요.');
  }
  if (!seed) throw new Error('생성 시드를 입력하세요.');
  return {
    bpm, members, seed, pattern: patternInput.value as Pattern, difficulty: difficultyInput.value as Difficulty,
  };
}

const locks = { upper: new Set<number>(), lower: new Set<number>() };
const manualCells = new Set<string>();
settings.reset();
let bar = generateBar(formValues());
let observations: (Observation | null)[][] = demoObservations(bar);
let synthetic = true;
let mode: 'reference' | 'consensus' = 'reference';
let editing: { memberIndex: number; column: number } | null = null;
let videoUrl: string | null = null;

function blankObservations(): (Observation | null)[][] {
  return bar.members.map(() => Array<null>(BAR_COUNTS).fill(null));
}

function realObservations(): (Observation | null)[][] {
  if (!synthetic) return observations;
  return observations.map((row, member) => row.map((cell, column) => (
    manualCells.has(`${member}-${column}`) ? cell : null
  )));
}

function confirmReplacement(): boolean {
  const hasRecords = realObservations().some((row) => row.some((cell) => (
    cell?.pose != null || cell?.timingOffsetMs != null
  )));
  return !hasRecords || window.confirm('현재 관찰값이 교체됩니다. 기록을 보관하려면 취소한 뒤 JSON으로 저장하세요. 계속하시겠습니까?');
}

function setObservations(next: (Observation | null)[][], fromDemo = false) {
  observations = next;
  synthetic = fromDemo;
  manualCells.clear();
}

function demoObservations(choreography: Bar): (Observation | null)[][] {
  return expandBar(choreography).map((row, memberIndex) => row.map((cue, column) => {
    if (!cue || (memberIndex === 0 && column === 1)) return null;
    if (memberIndex === 0 && column === 3) {
      return { pose: cue.pose === 't' ? 'high-v' : 't', timingOffsetMs: -145 };
    }
    if (memberIndex === 1 && column === 5) return { pose: cue.pose, timingOffsetMs: 170 };
    return { pose: cue.pose, timingOffsetMs: ((memberIndex + column) % 5 - 2) * 15 };
  }));
}

function setMessage(message: string, error = false, selector = '#settings-message') {
  const status = element<HTMLParagraphElement>(selector);
  status.textContent = message;
  status.dataset.error = String(error);
}

function insertHead(selector: string, firstLabel: string) {
  const header = element<HTMLTableSectionElement>(selector);
  const row = header.insertRow();
  [firstLabel, ...Array.from({ length: BAR_COUNTS }, (_, index) => String(index + 1))].forEach((label) => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    row.append(th);
  });
}

function appendRowLabel(row: HTMLTableRowElement, label: string, role?: string) {
  const header = document.createElement('th');
  header.scope = 'row';
  header.textContent = label;
  if (role) {
    const detail = document.createElement('span');
    detail.className = 'role';
    detail.textContent = role;
    header.append(detail);
  }
  row.append(header);
}

function renderScore() {
  element('#score-meta').textContent = `${bar.bpm} BPM · ${patternLabels[bar.pattern]} · ${bar.members.length}명`;
  element<HTMLParagraphElement>('#canon-note').hidden = bar.pattern !== 'canon';
  const body = element<HTMLTableSectionElement>('#tracks');
  body.replaceChildren();
  for (const track of ['upper', 'lower'] as const) {
    const title = track === 'upper' ? '상체' : '발동작';
    const labels = track === 'upper'
      ? bar.upper.map((cue) => poseLabels[cue])
      : bar.lower.map((cue) => stepLabels[cue]);
    const row = body.insertRow();
    appendRowLabel(row, title);
    labels.forEach((label, index) => {
      const count = index + 1;
      const lock = document.createElement('button');
      lock.type = 'button';
      lock.textContent = label;
      lock.setAttribute('aria-label', `${title} ${count}카운트 ${label} 잠금`);
      lock.setAttribute('aria-pressed', String(locks[track].has(count)));
      lock.addEventListener('click', () => {
        if (!locks[track].delete(count)) locks[track].add(count);
        lock.setAttribute('aria-pressed', String(locks[track].has(count)));
      });
      row.insertCell().append(lock);
    });
  }
}

function offsetLabel(offset: number | null): string {
  return offset === null ? '— ms' : `${offset > 0 ? '+' : ''}${offset} ms`;
}

function openEditor(memberIndex: number, column: number, evaluation: CellEvaluation) {
  editing = { memberIndex, column };
  const existing = observations[memberIndex][column];
  const isExample = synthetic && existing !== null && !manualCells.has(`${memberIndex}-${column}`);
  const previous = isExample ? null : existing;
  element<HTMLParagraphElement>('#edit-example').hidden = !isExample;
  element('#edit-title').textContent = `${bar.members[memberIndex]} · ${column + 1}카운트`;
  const target = evaluation.pose.expected;
  const source = mode === 'reference' ? '기준 안무' : '팀 다수';
  element('#edit-target').textContent = target ? `${source} · ${poseLabels[target]}` : '이 카운트의 비교 자세를 결정할 수 없습니다.';
  editPose.value = previous?.pose ?? '';
  editTiming.value = previous?.timingOffsetMs?.toString() ?? '';
  editDialog.showModal();
}

function renderEvaluation() {
  const planned = expandBar(bar);
  const report = evaluateObservations(observations, {
    pattern: bar.pattern,
    reference: mode === 'reference' ? toEvaluationReference(bar) : undefined,
  });
  element('#mode-hint').textContent = mode === 'reference'
    ? '동작표를 기준으로 각 팀원의 자세를 비교합니다.'
    : '두 명 이상이 같은 자세를 기록해 과반이 되면 비교 기준으로 삼습니다.';
  const hasExample = synthetic && observations.some((row, member) => row.some((cell, column) => (
    cell !== null && !manualCells.has(`${member}-${column}`)
  )));
  element('#observation-status').textContent = hasExample
    ? '합성 예시가 포함된 관찰값입니다.'
    : '수동으로 입력한 관찰값을 비교합니다.';

  const { poseCompared, poseMatched, timingCompared, timingWithinTolerance } = report.summary;
  element('#pose-summary').textContent = poseCompared ? `${poseMatched} / ${poseCompared}` : '—';
  element('#timing-summary').textContent = timingCompared ? `${timingWithinTolerance} / ${timingCompared}` : '—';
  element('#timing-tolerance').textContent = `±${report.timingToleranceMs} ms`;

  const body = element<HTMLTableSectionElement>('#observations');
  body.replaceChildren();
  bar.members.forEach((member, memberIndex) => {
    const role = roleForMember(bar.pattern, memberIndex, bar.members.length);
    const row = body.insertRow();
    appendRowLabel(row, member, bar.pattern === 'canon' ? `+${role.delay} 카운트` : role.mirror ? '미러' : undefined);
    planned[memberIndex].forEach((cue, column) => {
      const cell = row.insertCell();
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.position = `${memberIndex}-${column}`;
      cell.append(button);
      if (!cue) {
        button.textContent = '진입 전';
        button.disabled = true;
        return;
      }
      const { pose, timing } = report.cells[memberIndex][column];
      button.dataset.pose = pose.status;
      button.dataset.timing = timing.status;
      const offset = offsetLabel(timing.offsetMs);
      const targetLabel = `${poseLabels[cue.pose]} · ${stepLabels[cue.step]}`;
      const actualLabel = pose.observed ? poseLabels[pose.observed] : '미기록';
      const summary = `${member} ${column + 1}카운트, 동작표 ${targetLabel}, 관찰 자세 ${actualLabel}, ${poseStatuses[pose.status]}, ${timingStatuses[timing.status]} ${offset}`;
      button.setAttribute('aria-label', summary);
      button.title = summary;
      const target = document.createElement('span');
      target.className = 'planned';
      target.textContent = poseLabels[cue.pose];
      const step = document.createElement('span');
      step.className = 'footwork';
      step.textContent = stepLabels[cue.step];
      const deviation = document.createElement('small');
      deviation.textContent = offset;
      const observed = document.createElement('span');
      observed.className = 'observation-value';
      observed.textContent = `관찰 · ${actualLabel}`;
      button.append(target, step, observed, deviation);
      if (mode === 'consensus' && pose.expected !== cue.pose) {
        const consensus = document.createElement('span');
        consensus.className = 'observation-value';
        consensus.textContent = `팀 · ${pose.expected ? poseLabels[pose.expected] : '미확정'}`;
        observed.before(consensus);
      }
      button.addEventListener('click', () => openEditor(memberIndex, column, report.cells[memberIndex][column]));
    });
  });

  const feedback = element<HTMLUListElement>('#feedback-list');
  const items = document.createDocumentFragment();
  report.feedback.forEach(({ memberIndex, message }) => {
    const item = document.createElement('li');
    item.textContent = `${bar.members[memberIndex]} · ${message}`;
    items.append(item);
  });
  feedback.replaceChildren(items);
  feedback.hidden = !report.feedback.length;
  const empty = element<HTMLParagraphElement>('#feedback-empty');
  empty.hidden = !!report.feedback.length;
  empty.textContent = poseCompared || timingCompared
    ? '비교 가능한 기록에서 연습 피드백이 필요한 항목이 없습니다.'
    : '자세나 박자 편차를 기록하면 피드백이 표시됩니다.';
}

function clearCueLocks() {
  locks.upper.clear();
  locks.lower.clear();
}

function updateScore(next: Bar, message: string, resetLocks = false) {
  const changed = JSON.stringify(next) !== JSON.stringify(bar);
  if (changed && !confirmReplacement()) return;
  if (resetLocks) clearCueLocks();
  bar = next;
  if (changed) setObservations(blankObservations());
  patternInput.value = bar.pattern;
  renderScore();
  renderEvaluation();
  setMessage(changed ? `${message} 관찰값이 초기화됐습니다.` : '현재 안무와 같습니다.');
}

settings.addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const next = generateBar(formValues());
    updateScore(next, '새 안무를 만들었습니다.', true);
  } catch (error) {
    setMessage(error instanceof Error ? error.message : '안무를 만들 수 없습니다.', true);
  }
});

element<HTMLButtonElement>('#regenerate').addEventListener('click', () => {
  if (!settings.reportValidity()) return;
  try {
    const { bpm, members, difficulty, seed } = formValues();
    const next = regenerateBar({ ...bar, bpm, members }, {
      difficulty, seed,
      locks: { upper: [...locks.upper], lower: [...locks.lower], pattern: patternLock.checked },
    });
    updateScore(next, '잠금을 적용해 안무를 만들었습니다.');
  } catch (error) {
    setMessage(error instanceof Error ? error.message : '안무를 만들 수 없습니다.', true);
  }
});

function saveText(content: string, mime: string, filename: string) {
  const documentUrl = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a');
  link.href = documentUrl;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(documentUrl), 1000);
}

element<HTMLButtonElement>('#download').addEventListener('click', () => {
  saveText(exportClubSheet(bar), 'text/markdown;charset=utf-8', 'kc-studio-8count.md');
});

element<HTMLButtonElement>('#save-session').addEventListener('click', () => {
  try {
    const json = serializeSession({ bar, observations: realObservations() });
    saveText(json, 'application/json;charset=utf-8', 'kc-studio-session.json');
    setMessage('동작표와 직접 입력한 관찰값을 JSON 파일로 만들었습니다.', false, '#session-message');
  } catch (error) {
    setMessage(error instanceof Error ? error.message : '기록을 저장할 수 없습니다.', true, '#session-message');
  }
});

openSession.addEventListener('click', () => sessionFile.click());
sessionFile.addEventListener('change', async () => {
  const file = sessionFile.files?.[0];
  if (!file) return;
  sessionFile.value = '';
  openSession.disabled = true;
  try {
    const next = parseSession(await file.text());
    if (!confirmReplacement()) return;
    bar = next.bar;
    setObservations(next.observations);
    clearCueLocks();
    bpmInput.value = String(bar.bpm);
    patternInput.value = bar.pattern;
    membersInput.value = bar.members.join(', ');
    importedMembers = { text: membersInput.value, names: bar.members };
    renderScore();
    renderEvaluation();
    setMessage('');
    setMessage('동작표와 관찰값을 불러왔습니다.', false, '#session-message');
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : '';
    setMessage(`기록 파일을 열 수 없습니다.${detail}`, true, '#session-message');
  } finally {
    openSession.disabled = false;
  }
});

document.querySelectorAll<HTMLInputElement>('input[name="mode"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    mode = radio.value === 'consensus' ? 'consensus' : 'reference';
    renderEvaluation();
  });
});

element<HTMLButtonElement>('#load-demo').addEventListener('click', () => {
  if (!confirmReplacement()) return;
  setObservations(demoObservations(bar), true);
  renderEvaluation();
});

element<HTMLButtonElement>('#reset-observations').addEventListener('click', () => {
  if (!confirmReplacement()) return;
  setObservations(blankObservations());
  renderEvaluation();
});

element<HTMLFormElement>('#edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!editing) return;
  const { memberIndex, column } = editing;
  const pose = editPose.value as Pose | '';
  const offset = editTiming.value === '' ? null : editTiming.valueAsNumber;
  observations[memberIndex][column] = pose || offset !== null ? { pose: pose || null, timingOffsetMs: offset } : null;
  manualCells.add(`${memberIndex}-${column}`);
  editDialog.close();
  renderEvaluation();
  element<HTMLButtonElement>(`button[data-position="${memberIndex}-${column}"]`).focus({ preventScroll: true });
});

element<HTMLButtonElement>('#cancel-edit').addEventListener('click', () => editDialog.close());
editDialog.addEventListener('close', () => { editing = null; });

function removeVideo() {
  video.pause();
  video.removeAttribute('src');
  video.load();
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = null;
  video.hidden = true;
  closeVideo.hidden = true;
  element('#video-message').textContent = '';
}

videoInput.addEventListener('change', () => {
  const file = videoInput.files?.[0];
  if (!file) return;
  removeVideo();
  videoUrl = URL.createObjectURL(file);
  video.src = videoUrl;
  video.hidden = false;
  closeVideo.hidden = false;
});
video.addEventListener('error', () => {
  if (videoUrl) element('#video-message').textContent = '이 브라우저에서 재생할 수 없는 영상입니다.';
});
closeVideo.addEventListener('click', () => {
  removeVideo();
  videoInput.value = '';
  videoInput.focus();
});

insertHead('.track-grid thead', '트랙');
insertHead('.observation-grid thead', '팀원');
POSES.forEach((pose) => editPose.add(new Option(poseLabels[pose], pose)));
renderScore();
renderEvaluation();
