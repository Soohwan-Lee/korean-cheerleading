import assert from "node:assert/strict";
import test from "node:test";

import { evaluateObservations, type Observation } from "../../kc-eval/src/index.ts";
import type { Pose } from "../../shared-domain/src/index.ts";
import { generateBar, toEvaluationReference } from "../src/index.ts";

const practice = { seed: "동아리 리허설", bpm: 120, members: ["가람", "나래", "다온"] };
const naturalTimingOffsets = [-24, 17, 11, -5, -28, 31, -17, 9];

function simulateCue(pose: Pose, count: number, member: number): Observation {
  return { pose, timingOffsetMs: naturalTimingOffsets[count] + 7 * member };
}

test("a generated mirror phrase can grade a rehearsal with mirrored, missed and late cues", () => {
  const bar = generateBar({ ...practice, pattern: "mirror" });
  const reference = toEvaluationReference(bar);
  const reversed: Partial<Record<Pose, Pose>> = {
    "diagonal-left": "diagonal-right",
    "diagonal-right": "diagonal-left",
  };
  const observations: (Observation | null)[][] = practice.members.map((_, member) =>
    bar.upper.map((pose, index) => simulateCue(member === 2 ? reversed[pose] ?? pose : pose, index, member)),
  );
  const diagonal = bar.upper.findIndex((pose) => reversed[pose] !== undefined);
  assert.ok(diagonal >= 0);
  const canonicalPose = bar.upper[diagonal];
  const mirroredPose = reversed[canonicalPose];
  const missedCount = (diagonal + 1) % 8;

  observations[0][diagonal] = { pose: mirroredPose, timingOffsetMs: 150 };
  observations[0][missedCount] = null;
  observations[1][2] = { timingOffsetMs: 34 };

  const report = evaluateObservations(observations, { reference });
  assert.equal(report.mode, "reference");
  assert.equal(report.pattern, "mirror");
  assert.equal(report.cells[0][diagonal].pose.expected, canonicalPose);
  assert.equal(report.cells[0][diagonal].pose.status, "mismatch");
  assert.equal(report.cells[0][diagonal].timing.status, "late");
  assert.equal(report.cells[2][diagonal].pose.expected, mirroredPose);
  assert.equal(report.cells[2][diagonal].pose.status, "match");
  assert.equal(report.cells[0][missedCount].pose.status, "unavailable");
  assert.equal(report.cells[0][missedCount].timing.status, "unavailable");
  assert.equal(report.cells[1][2].pose.status, "unavailable");
  assert.equal(report.cells[1][2].timing.status, "within");
  assert.deepEqual(report.summary, {
    poseCompared: 22, poseMatched: 21, timingCompared: 23, timingWithinTolerance: 22,
  });
  assert.deepEqual(report.feedback.map(({ count, kind, memberIndex }) => [count, kind, memberIndex]), [
    [diagonal + 1, "pose", 0], [diagonal + 1, "timing", 0],
  ]);
});

test("a generated canon phrase grades music counts after each staggered entrance", () => {
  const bar = generateBar({ ...practice, pattern: "canon" });
  const reference = toEvaluationReference(bar);
  const [first, second, third] = practice.members.map((_, member) =>
    Array.from({ length: 8 }, (_, index) => {
      // A rehearsal observer may record someone still waiting to enter.
      const pose = index < member ? "neutral" : bar.upper[index - member];
      return simulateCue(pose, index, member);
    }),
  );
  third[0] = { pose: "neutral", timingOffsetMs: 260 };
  second[5] = { pose: bar.upper[4], timingOffsetMs: -135 };
  third[7] = { pose: bar.upper[5] };

  const report = evaluateObservations([first, second, third], { reference });
  assert.equal(report.pattern, "canon");
  assert.deepEqual(report.cells[2].slice(0, 3).map((cell) => cell.sourceCount), [null, null, 1]);
  assert.equal(report.cells[2][0].pose.status, "no-target");
  assert.equal(report.cells[2][0].timing.status, "no-target");
  assert.equal(report.cells[2][2].pose.expected, bar.upper[0]);
  assert.equal(report.cells[2][2].timing.targetBeatMs, 1000);
  assert.equal(report.cells[1][5].timing.status, "early");
  assert.equal(report.cells[2][7].pose.status, "match");
  assert.equal(report.cells[2][7].timing.status, "unavailable");
  assert.deepEqual(report.summary, {
    poseCompared: 21, poseMatched: 21, timingCompared: 20, timingWithinTolerance: 19,
  });
  assert.deepEqual(report.feedback.map(({ count, kind, memberIndex }) => [count, kind, memberIndex]), [[6, "timing", 1]]);
});
