import assert from "node:assert/strict";
import test from "node:test";

import type { Bar } from "../../shared-domain/src/index.ts";
import { exportClubSheet, toEvaluationReference } from "../src/index.ts";

const bar: Bar = {
  bpm: 120,
  members: ["가람 | 가", "나래\n# 나", "다온"],
  pattern: "mirror",
  upper: ["diagonal-left", "t", "high-v", "high-v", "neutral", "low-v", "low-v", "t"],
  lower: ["step-left", "hold", "step-right", "hold", "hold", "step-left", "hold", "hold"],
};

test("the Korean club sheet groups matching cues and expands mirrored movements", () => {
  const sheet = exportClubSheet(bar);
  assert.match(sheet, /^# 8카운트 동작표/m);
  assert.match(sheet, /120 BPM/);
  assert.match(sheet, /좌우 미러/);

  const sections = sheet.split("\n## ").slice(1);
  assert.equal(sections.length, 2);
  assert.ok(sections[0].startsWith("가람 \\| 가, 나래 \\# 나\n"));
  assert.ok(sections[1].startsWith("다온\n"));
  assert.match(sections[0], /\| 1 \| 왼쪽 대각 자세 \| 왼쪽 스텝 \|/);
  assert.match(sections[1], /\| 1 \| 오른쪽 대각 자세 \| 오른쪽 스텝 \|/);
  assert.match(sections[1], /\| 8 \| T 자세 \| 제자리 \|/);
});

test("the canon sheet inserts waiting counts before each member enters", () => {
  const sections = exportClubSheet({ ...bar, pattern: "canon" }).split("\n## ").slice(1);
  assert.equal(sections.length, 3);
  assert.match(sections[2], /\| 1 \| 대기 \| 대기 \|\n\| 2 \| 대기 \| 대기 \|\n\| 3 \| 왼쪽 대각 자세 \| 왼쪽 스텝 \|/);
});

test("handoff validates and snapshots the bar as a shared evaluation reference", () => {
  const reference = toEvaluationReference(bar);
  assert.deepEqual(reference, bar);
  assert.notEqual(reference.members, bar.members);
  assert.notEqual(reference.upper, bar.upper);
  assert.notEqual(reference.lower, bar.lower);
  assert.throws(() => toEvaluationReference({ ...bar, upper: [] }), /8 counts/);
});
