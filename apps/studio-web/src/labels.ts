import {
  POSE_KINEMATICS,
  type FormationTemplate,
  type RoutinePattern,
  type RoutinePose,
  type RoutineStep,
  type SectionType,
  type WaveDirection,
} from '../../../packages/shared-domain/src/index.ts';

/** Plain-Korean copy shown on screen. Keep every user-facing token here so jargon never leaks into the UI. */

export function poseLabel(pose: RoutinePose): string {
  return POSE_KINEMATICS[pose].label;
}

export function poseHint(pose: RoutinePose): string {
  return POSE_KINEMATICS[pose].hint;
}

export const STEP_LABELS: Record<RoutineStep, string> = {
  hold: '제자리',
  'step-left': '왼발 스텝',
  'step-right': '오른발 스텝',
  jump: '점프',
  bounce: '바운스',
  march: '제자리 걷기',
  'v-step': 'V 스텝',
};

export const PATTERN_LABELS: Record<RoutinePattern, string> = {
  unison: '다 같이',
  mirror: '좌우 거울',
  alternating: '번갈아',
  level: '앞뒤 높낮이',
  canon: '파도타기',
};

export const PATTERN_HINTS: Record<RoutinePattern, string> = {
  unison: '모두 똑같은 동작을 해요.',
  mirror: '오른쪽 절반은 거울처럼 반대로 해요.',
  alternating: '한 명씩 번갈아 다른 동작을 해요.',
  level: '앞줄은 낮게, 뒷줄은 높게 해요.',
  canon: '한 박자씩 차례로 이어서 해요.',
};

export const FORMATION_LABELS: Record<FormationTemplate, string> = {
  line: '한 줄',
  'v-shape': 'V자',
  'two-rows': '두 줄',
  diagonal: '사선',
  diamond: '다이아몬드',
};

export const SECTION_LABELS: Record<SectionType, string> = {
  intro: '인트로',
  verse: '1절',
  'pre-chorus': '프리코러스',
  chorus: '후렴',
  outro: '엔딩',
};

export const WAVE_LABELS: Record<WaveDirection, string> = {
  'left-to-right': '왼쪽부터',
  'right-to-left': '오른쪽부터',
  'center-out': '가운데부터',
};

/** Milliseconds → seconds text with half-up rounding (145 → "0.15"). */
export function secondsText(ms: number): string {
  return (Math.round(Math.abs(ms) / 10) / 100).toFixed(2);
}

/** Friendly seconds text for a millisecond offset (e.g. 145 → "0.15초 늦게"). */
export function offsetText(offsetMs: number): string {
  return `${secondsText(offsetMs)}초 ${offsetMs >= 0 ? '늦게' : '빠르게'}`;
}

/** Replace engine wording (ms, English parentheticals) with plain Korean for coaching copy. */
export function plainCoachText(text: string): string {
  return text
    .replace(/\(Occlusion\)/g, '')
    .replace(/ID 교환 위험/g, '사람 바뀜 위험')
    .replace(/±?(\d+)ms\s*(늦음|빠름)/g, (_, n: string, dir: string) => `${secondsText(Number(n))}초 ${dir}`)
    .replace(/±(\d+)ms/g, (_, n: string) => `±${secondsText(Number(n))}초`)
    .replace(/(\d+)ms/g, (_, n: string) => `${secondsText(Number(n))}초`)
    .replace(/m\/s/g, 'm/초');
}
