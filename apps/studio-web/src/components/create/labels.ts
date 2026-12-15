import type { SectionType } from '@kc/shared-domain';

export const SECTION_COLORS: Record<SectionType, string> = {
  intro: '#6F7180',
  verse: '#3F6CC9',
  'pre-chorus': '#7A57C6',
  chorus: '#C2558B',
  outro: '#1F8FA3',
};

export const STEP_SHORT: Record<string, string> = {
  hold: '홀드',
  'step-left': '좌스텝',
  'step-right': '우스텝',
  jump: '점프',
  bounce: '바운스',
  march: '마치',
  'v-step': 'V스텝',
};

export const PATTERN_SHORT: Record<string, string> = {
  unison: '유니슨',
  mirror: '미러',
  alternating: '교차',
  level: '높이차',
  canon: '파도',
};

export const FORMATION_SHORT: Record<string, string> = {
  line: '1열',
  'v-shape': 'V자',
  'two-rows': '2열',
  diagonal: '사선',
  diamond: '다이아',
};

export function clock(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}
