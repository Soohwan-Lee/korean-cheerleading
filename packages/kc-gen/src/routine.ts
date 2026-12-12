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
  parseRoutine,
  type AudioAnalysisResult,
  type FormationTemplate,
  type Routine,
  type RoutineBar,
  type RoutinePattern,
  type RoutinePose,
  type RoutineStep,
  type SectionType,
  type WaveDirection,
} from "../../shared-domain/src/index.ts";
import type { Difficulty } from "./generate.ts";

export interface SetPhrase {
  id: string;
  name: string;
  energy: "low" | "medium" | "high";
  poses: readonly [RoutinePose, RoutinePose, RoutinePose, RoutinePose];
}

export interface LowerLoop {
  id: string;
  name: string;
  advancedOnly: boolean;
  steps: readonly [RoutineStep, RoutineStep, RoutineStep, RoutineStep];
}

export type RoutinePresetId = "elka-5-front" | "wave-showcase" | "standard-32";

export interface RoutinePresetConfig {
  id: RoutinePresetId;
  label: string;
  title: string;
  bpm: number;
  members: readonly string[];
  sections: readonly SectionType[];
  patterns: readonly RoutinePattern[];
  formations: readonly FormationTemplate[];
  waveDirections: readonly (WaveDirection | undefined)[];
}

export const CHEER_SET_PHRASES: readonly SetPhrase[] = [
  {
    id: "open-greet",
    name: "정면 오픈",
    energy: "low",
    poses: ["neutral", "clasp", "t", "high-v"],
  },
  {
    id: "clean-hold",
    name: "클린 홀드",
    energy: "low",
    poses: ["clasp", "low-v", "t", "clasp"],
  },
  {
    id: "diag-build-l",
    name: "왼쪽 대각 빌드",
    energy: "medium",
    poses: ["clasp", "diagonal-left", "t", "high-v"],
  },
  {
    id: "diag-build-r",
    name: "오른쪽 대각 빌드",
    energy: "medium",
    poses: ["t", "diagonal-right", "clasp", "low-v"],
  },
  {
    id: "punch-drive",
    name: "펀치 드라이브",
    energy: "medium",
    poses: ["punch-left", "t", "punch-right", "clasp"],
  },
  {
    id: "chorus-spark",
    name: "후렴 하이라이트",
    energy: "high",
    poses: ["high-v", "touchdown", "t", "high-v"],
  },
  {
    id: "chorus-hit",
    name: "터치다운 펀치",
    energy: "high",
    poses: ["touchdown", "punch-left", "t", "clasp"],
  },
  {
    id: "finale-crest",
    name: "피날레 크레스트",
    energy: "high",
    poses: ["t", "high-v", "touchdown", "high-v"],
  },
  {
    id: "low-ready",
    name: "로우 스타트",
    energy: "low",
    poses: ["neutral", "low-v", "clasp", "t"],
  },
  {
    id: "stage-sweep",
    name: "스테이지 스윕",
    energy: "medium",
    poses: ["diagonal-left", "t", "high-v", "clasp"],
  },
  {
    id: "twin-punch",
    name: "트윈 펀치 빌드",
    energy: "high",
    poses: ["punch-left", "punch-right", "high-v", "clasp"],
  },
  {
    id: "victory-lock",
    name: "빅토리 엔딩 홀드",
    energy: "high",
    poses: ["touchdown", "high-v", "t", "high-v"],
  },
  {
    id: "dagger-clasp",
    name: "대거 클라스프 (실측 1위 전이)",
    energy: "medium",
    poses: ["dagger", "clasp", "dagger", "t"],
  },
  {
    id: "bow-arrow-drive",
    name: "활시위 콤비 (실측 전이)",
    energy: "medium",
    poses: ["bow-arrow-left", "t", "bow-arrow-right", "dagger"],
  },
  {
    id: "k-flare",
    name: "K-라인 플레어",
    energy: "high",
    poses: ["k-left", "high-v", "k-right", "clasp"],
  },
  {
    id: "broken-t-hit",
    name: "브로큰 T 스냅",
    energy: "high",
    poses: ["t", "broken-t", "high-v", "dagger"],
  },
];

export const CHEER_LOWER_LOOPS: readonly LowerLoop[] = [
  {
    id: "bounce",
    name: "기본 바운스",
    advancedOnly: false,
    steps: ["bounce", "bounce", "bounce", "bounce"],
  },
  {
    id: "march",
    name: "제자리 마치",
    advancedOnly: false,
    steps: ["march", "march", "march", "march"],
  },
  {
    id: "step-touch",
    name: "좌우 스텝터치",
    advancedOnly: false,
    steps: ["step-left", "hold", "step-right", "hold"],
  },
  {
    id: "v-step",
    name: "V-스텝",
    advancedOnly: false,
    steps: ["v-step", "v-step", "hold", "hold"],
  },
  {
    id: "jump-hit",
    name: "점프 악센트",
    advancedOnly: true,
    steps: ["step-left", "jump", "hold", "step-right"],
  },
  {
    id: "power-v",
    name: "파워 V 점프",
    advancedOnly: true,
    steps: ["v-step", "v-step", "jump", "hold"],
  },
];

export const ROUTINE_PRESETS: Record<RoutinePresetId, RoutinePresetConfig> = {
  "elka-5-front": {
    id: "elka-5-front",
    label: "ELKA 5인 정면 (32카운트)",
    title: "ELKA 스타일 5인 군무 32카운트",
    bpm: 128,
    members: ["좌2", "좌1", "센터", "우1", "우2"],
    sections: ["verse", "pre-chorus", "chorus", "chorus"],
    patterns: ["unison", "canon", "mirror", "alternating"],
    formations: ["line", "diagonal", "v-shape", "two-rows"],
    waveDirections: [undefined, "left-to-right", undefined, undefined],
  },
  "wave-showcase": {
    id: "wave-showcase",
    label: "파도타기·대형 이동 (32카운트)",
    title: "파도타기 & 2열 대형 32카운트",
    bpm: 124,
    members: ["단원1", "단원2", "단원3", "단원4", "단원5", "단원6"],
    sections: ["verse", "pre-chorus", "chorus", "chorus"],
    patterns: ["canon", "level", "canon", "mirror"],
    formations: ["line", "two-rows", "v-shape", "diamond"],
    waveDirections: ["left-to-right", undefined, "center-out", undefined],
  },
  "standard-32": {
    id: "standard-32",
    label: "신입 입문 4인 (32카운트)",
    title: "동아리 입문 4인 32카운트",
    bpm: 120,
    members: ["가람", "나래", "다온", "라온"],
    sections: ["verse", "pre-chorus", "chorus", "chorus"],
    patterns: ["unison", "mirror", "unison", "level"],
    formations: ["line", "v-shape", "v-shape", "two-rows"],
    waveDirections: [undefined, undefined, undefined, undefined],
  },
};

export interface GenerateRoutineOptions {
  seed: number | string;
  bpm?: number;
  members?: readonly string[];
  barCount?: number;
  difficulty?: Difficulty;
  title?: string;
  preset?: RoutinePresetId;
  sections?: readonly SectionType[];
}

export interface RoutineBarLocks {
  upper?: true | readonly number[];
  lower?: true | readonly number[];
  pattern?: boolean;
  formation?: boolean;
}

export interface RegenerateRoutineBarOptions {
  seed: number | string;
  difficulty?: Difficulty;
  locks?: RoutineBarLocks;
  motifSync?: boolean;
  pattern?: RoutinePattern;
  formation?: FormationTemplate;
  waveDirection?: WaveDirection;
  transitionCounts?: number;
}

export interface RoutineFeasibilityAudit {
  ok: boolean;
  motifConsistent: boolean;
  canonTailPreserved: number;
  canonTailTruncated: number;
  maxTransitionSpeedMps: number;
  minSeparationM: number;
  transitionWarnings: string[];
  sightlineWarnings: string[];
  staminaWarnings: string[];
  crossBarTransitionWarnings: string[];
}

function seededRandom(seed: number | string, salt: string): () => number {
  if (typeof seed !== "string" && !Number.isFinite(seed)) {
    throw new Error("시드는 문자열이나 유한한 숫자여야 합니다.");
  }
  let state = 2166136261;
  for (const char of `${typeof seed}:${seed}:${salt}`) {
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
  for (let i = ordered.length - 1; i > 0; i--) {
    const swap = Math.floor(random() * (i + 1));
    [ordered[i], ordered[swap]] = [ordered[swap], ordered[i]];
  }
  return ordered;
}

function allowsUpperTransition(previous: RoutinePose, next: RoutinePose, difficulty: Difficulty): boolean {
  const crossesV =
    (previous === "high-v" && next === "low-v") ||
    (previous === "low-v" && next === "high-v");
  const crossesDiagonal =
    (previous === "diagonal-left" && next === "diagonal-right") ||
    (previous === "diagonal-right" && next === "diagonal-left");
  return !crossesV && (difficulty === "advanced" || !crossesDiagonal);
}

function allowsLowerTransition(previous: RoutineStep, next: RoutineStep): boolean {
  return previous !== "jump" || next !== "jump";
}

function defaultSectionsFor(barCount: number): SectionType[] {
  if (barCount === 1) return ["chorus"];
  if (barCount === 2) return ["verse", "chorus"];
  if (barCount === 3) return ["verse", "pre-chorus", "chorus"];
  return Array.from({ length: barCount }, (_, i) => {
    if (i === 0) return "verse";
    if (i === 1) return "pre-chorus";
    if (i === barCount - 1 && barCount > 4) return "outro";
    return "chorus";
  });
}

function energyForSection(section: SectionType): ("low" | "medium" | "high")[] {
  if (section === "intro" || section === "verse") return ["low", "medium"];
  if (section === "pre-chorus" || section === "outro") return ["medium", "high"];
  return ["high", "medium"];
}

function safeTransitionCounts(
  fromTemplate: FormationTemplate,
  toTemplate: FormationTemplate,
  memberCount: number,
  bpm: number,
): number {
  if (fromTemplate === toTemplate) return 0;
  const fromPts = formationPositions(fromTemplate, memberCount);
  const toPts = formationPositions(toTemplate, memberCount);
  for (const counts of [2, 3, 4]) {
    const check = analyzeFormationTransition(fromPts, toPts, counts, bpm);
    if (!check.isTooFast && !check.hasCollisionRisk) return counts;
  }
  return 4;
}

function composeUpperFromSetPhrases(
  section: SectionType,
  difficulty: Difficulty,
  random: () => number,
  previousPose?: RoutinePose,
  loopSelf = false,
): RoutinePose[] {
  const allowedEnergies = energyForSection(section);
  const pool = shuffled(
    CHEER_SET_PHRASES.filter((phrase) => allowedEnergies.includes(phrase.energy)),
    random,
  );
  const fallbackPool = shuffled(CHEER_SET_PHRASES, random);
  const candidates = [...pool, ...fallbackPool];

  for (const first of candidates) {
    if (previousPose && !allowsUpperTransition(previousPose, first.poses[0], difficulty)) continue;
    for (const second of candidates) {
      if (!allowsUpperTransition(first.poses[3], second.poses[0], difficulty)) continue;
      if (loopSelf && !allowsUpperTransition(second.poses[3], first.poses[0], difficulty)) continue;
      const combined = [...first.poses, ...second.poses];
      let valid = true;
      for (let i = 1; i < combined.length; i++) {
        if (!allowsUpperTransition(combined[i - 1], combined[i], difficulty)) {
          valid = false;
          break;
        }
      }
      if (valid) return combined;
    }
  }

  return ["clasp", "t", "high-v", "t", "clasp", "t", "high-v", "clasp"];
}

function composeLowerFromLoops(difficulty: Difficulty, random: () => number): RoutineStep[] {
  const pool = shuffled(
    CHEER_LOWER_LOOPS.filter((loop) => difficulty === "advanced" || !loop.advancedOnly),
    random,
  );
  for (const first of pool) {
    for (const second of pool) {
      const combined = [...first.steps, ...second.steps];
      const jumps = combined.filter((step) => step === "jump").length;
      if (difficulty === "beginner" && jumps > 0) continue;
      if (jumps > 2) continue;
      let valid = true;
      for (let i = 1; i < combined.length; i++) {
        if (!allowsLowerTransition(combined[i - 1], combined[i])) {
          valid = false;
          break;
        }
      }
      if (valid) return combined;
    }
  }
  return ["bounce", "bounce", "bounce", "bounce", "march", "march", "march", "march"];
}

export function generateRoutine(options: GenerateRoutineOptions): Routine {
  const presetConfig = options.preset ? ROUTINE_PRESETS[options.preset] : undefined;
  const bpm = options.bpm ?? presetConfig?.bpm ?? 124;
  const members = [...(options.members ?? presetConfig?.members ?? ROUTINE_PRESETS["standard-32"].members)];
  const difficulty = options.difficulty ?? "beginner";
  const barCount = options.barCount ?? presetConfig?.sections.length ?? 4;
  const title = options.title ?? presetConfig?.title ?? "응원단 32카운트 안무";

  if (!Number.isInteger(barCount) || barCount < 1 || barCount > 16) {
    throw new RangeError("마디 수는 1부터 16 사이의 정수여야 합니다.");
  }

  const sections: SectionType[] = options.sections
    ? [...options.sections]
    : Array.from({ length: barCount }, (_, i) => presetConfig?.sections[i] ?? defaultSectionsFor(barCount)[i]);

  if (sections.length !== barCount) {
    throw new RangeError("sections 길이는 barCount와 같아야 합니다.");
  }

  const macroRandom = seededRandom(options.seed, "macro");
  const defaultFormations: FormationTemplate[] = ["line", "two-rows", "v-shape", "diamond"];
  const defaultPatterns: RoutinePattern[] = ["unison", "canon", "mirror", "alternating"];

  let sharedChorusUpper: RoutinePose[] | null = null;
  let lastPose: RoutinePose | undefined;
  let prevFormation: FormationTemplate = presetConfig?.formations[0] ?? "line";

  const bars: RoutineBar[] = sections.map((section, barIndex) => {
    const motifId = section === "chorus" ? "M1" : null;
    const pattern =
      presetConfig?.patterns[barIndex] ??
      defaultPatterns[barIndex % defaultPatterns.length] ??
      shuffled(ROUTINE_PATTERNS, macroRandom)[0];
    const formation =
      presetConfig?.formations[barIndex] ??
      defaultFormations[barIndex % defaultFormations.length] ??
      shuffled(FORMATION_TEMPLATES, macroRandom)[0];
    const waveDirection =
      pattern === "canon"
        ? presetConfig?.waveDirections[barIndex] ?? shuffled(WAVE_DIRECTIONS, macroRandom)[0]
        : undefined;
    const transitionCounts =
      barIndex === 0 ? 0 : safeTransitionCounts(prevFormation, formation, members.length, bpm);
    prevFormation = formation;

    const barRandom = seededRandom(options.seed, `bar:${barIndex}`);
    let upper: RoutinePose[];
    if (motifId && sharedChorusUpper) {
      upper = [...sharedChorusUpper];
    } else {
      upper = composeUpperFromSetPhrases(
        section,
        difficulty,
        barRandom,
        lastPose,
        motifId !== null,
      );
      if (motifId) sharedChorusUpper = upper;
    }
    lastPose = upper[BAR_COUNTS - 1];

    const lower = composeLowerFromLoops(difficulty, seededRandom(options.seed, `lower:${barIndex}`));
    const bar: RoutineBar = {
      section,
      motifId,
      pattern,
      formation,
      transitionCounts,
      upper,
      lower,
    };
    if (waveDirection) bar.waveDirection = waveDirection;
    return bar;
  });

  return parseRoutine({ title, bpm, members, bars });
}

export const MAX_SONG_BARS = 64;

export interface GenerateFromAudioOptions {
  seed: number | string;
  members: readonly string[];
  difficulty?: Difficulty;
  title?: string;
  maxBars?: number;
}

export function generateRoutineFromAudio(
  audioInput: AudioAnalysisResult,
  options: GenerateFromAudioOptions,
): Routine {
  const audio = parseAudioAnalysis(audioInput);
  const difficulty = options.difficulty ?? "beginner";
  const maxBars = options.maxBars ?? Math.min(8, audio.bars.length);
  if (!Number.isInteger(maxBars) || maxBars < 1 || maxBars > MAX_SONG_BARS) {
    throw new RangeError(`maxBars는 1부터 ${MAX_SONG_BARS} 사이의 정수여야 합니다.`);
  }
  const sourceBars = audio.bars.slice(0, maxBars);
  const motifPhrases = new Map<string, RoutinePose[]>();
  let lastPose: RoutinePose | undefined;
  let prevFormation: FormationTemplate = "line";
  let chorusCounter = 0;
  let verseCounter = 0;

  const bars: RoutineBar[] = sourceBars.map((audioBar, barIndex) => {
    const barRandom = seededRandom(options.seed, `audio-bar:${barIndex}`);
    let formation: FormationTemplate = "line";
    let pattern: RoutinePattern = "unison";
    let waveDirection: WaveDirection | undefined;

    if (audioBar.section === "intro" || audioBar.section === "verse") {
      // Verses rotate through quiet formations so a long song does not repeat one picture.
      const quiet: FormationTemplate[] = audioBar.energy >= 0.35 ? ["two-rows", "line", "diagonal"] : ["line", "two-rows"];
      formation = quiet[verseCounter % quiet.length];
      pattern = formation === "two-rows" ? "level" : verseCounter % 3 === 2 ? "canon" : "unison";
      if (pattern === "canon") waveDirection = verseCounter % 2 === 0 ? "left-to-right" : "right-to-left";
      verseCounter++;
    } else if (audioBar.section === "pre-chorus") {
      formation = "diagonal";
      pattern = barIndex + 1 < sourceBars.length ? "canon" : "level";
      if (pattern === "canon") {
        waveDirection = barIndex % 2 === 0 ? "left-to-right" : "center-out";
      }
    } else if (audioBar.section === "chorus") {
      const chorusFormations: FormationTemplate[] = ["v-shape", "two-rows", "diamond", "v-shape"];
      formation = chorusFormations[chorusCounter % chorusFormations.length];
      pattern =
        formation === "two-rows"
          ? "level"
          : chorusCounter % 2 === 0
            ? "mirror"
            : "alternating";
      chorusCounter++;
    } else {
      formation = "diamond";
      pattern = "mirror";
    }

    const transitionCounts =
      barIndex === 0 ? 0 : safeTransitionCounts(prevFormation, formation, options.members.length, audio.bpm);
    prevFormation = formation;

    let upper: RoutinePose[];
    if (audioBar.motifId && motifPhrases.has(audioBar.motifId)) {
      upper = [...motifPhrases.get(audioBar.motifId)!];
    } else {
      const effectiveSection: SectionType =
        audioBar.energy >= 0.72 ? "chorus" : audioBar.energy >= 0.4 ? "pre-chorus" : audioBar.section;
      upper = composeUpperFromSetPhrases(
        effectiveSection,
        difficulty,
        barRandom,
        lastPose,
        audioBar.motifId !== null,
      );
      if (audioBar.motifId) motifPhrases.set(audioBar.motifId, upper);
    }
    lastPose = upper[BAR_COUNTS - 1];

    const lowerDifficulty: Difficulty =
      difficulty === "advanced" && audioBar.energy >= 0.6 ? "advanced" : "beginner";
    const lower = composeLowerFromLoops(lowerDifficulty, seededRandom(options.seed, `audio-lower:${barIndex}`));

    const bar: RoutineBar = {
      section: audioBar.section,
      motifId: audioBar.motifId,
      pattern,
      formation,
      transitionCounts,
      upper,
      lower,
    };
    if (waveDirection) bar.waveDirection = waveDirection;
    return bar;
  });

  return parseRoutine({
    title: options.title ?? `${audio.title} 응원단 안무`,
    bpm: audio.bpm,
    members: [...options.members],
    bars,
  });
}

type CountLocks = true | readonly number[] | undefined;

function lockedIndices(locks: CountLocks): Set<number> {
  if (locks === true) {
    return new Set(Array.from({ length: BAR_COUNTS }, (_, i) => i));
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

function solveTrackWithLocks<Token extends string>(
  options: readonly Token[],
  allowsTransition: (prev: Token, next: Token) => boolean,
  random: () => number,
  previousTrack: readonly Token[],
  locks: CountLocks,
  limit?: { token: Token; maximum: number },
  leadingPrev?: Token,
): Token[] | null {
  const fixed = lockedIndices(locks);
  const candidates = Array.from({ length: BAR_COUNTS }, (_, index) => {
    const order = shuffled(options, random);
    return fixed.has(index) ? order.filter((token) => token === previousTrack[index]) : order;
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

    let best: Solution | null = null;
    for (const candidate of candidates[index]) {
      if (last !== undefined && !allowsTransition(last, candidate)) continue;
      const nextUsed = used + Number(candidate === limit?.token);
      if (limit && nextUsed > limit.maximum) continue;

      const rest = search(index + 1, candidate, nextUsed);
      if (!rest) continue;

      const changes = rest.changes + Number(candidate !== previousTrack[index]);
      if (!best || changes > best.changes) {
        best = { tokens: [candidate, ...rest.tokens], changes };
      }
    }
    memo.set(key, best);
    return best;
  }

  return search(0, leadingPrev, 0)?.tokens ?? null;
}

export function regenerateRoutineBar(
  routineInput: Routine,
  barIndex: number,
  options: RegenerateRoutineBarOptions,
): Routine {
  const routine = parseRoutine(routineInput);
  if (!Number.isInteger(barIndex) || barIndex < 0 || barIndex >= routine.bars.length) {
    throw new RangeError(`barIndex는 0부터 ${routine.bars.length - 1} 사이여야 합니다.`);
  }

  const difficulty = options.difficulty ?? "beginner";
  const targetBar = routine.bars[barIndex];
  const prevBar = barIndex > 0 ? routine.bars[barIndex - 1] : null;
  const locks = options.locks ?? {};

  const leadingPose =
    prevBar && !lockedIndices(locks.upper).has(0) ? prevBar.upper[BAR_COUNTS - 1] : undefined;

  let nextUpper = solveTrackWithLocks(
    ROUTINE_POSES,
    (prev, next) => allowsUpperTransition(prev, next, difficulty),
    seededRandom(options.seed, `regen-upper:${barIndex}`),
    targetBar.upper,
    locks.upper,
    undefined,
    leadingPose,
  );
  if (!nextUpper && leadingPose) {
    nextUpper = solveTrackWithLocks(
      ROUTINE_POSES,
      (prev, next) => allowsUpperTransition(prev, next, difficulty),
      seededRandom(options.seed, `regen-upper:${barIndex}`),
      targetBar.upper,
      locks.upper,
    );
  }
  if (!nextUpper) {
    throw new Error("잠긴 상체 카운트가 난이도 또는 동작 전환 조건과 충돌합니다.");
  }

  const lowerPool =
    difficulty === "beginner" ? ROUTINE_STEPS.filter((step) => step !== "jump") : ROUTINE_STEPS;
  const nextLower = solveTrackWithLocks(
    lowerPool,
    allowsLowerTransition,
    seededRandom(options.seed, `regen-lower:${barIndex}`),
    targetBar.lower,
    locks.lower,
    { token: "jump", maximum: 2 },
  );
  if (!nextLower) {
    throw new Error("잠긴 하체 카운트가 난이도 또는 점프 횟수(최대 2회) 조건과 충돌합니다.");
  }

  const nextPattern: RoutinePattern =
    options.pattern ??
    (locks.pattern
      ? targetBar.pattern
      : shuffled(
          ROUTINE_PATTERNS.filter((p) => p !== targetBar.pattern),
          seededRandom(options.seed, `regen-pattern:${barIndex}`),
        )[0]);

  const nextFormation: FormationTemplate =
    options.formation ??
    (locks.formation
      ? targetBar.formation
      : shuffled(
          FORMATION_TEMPLATES.filter((f) => f !== targetBar.formation),
          seededRandom(options.seed, `regen-formation:${barIndex}`),
        )[0]);

  const nextWaveDirection =
    nextPattern === "canon"
      ? options.waveDirection ?? targetBar.waveDirection ?? "left-to-right"
      : undefined;

  const nextTransitionCounts =
    options.transitionCounts !== undefined
      ? options.transitionCounts
      : barIndex === 0
        ? 0
        : safeTransitionCounts(prevBar!.formation, nextFormation, routine.members.length, routine.bpm);

  const motifSync = options.motifSync !== false;
  const updatedBars = routine.bars.map((bar, idx) => {
    if (idx === barIndex) {
      const updated: RoutineBar = {
        ...bar,
        pattern: nextPattern,
        formation: nextFormation,
        transitionCounts: nextTransitionCounts,
        upper: nextUpper,
        lower: nextLower,
      };
      if (nextWaveDirection) updated.waveDirection = nextWaveDirection;
      else delete updated.waveDirection;
      return updated;
    }

    if (motifSync && targetBar.motifId && bar.motifId === targetBar.motifId) {
      return {
        ...bar,
        upper: [...nextUpper],
      };
    }

    if (idx === barIndex + 1 && options.formation && options.transitionCounts === undefined) {
      return {
        ...bar,
        transitionCounts: safeTransitionCounts(
          nextFormation,
          bar.formation,
          routine.members.length,
          routine.bpm,
        ),
      };
    }

    return bar;
  });

  return parseRoutine({ ...routine, bars: updatedBars });
}

export function auditRoutine(routineInput: Routine): RoutineFeasibilityAudit {
  const routine = parseRoutine(routineInput);
  const expanded = expandRoutine(routine);

  const motifMap = new Map<string, RoutinePose[]>();
  let motifConsistent = true;
  for (const bar of routine.bars) {
    if (!bar.motifId) continue;
    const baseline = motifMap.get(bar.motifId);
    if (!baseline) {
      motifMap.set(bar.motifId, bar.upper);
    } else if (JSON.stringify(baseline) !== JSON.stringify(bar.upper)) {
      motifConsistent = false;
    }
  }

  let maxTransitionSpeedMps = 0;
  let minSeparationM = Infinity;
  const transitionWarnings: string[] = [];
  const sightlineWarnings: string[] = [];
  const staminaWarnings: string[] = [];
  const crossBarTransitionWarnings: string[] = [];

  routine.bars.forEach((bar, barIndex) => {
    const tr = expanded.transitions[barIndex];
    if (tr.maxSpeedMps > maxTransitionSpeedMps && tr.maxSpeedMps < 99) {
      maxTransitionSpeedMps = tr.maxSpeedMps;
    } else if (tr.isTooFast && tr.maxSpeedMps >= 99) {
      maxTransitionSpeedMps = tr.maxSpeedMps;
    }
    if (tr.minSeparationM < minSeparationM) {
      minSeparationM = tr.minSeparationM;
    }
    if (tr.isTooFast) {
      transitionWarnings.push(
        `${barIndex + 1}마디(${bar.formation}): 대형 이동 카운트(${bar.transitionCounts}박)가 이동 거리(${tr.maxDistanceM}m)에 비해 너무 짧아 이동 속도(${tr.maxSpeedMps}m/s)가 과다합니다.`,
      );
    }
    if (tr.hasCollisionRisk) {
      transitionWarnings.push(
        `${barIndex + 1}마디(${bar.formation}): 이동 중 단원 간 최소 거리가 ${tr.minSeparationM}m로 좁아 동선 교차 위험이 있습니다.`,
      );
    }

    if (
      (bar.formation === "two-rows" || bar.formation === "diamond") &&
      bar.pattern !== "level" &&
      bar.upper.some((pose) => pose === "high-v" || pose === "touchdown")
    ) {
      sightlineWarnings.push(
        `${barIndex + 1}마디(${bar.formation}): 앞뒤 열이 있는 대형에서 높이차(level)가 적용되지 않아 앞줄 하이 V/터치다운이 뒷줄 시야를 가릴 수 있습니다.`,
      );
    }

    const jumpCount = bar.lower.filter((step) => step === "jump").length;
    if (jumpCount > 2) {
      staminaWarnings.push(`${barIndex + 1}마디: 점프가 ${jumpCount}회로 체력 권장 상한(2회)을 초과했습니다.`);
    }
    for (let i = 1; i < BAR_COUNTS; i++) {
      if (bar.lower[i - 1] === "jump" && bar.lower[i] === "jump") {
        staminaWarnings.push(`${barIndex + 1}마디 ${i}~${i + 1}카운트: 연속 점프가 포함되어 있습니다.`);
        break;
      }
    }

    if (barIndex > 0) {
      const prevEnd = routine.bars[barIndex - 1].upper[BAR_COUNTS - 1];
      const nextStart = bar.upper[0];
      if ((prevEnd === "high-v" && nextStart === "low-v") || (prevEnd === "low-v" && nextStart === "high-v")) {
        crossBarTransitionWarnings.push(
          `${barIndex}→${barIndex + 1}마디 경계: 하이 V와 로우 V가 중간 자세 없이 바로 전환됩니다.`,
        );
      }
    }
  });

  if (!Number.isFinite(minSeparationM)) minSeparationM = 0;

  const ok =
    motifConsistent &&
    transitionWarnings.length === 0 &&
    staminaWarnings.length === 0 &&
    crossBarTransitionWarnings.length === 0;

  return {
    ok,
    motifConsistent,
    canonTailPreserved: expanded.tailCarryCount,
    canonTailTruncated: expanded.truncatedTailCues,
    maxTransitionSpeedMps,
    minSeparationM,
    transitionWarnings,
    sightlineWarnings,
    staminaWarnings,
    crossBarTransitionWarnings,
  };
}

export const ROUTINE_POSE_LABELS: Record<RoutinePose, string> = {
  neutral: "기본 자세",
  "high-v": "하이 V",
  "low-v": "로우 V",
  t: "T 자세",
  "diagonal-left": "왼쪽 대각",
  "diagonal-right": "오른쪽 대각",
  touchdown: "터치다운",
  clasp: "클라스프",
  "punch-left": "왼팔 펀치",
  "punch-right": "오른팔 펀치",
  "broken-t": "브로큰 T",
  dagger: "대거",
  "bow-arrow-left": "왼 활시위",
  "bow-arrow-right": "오른 활시위",
  "k-left": "K 왼하이",
  "k-right": "K 오른하이",
  "hands-on-hips": "허리 손",
};

export const ROUTINE_STEP_LABELS: Record<RoutineStep, string> = {
  hold: "제자리",
  "step-left": "왼쪽 스텝",
  "step-right": "오른쪽 스텝",
  jump: "점프",
  bounce: "바운스",
  march: "마치",
  "v-step": "V-스텝",
};

export const ROUTINE_PATTERN_LABELS: Record<RoutinePattern, string> = {
  unison: "유니슨",
  mirror: "좌우 미러",
  alternating: "사이사이 교차",
  level: "앞뒤 높이차",
  canon: "파도타기(캐논)",
};

export const FORMATION_LABELS: Record<FormationTemplate, string> = {
  line: "1열 정렬",
  "v-shape": "V자 대형",
  "two-rows": "2열 교차",
  diagonal: "사선 대형",
  diamond: "다이아몬드",
};

export const SECTION_LABELS: Record<SectionType, string> = {
  intro: "인트로",
  verse: "절(Verse)",
  "pre-chorus": "프리코러스",
  chorus: "후렴(Chorus)",
  outro: "아웃트로",
};

function escapeMd(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>|&#]/g, "\\$&");
}

export function exportRoutineSheet(routineInput: Routine): string {
  const routine = parseRoutine(routineInput);
  const expanded = expandRoutine(routine);
  const audit = auditRoutine(routine);

  const lines: string[] = [
    `# ${escapeMd(routine.title)}`,
    "",
    `- 템포: ${routine.bpm} BPM`,
    `- 인원: ${routine.members.length}명 (${routine.members.map(escapeMd).join(", ")})`,
    `- 총 분량: ${routine.bars.length}마디 (${expanded.totalCounts}카운트)`,
    "- 좌우는 동작을 수행하는 단원 기준이며, [파도 이어짐]은 앞 마디 캐논 꼬리가 이어지는 카운트입니다.",
    "",
    "## 마디별 구성 요약",
    "",
    "| 마디 | 구간 | 대형 | 이동 카운트 | 팀 패턴 | 모티프 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  routine.bars.forEach((bar, barIndex) => {
    const moveNote = barIndex === 0 ? "시작 대형" : bar.transitionCounts === 0 ? "유지" : `${bar.transitionCounts}카운트 이동`;
    lines.push(
      `| ${barIndex + 1} | ${SECTION_LABELS[bar.section]} | ${FORMATION_LABELS[bar.formation]} | ${moveNote} | ${ROUTINE_PATTERN_LABELS[bar.pattern]} | ${bar.motifId ?? "—"} |`,
    );
  });

  routine.bars.forEach((bar, barIndex) => {
    const barStart = barIndex * BAR_COUNTS;
    lines.push(
      "",
      `## ${barIndex + 1}마디 · ${SECTION_LABELS[bar.section]} (${ROUTINE_PATTERN_LABELS[bar.pattern]} · ${FORMATION_LABELS[bar.formation]})`,
    );
    if (barIndex > 0 && bar.transitionCounts > 0) {
      lines.push(`- 대형 이동: 이전 대형에서 ${bar.transitionCounts}카운트 동안 이동`);
    }

    const groups = new Map<
      string,
      { names: string[]; cells: ((typeof expanded.cells)[number][number])[] }
    >();
    routine.members.forEach((member, memberIndex) => {
      const slice = expanded.cells[memberIndex].slice(barStart, barStart + BAR_COUNTS);
      const key = JSON.stringify(
        slice.map((cell) => (cell ? [cell.pose, cell.step, cell.tailCarry] : null)),
      );
      const existing = groups.get(key);
      if (existing) existing.names.push(escapeMd(member));
      else groups.set(key, { names: [escapeMd(member)], cells: slice });
    });

    for (const { names, cells } of groups.values()) {
      lines.push(
        "",
        `### ${names.join(", ")}`,
        "",
        "| 카운트 | 상체 | 하체 | 비고 |",
        "| --- | --- | --- | --- |",
      );
      cells.forEach((cell, idx) => {
        if (!cell) {
          lines.push(`| ${idx + 1} | 대기 | 대기 | 진입 전 |`);
          return;
        }
        const note = cell.tailCarry
          ? `[파도 이어짐 · ${cell.sourceBarIndex + 1}마디 ${cell.sourceCountInBar}카운트]`
          : cell.moving
            ? "대형 이동 중"
            : "—";
        lines.push(
          `| ${idx + 1} | ${ROUTINE_POSE_LABELS[cell.pose]} | ${ROUTINE_STEP_LABELS[cell.step]} | ${note} |`,
        );
      });
    }
  });

  const warnings = [
    ...audit.transitionWarnings,
    ...audit.staminaWarnings,
    ...audit.crossBarTransitionWarnings,
    ...audit.sightlineWarnings,
  ];
  lines.push("", "## 타당성 점검", "");
  if (warnings.length === 0) {
    lines.push("- 동선 속도, 시야, 체력, 마디 연결 기준 이상 없음");
  } else {
    warnings.forEach((warning) => lines.push(`- ${warning}`));
  }

  return `${lines.join("\n")}\n`;
}
