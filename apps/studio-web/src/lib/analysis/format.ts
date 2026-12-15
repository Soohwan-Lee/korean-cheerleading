/** m:ss.s */
export function formatTime(seconds: number, decimals = 1): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const whole = decimals > 0 ? rest.toFixed(decimals) : String(Math.floor(rest));
  return `${m}:${rest < 10 ? '0' : ''}${whole}`;
}

export function formatPercent(value: number | null | undefined, decimals = 1): string {
  return value === null || value === undefined || !Number.isFinite(value) ? '–' : value.toFixed(decimals);
}

/** "3마디 5카운트" (bars are 0-based in the data, 1-based for people). */
export function formatBarCount(bar: number, count: number): string {
  return `${bar + 1}마디 ${count}카운트`;
}

export const PATTERN_LABELS_KO: Record<string, string> = {
  unison: '유니즌',
  mirror: '미러',
  canon: '카논',
  wave: '웨이브',
  level: '레벨',
  transition: '대형 전환',
};

export const LIMB_LABELS_KO = { lArm: '왼팔', rArm: '오른팔', lLeg: '왼다리', rLeg: '오른다리' } as const;

/** One-line meaning of "팀 싱크", shared by the player and the library cards. */
export const TEAM_SYNC_HELP = '팀 싱크는 같은 박자에 멤버들의 팔·다리 각도와 타이밍이 서로 얼마나 같은지를 반박자마다 0~100으로 매긴 점수예요. 높을수록 칼군무에 가까워요.';
