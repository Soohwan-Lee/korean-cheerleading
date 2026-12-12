import {
  BAR_COUNTS,
  PATTERNS,
  POSES,
  STEPS,
  parseBar,
  type Bar,
  type Pattern,
  type Pose,
  type Step,
} from "../../shared-domain/src/index.ts";

export type Difficulty = "beginner" | "advanced";

export interface GenerateOptions {
  seed: number | string;
  bpm: number;
  members: readonly string[];
  difficulty?: Difficulty;
  pattern?: Pattern;
}

type CountLocks = true | readonly number[];

export interface TrackLocks {
  upper?: CountLocks;
  lower?: CountLocks;
  pattern?: boolean;
}

export interface RegenerateOptions {
  seed: number | string;
  difficulty?: Difficulty;
  locks?: TrackLocks;
}

interface TrackRules<Token extends string> {
  options: readonly Token[];
  allowsTransition: (previous: Token, next: Token) => boolean;
  limit?: { token: Token; maximum: number };
}

function trackRandom(seed: number | string, track: keyof TrackLocks) {
  if (typeof seed !== "string" && !Number.isFinite(seed)) {
    throw new Error("시드는 문자열이나 유한한 숫자여야 합니다.");
  }
  // Each track derives its own random stream so locks cannot affect other tracks.
  let state = 2166136261;
  for (const char of `${typeof seed}:${seed}:${track}`) {
    state = Math.imul(state ^ char.codePointAt(0)!, 16777619) >>> 0;
  }

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

function shuffled<T>(values: readonly T[], random: () => number): T[] {
  const ordered = [...values];
  for (let index = ordered.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [ordered[index], ordered[swap]] = [ordered[swap], ordered[index]];
  }
  return ordered;
}

function lockedIndices(locks?: CountLocks): Set<number> {
  if (locks === true) {
    return new Set(Array.from({ length: BAR_COUNTS }, (_, index) => index));
  }

  const indices = new Set<number>();
  for (const count of locks ?? []) {
    if (!Number.isInteger(count) || count < 1 || count > BAR_COUNTS) {
      throw new Error(`잠글 카운트는 1부터 ${BAR_COUNTS}까지의 정수여야 합니다.`);
    }
    indices.add(count - 1);
  }
  return indices;
}

function upperRules(difficulty: Difficulty): TrackRules<Pose> {
  return {
    options: POSES,
    allowsTransition(previous, next) {
      const crossesV =
        (previous === "high-v" && next === "low-v") ||
        (previous === "low-v" && next === "high-v");
      const crossesDiagonal =
        (previous === "diagonal-left" && next === "diagonal-right") ||
        (previous === "diagonal-right" && next === "diagonal-left");
      return !crossesV && (difficulty === "advanced" || !crossesDiagonal);
    },
  };
}

function lowerRules(difficulty: Difficulty): TrackRules<Step> {
  return {
    options: difficulty === "beginner" ? STEPS.filter((step) => step !== "jump") : STEPS,
    allowsTransition: (previous, next) => previous !== "jump" || next !== "jump",
    limit: { token: "jump", maximum: 2 },
  };
}

function solveTrack<Token extends string>(
  rules: TrackRules<Token>,
  random: () => number,
  previousTrack?: readonly Token[],
  locks?: CountLocks,
): Token[] | null {
  const fixed = lockedIndices(locks);
  const candidates = Array.from({ length: BAR_COUNTS }, (_, index) => {
    const order = shuffled(rules.options, random);
    const previous = previousTrack?.[index];
    return fixed.has(index) ? order.filter((option) => option === previous) : order;
  });

  interface Solution {
    tokens: Token[];
    changes: number;
  }

  const memo = new Map<string, Solution | null>();
  function search(index: number, last: Token | undefined, used: number): Solution | null {
    if (index === BAR_COUNTS) return { tokens: [], changes: 0 };

    const key = `${index}:${last ?? ""}:${used}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    // Seeded candidate order breaks ties between equally changed valid phrases.
    let best: Solution | null = null;
    for (const candidate of candidates[index]) {
      if (last !== undefined && !rules.allowsTransition(last, candidate)) continue;

      const nextUsed = used + Number(candidate === rules.limit?.token);
      if (rules.limit && nextUsed > rules.limit.maximum) continue;

      const rest = search(index + 1, candidate, nextUsed);
      if (!rest) continue;

      const changes = rest.changes + Number(candidate !== previousTrack?.[index]);
      if (!best || changes > best.changes) {
        best = { tokens: [candidate, ...rest.tokens], changes };
      }
    }

    memo.set(key, best);
    return best;
  }

  return search(0, undefined, 0)?.tokens ?? null;
}

function selectTracks(
  options: RegenerateOptions,
  previous?: Bar,
): Pick<Bar, "upper" | "lower"> {
  const { difficulty = "beginner", seed, locks } = options;
  if (difficulty !== "beginner" && difficulty !== "advanced") {
    throw new Error("난이도는 beginner 또는 advanced여야 합니다.");
  }

  const upper = solveTrack(
    upperRules(difficulty), trackRandom(seed, "upper"), previous?.upper, locks?.upper,
  );
  if (!upper) throw new Error("잠긴 상체 카운트가 난이도 또는 동작 전환 조건과 충돌합니다.");

  const lower = solveTrack(
    lowerRules(difficulty), trackRandom(seed, "lower"), previous?.lower, locks?.lower,
  );
  if (!lower) throw new Error("잠긴 하체 카운트가 난이도 또는 점프 조건과 충돌합니다.");

  return { upper, lower };
}

export function generateBar(options: GenerateOptions): Bar {
  const { bpm, members, seed, pattern } = options;
  return parseBar({
    bpm,
    members: [...members],
    pattern: pattern ?? shuffled(PATTERNS, trackRandom(seed, "pattern"))[0],
    ...selectTracks(options),
  });
}

export function regenerateBar(bar: Bar, options: RegenerateOptions): Bar {
  const previous = parseBar(bar);
  const alternativePatterns = PATTERNS.filter((candidate) => candidate !== previous.pattern);
  const pattern = options.locks?.pattern
    ? previous.pattern
    : shuffled(alternativePatterns, trackRandom(options.seed, "pattern"))[0];

  return parseBar({ ...previous, pattern, ...selectTracks(options, previous) });
}
