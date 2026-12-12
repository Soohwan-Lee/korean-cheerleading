import {
  BAR_COUNTS,
  STAGE_DIMENSIONS_M,
  type AnalysisAudio,
  type AnalysisFrame,
  type AnalysisV3,
  type FramePerson,
  type JudgementWindow,
  type Member,
  type MemberJudgement,
  type Routine,
  type WindowPattern,
} from "../../shared-domain/src/index.ts";
import {
  FORMATION_LABELS,
  ROUTINE_PATTERN_LABELS,
  ROUTINE_POSE_LABELS,
  ROUTINE_STEP_LABELS,
  SECTION_LABELS,
  auditRoutine,
} from "./routine.ts";
import {
  buildPlayback,
  cocoKeypoints,
  memberColor,
  sampleAll,
  worldSkeleton,
} from "./motion.ts";

/** Virtual front-of-house camera: 10 m of stage across the frame width, 16:9. */
const VIEW = { halfWidthM: 5, centreY: 1.0, heightM: (5 * 2 * 9) / 16 } as const;

function project(x: number, y: number): [number, number] {
  return [0.5 + x / (VIEW.halfWidthM * 2), 0.5 - (y - VIEW.centreY) / VIEW.heightM];
}

const r4 = (v: number) => Math.round(v * 10_000) / 10_000 + 0;

function windowPattern(
  pattern: Routine["bars"][number]["pattern"],
  inTransition: boolean,
): WindowPattern {
  if (inTransition) return "transition";
  if (pattern === "mirror") return "mirror";
  if (pattern === "canon") return "canon";
  if (pattern === "level") return "level";
  return "unison";
}

export interface ReferenceOptions {
  title: string;
  /** sample rate of the generated keypoint frames */
  fps?: number;
  createdAt?: string;
  seed?: number | string;
}

/**
 * A generated routine as a `kc-analysis-v3` document: synthetic COCO-17 frames from the same rig the
 * preview uses, per-count windows carrying the intended pattern and no scores. It is a reference, not a
 * measurement; `pipeline.kind` says so and every judgement is null.
 */
export function routineToReferenceAnalysis(
  routine: Routine,
  countTimes: readonly number[],
  audio: Pick<AnalysisAudio, "bpm" | "beats" | "downbeats" | "countOffset" | "sections">,
  options: ReferenceOptions,
): AnalysisV3 {
  const model = buildPlayback(routine, countTimes);
  const fps = options.fps ?? 10;
  const members: Member[] = routine.members.map((name, i) => ({
    id: `m${i + 1}`,
    label: `${i + 1}`,
    name,
    color: memberColor(i),
    slotOrder: i,
    role: null,
  }));

  const t0 = Math.max(0, model.countTimes[0] - model.period);
  const tEnd = model.countTimes[model.totalCounts - 1] + model.period;
  const frames: AnalysisFrame[] = [];
  for (let t = t0; t <= tEnd + 1e-9; t += 1 / fps) {
    const states = sampleAll(model, t);
    const people: FramePerson[] = states.map((state, i) => {
      const skeleton = worldSkeleton(state);
      const pts = cocoKeypoints(skeleton).map(([x, y]) => project(x, y));
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return {
        id: members[i].id,
        kp: pts.map(([x, y]): [number, number, number] => [r4(x), r4(y), 1]),
        box: [r4(Math.min(...xs) - 0.01), r4(Math.min(...ys) - 0.01), r4(Math.max(...xs) + 0.01), r4(Math.max(...ys) + 0.01)],
        floor: [r4(state.x), r4(state.depth)],
        occluded: false,
      };
    });
    frames.push({ t: r4(t), people });
  }

  const windows: JudgementWindow[] = [];
  for (let k = 0; k < model.totalCounts; k++) {
    const bar = Math.floor(k / BAR_COUNTS);
    const countInBar = (k % BAR_COUNTS) + 1;
    const spec = routine.bars[bar];
    const start = model.countTimes[k];
    const end = k + 1 < model.totalCounts ? model.countTimes[k + 1] : start + model.period;
    const mid = (start + end) / 2;
    const inTransition = bar > 0 && countInBar <= spec.transitionCounts;
    const blank = (): MemberJudgement => ({
      arm: null, leg: null, timing: null, total: null, grade: null, limbs: {},
      armErrDeg: null, legErrDeg: null, timingErrSec: null, abstain: "role-exempt",
    });
    for (const [half, [a, b]] of [[start, mid], [mid, end]].entries()) {
      windows.push({
        t0: r4(a),
        t1: r4(b),
        bar,
        count: countInBar,
        half,
        team: { arm: null, leg: null, timing: null, formation: null, total: null, grade: null },
        members: Object.fromEntries(members.map((m) => [m.id, blank()])),
        pattern: windowPattern(spec.pattern, inTransition),
        tags: ["reference", spec.section, ...(spec.motifId ? [`motif:${spec.motifId}`] : [])],
      });
    }
  }

  const counts = model.countTimes.map((t, k) => ({
    t: r4(t),
    bar: Math.floor(k / BAR_COUNTS),
    count: (k % BAR_COUNTS) + 1,
  }));

  return {
    schema: "kc-analysis-v3",
    createdAt: options.createdAt ?? new Date().toISOString(),
    source: {
      videoFile: "",
      title: options.title,
      width: 1920,
      height: 1080,
      fps,
      duration: r4(tEnd),
      analysisFps: fps,
    },
    pipeline: {
      kind: "reference-routine",
      generator: "kc-gen (rule-based, synthetic rig)",
      note: "Generated, not measured: keypoints come from the preview rig and all judgements are null.",
      ...(options.seed !== undefined ? { seed: String(options.seed) } : {}),
    },
    audio: {
      bpm: audio.bpm,
      beats: audio.beats,
      downbeats: audio.downbeats,
      countOffset: audio.countOffset,
      counts,
      ...(audio.sections ? { sections: audio.sections } : {}),
    },
    members,
    frames,
    floor: {
      imagePoints: [[0.1, 0.9], [0.9, 0.9], [0.9, 0.5], [0.1, 0.5]],
      stagePoints: [
        [-STAGE_DIMENSIONS_M.width / 2, 0],
        [STAGE_DIMENSIONS_M.width / 2, 0],
        [STAGE_DIMENSIONS_M.width / 2, STAGE_DIMENSIONS_M.depth],
        [-STAGE_DIMENSIONS_M.width / 2, STAGE_DIMENSIONS_M.depth],
      ],
      method: "reference-synthetic",
    },
    judgements: {
      unit: "half-beat",
      thresholds: { arm: [10, 20, 35], leg: [10, 20, 35], timing: [0.05, 0.1, 0.2], position: [0.15, 0.3, 0.6] },
      windows,
    },
    events: { stopPoints: [], waves: [], transitions: [] },
    summary: {
      total: null,
      arm: null,
      leg: null,
      timing: null,
      formation: null,
      gradeCounts: { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 },
      bestBar: null,
      members: Object.fromEntries(members.map((m, i) => [m.id, { total: null, rank: i + 1 }])),
    },
  };
}

const escapeMd = (text: string) => text.replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>|&#]/g, "\\$&");

function clock(seconds: number): string {
  const total = Math.max(0, seconds);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

/** Club handout: every 8-count with its real song time, grouped by what each member does. */
export function exportSongSheet(
  routine: Routine,
  countTimes: readonly number[],
  options: { songTitle: string; seed?: number | string },
): string {
  const model = buildPlayback(routine, countTimes);
  const audit = auditRoutine(routine);
  const lines: string[] = [
    `# ${escapeMd(routine.title)}`,
    "",
    `- 노래: ${escapeMd(options.songTitle)} · ${routine.bpm.toFixed(1)} BPM`,
    `- 인원: ${routine.members.length}명`,
    `- 분량: ${routine.bars.length}개 8카운트 (${clock(countTimes[0])} - ${clock(countTimes[model.totalCounts - 1] + model.period)})`,
    ...(options.seed !== undefined ? [`- 시드: ${escapeMd(String(options.seed))} (같은 시드와 설정이면 같은 결과)`] : []),
    "- 좌우는 관객석에서 본 방향입니다. 시간은 노래 파일 기준이며 박자는 분석 결과입니다.",
    "",
    "## 한눈에 보기",
    "",
    "| 8카운트 | 시간 | 구간 | 대형 | 패턴 | 모티프 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  routine.bars.forEach((bar, i) => {
    const move = i === 0 ? "시작" : bar.transitionCounts ? `${bar.transitionCounts}카운트 이동` : "유지";
    lines.push(
      `| ${i + 1} | ${clock(countTimes[i * BAR_COUNTS])} | ${SECTION_LABELS[bar.section]} | ${FORMATION_LABELS[bar.formation]} (${move}) | ${ROUTINE_PATTERN_LABELS[bar.pattern]} | ${bar.motifId ?? "-"} |`,
    );
  });

  routine.bars.forEach((bar, i) => {
    const start = i * BAR_COUNTS;
    lines.push("", `## ${i + 1}번째 8카운트 · ${clock(countTimes[start])} · ${SECTION_LABELS[bar.section]}`);
    const groups = new Map<string, { names: string[]; cells: (typeof model.expanded.cells)[number] }>();
    routine.members.forEach((name, m) => {
      const slice = model.expanded.cells[m].slice(start, start + BAR_COUNTS);
      const key = JSON.stringify(slice.map((c) => (c ? [c.pose, c.step] : null)));
      const group = groups.get(key);
      if (group) group.names.push(escapeMd(name));
      else groups.set(key, { names: [escapeMd(name)], cells: slice });
    });
    for (const { names, cells } of groups.values()) {
      lines.push("", `### ${names.join(", ")}`, "", "| 카운트 | 시간 | 상체 | 하체 |", "| --- | --- | --- | --- |");
      cells.forEach((cell, c) => {
        lines.push(
          cell
            ? `| ${c + 1} | ${clock(countTimes[start + c])} | ${ROUTINE_POSE_LABELS[cell.pose]} | ${ROUTINE_STEP_LABELS[cell.step]}${cell.moving ? " (이동)" : ""} |`
            : `| ${c + 1} | ${clock(countTimes[start + c])} | 대기 | 대기 |`,
        );
      });
    }
  });

  const warnings = [...audit.transitionWarnings, ...audit.staminaWarnings, ...audit.crossBarTransitionWarnings, ...audit.sightlineWarnings];
  lines.push("", "## 타당성 점검", "", ...(warnings.length ? warnings.map((w) => `- ${w}`) : ["- 동선 속도, 시야, 체력, 마디 연결 기준 이상 없음"]));
  return `${lines.join("\n")}\n`;
}
