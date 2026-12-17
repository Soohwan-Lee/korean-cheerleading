export const BAR_COUNTS = 8;
export const POSES = ['neutral', 'high-v', 'low-v', 't', 'diagonal-left', 'diagonal-right'] as const;
export const STEPS = ['hold', 'step-left', 'step-right', 'jump'] as const;
export const PATTERNS = ['unison', 'mirror', 'canon'] as const;

export type Pose = (typeof POSES)[number];
export type Step = (typeof STEPS)[number];
export type Pattern = (typeof PATTERNS)[number];

export interface Bar {
  bpm: number;
  members: string[];
  pattern: Pattern;
  upper: Pose[];
  lower: Step[];
}

export interface BarCell {
  pose: Pose;
  step: Step;
  beatMs: number;
}

function isToken<T extends string>(value: unknown, tokens: readonly T[]): value is T {
  return tokens.some((token) => token === value);
}

function parseTrack<T extends string>(value: unknown, tokens: readonly T[], name: string): T[] {
  if (!Array.isArray(value) || value.length !== BAR_COUNTS) {
    throw new TypeError(`${name} must have ${BAR_COUNTS} counts`);
  }
  return Array.from(value, (token: unknown, index) => {
    if (!isToken(token, tokens)) {
      throw new TypeError(`${name} count ${index + 1} has an unknown token`);
    }
    return token;
  });
}

export function parseBar(input: unknown): Bar {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Bar must be an object');
  }

  const { bpm, members, pattern, upper, lower } = input as Record<string, unknown>;
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm <= 0 || !Number.isFinite(BAR_COUNTS * 60_000 / bpm)) {
    throw new TypeError('bpm must be finite and positive with a finite bar duration');
  }
  if (!Array.isArray(members) || members.length === 0) {
    throw new TypeError('members must list at least one person');
  }
  const names = Array.from(members, (name: unknown) => {
    if (typeof name !== 'string' || name.length === 0 || name !== name.trim()) {
      throw new TypeError('member names must be nonblank and trimmed');
    }
    return name;
  });
  if (new Set(names).size !== names.length) {
    throw new TypeError('member names must be unique');
  }
  if (!isToken(pattern, PATTERNS)) {
    throw new TypeError('pattern must be unison, mirror, or canon');
  }

  return {
    bpm,
    members: names,
    pattern,
    upper: parseTrack(upper, POSES, 'upper'),
    lower: parseTrack(lower, STEPS, 'lower'),
  };
}

export function mirrorPose(pose: Pose): Pose {
  if (pose === 'diagonal-left') return 'diagonal-right';
  if (pose === 'diagonal-right') return 'diagonal-left';
  return pose;
}

export function mirrorStep(step: Step): Step {
  if (step === 'step-left') return 'step-right';
  if (step === 'step-right') return 'step-left';
  return step;
}

export function roleForMember(pattern: Pattern, memberIndex: number, memberCount: number): { mirror: boolean; delay: number } {
  return {
    mirror: pattern === 'mirror' && memberIndex >= Math.ceil(memberCount / 2),
    delay: pattern === 'canon' ? memberIndex : 0,
  };
}

/** Returns one row per member. Canon cues that cross the bar boundary are omitted. */
export function expandBar(bar: Bar): (BarCell | null)[][] {
  const { bpm, members, pattern, upper, lower } = parseBar(bar);
  return members.map((_, memberIndex) => {
    const { mirror, delay } = roleForMember(pattern, memberIndex, members.length);
    return Array.from({ length: BAR_COUNTS }, (_, index) => {
      const sourceIndex = index - delay;
      if (sourceIndex < 0) return null;
      return {
        pose: mirror ? mirrorPose(upper[sourceIndex]) : upper[sourceIndex],
        step: mirror ? mirrorStep(lower[sourceIndex]) : lower[sourceIndex],
        beatMs: index * 60_000 / bpm,
      };
    });
  });
}

export * from './routine.ts';
export * from './analysis-v3.ts';
export * from './homography.ts';
export * from './demo-analysis.ts';
export * from './motion-lib.ts';
export * from './motion-curation.ts';
export * from './sheet.ts';
export * from './gen-routine.ts';
