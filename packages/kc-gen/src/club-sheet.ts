import {
  expandBar,
  parseBar,
  type Bar,
  type BarCell,
  type Pattern,
  type Pose,
  type Step,
} from "../../shared-domain/src/index.ts";

const POSE_LABELS: Record<Pose, string> = {
  neutral: "기본 자세",
  "high-v": "하이 V",
  "low-v": "로우 V",
  t: "T 자세",
  "diagonal-left": "왼쪽 대각 자세",
  "diagonal-right": "오른쪽 대각 자세",
};

const STEP_LABELS: Record<Step, string> = {
  hold: "제자리",
  "step-left": "왼쪽 스텝",
  "step-right": "오른쪽 스텝",
  jump: "점프",
};

const PATTERN_LABELS: Record<Pattern, string> = {
  unison: "유니슨",
  mirror: "좌우 미러",
  canon: "캐논",
};

function escapeHeading(name: string): string {
  return name.replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>|&#]/g, "\\$&");
}

export function exportClubSheet(bar: Bar): string {
  const rows = expandBar(bar);
  const groups = new Map<string, { names: string[]; counts: (BarCell | null)[] }>();
  rows.forEach((counts, index) => {
    const key = JSON.stringify(counts);
    const group = groups.get(key);
    const name = escapeHeading(bar.members[index]);
    if (group) group.names.push(name);
    else groups.set(key, { names: [name], counts });
  });

  const lines = [
    "# 8카운트 동작표",
    "",
    `- 템포 ${bar.bpm} BPM`,
    `- 패턴 ${PATTERN_LABELS[bar.pattern]}`,
    "- 좌우는 동작을 하는 단원 기준입니다.",
  ];

  for (const { names, counts } of groups.values()) {
    lines.push("", `## ${names.join(", ")}`, "", "| 카운트 | 상체 | 하체 |", "| --- | --- | --- |");
    counts.forEach((cell, index) => {
      const upper = cell ? POSE_LABELS[cell.pose] : "대기";
      const lower = cell ? STEP_LABELS[cell.step] : "대기";
      lines.push(`| ${index + 1} | ${upper} | ${lower} |`);
    });
  }

  return `${lines.join("\n")}\n`;
}

export function toEvaluationReference(bar: Bar): Bar {
  return parseBar(bar);
}
