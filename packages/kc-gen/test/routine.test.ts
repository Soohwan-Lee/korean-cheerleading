import assert from "node:assert/strict";
import test from "node:test";
import {
  CHEER_SET_PHRASES,
  ROUTINE_PRESETS,
  auditRoutine,
  exportRoutineSheet,
  generateRoutine,
  generateRoutineFromAudio,
  regenerateRoutineBar,
  type RoutinePresetId,
} from "../src/index.ts";
import type { AudioAnalysisResult } from "../../shared-domain/src/index.ts";

test("generates deterministic 4-bar routines for all presets and passes audit", () => {
  for (const preset of Object.keys(ROUTINE_PRESETS) as RoutinePresetId[]) {
    const routineA = generateRoutine({ seed: "elka-2026", preset });
    const routineB = generateRoutine({ seed: "elka-2026", preset });
    assert.deepEqual(routineA, routineB);
    assert.equal(routineA.bars.length, 4);

    const audit = auditRoutine(routineA);
    assert.equal(audit.motifConsistent, true);
    assert.equal(audit.transitionWarnings.length, 0);
    assert.equal(audit.staminaWarnings.length, 0);
    assert.equal(audit.crossBarTransitionWarnings.length, 0);
    assert.equal(audit.ok, true, `Preset ${preset} failed audit`);
  }
});

test("chorus bars share an identical motif phrase and preserve canon tail continuity", () => {
  const routine = generateRoutine({ seed: "chorus-sync", preset: "elka-5-front" });
  assert.equal(routine.bars[2].motifId, "M1");
  assert.equal(routine.bars[3].motifId, "M1");
  assert.deepEqual(routine.bars[2].upper, routine.bars[3].upper);

  const audit = auditRoutine(routine);
  assert.ok(audit.canonTailPreserved > 0);
});

test("regenerating a bar honors count/pattern/formation locks and syncs linked motifs", () => {
  const original = generateRoutine({ seed: "regen-test", preset: "elka-5-front" });
  const lockedChorus = regenerateRoutineBar(original, 2, {
    seed: "new-hook",
    locks: {
      upper: [1, 4],
      lower: true,
      pattern: true,
      formation: true,
    },
    motifSync: true,
  });

  assert.equal(lockedChorus.bars[2].upper[0], original.bars[2].upper[0]);
  assert.equal(lockedChorus.bars[2].upper[3], original.bars[2].upper[3]);
  assert.deepEqual(lockedChorus.bars[2].lower, original.bars[2].lower);
  assert.equal(lockedChorus.bars[2].pattern, original.bars[2].pattern);
  assert.equal(lockedChorus.bars[2].formation, original.bars[2].formation);
  // Linked chorus bar 3 updates upper phrase via motifSync while keeping its own pattern/formation
  assert.deepEqual(lockedChorus.bars[3].upper, lockedChorus.bars[2].upper);
  assert.equal(lockedChorus.bars[3].pattern, original.bars[3].pattern);
  assert.equal(lockedChorus.bars[3].formation, original.bars[3].formation);

  // Without motifSync, only bar 2 changes upper phrase and audit detects motif divergence
  const unsynced = regenerateRoutineBar(original, 2, {
    seed: "unsynced",
    motifSync: false,
  });
  assert.notDeepEqual(unsynced.bars[2].upper, original.bars[2].upper);
  assert.deepEqual(unsynced.bars[3].upper, original.bars[3].upper);
  assert.equal(auditRoutine(unsynced).motifConsistent, false);
});

test("auditRoutine detects unsafe transitions, jump budget violations, and sightline blocks", () => {
  const routine = generateRoutine({ seed: "audit-fail", preset: "standard-32", difficulty: "advanced" });
  const broken = structuredClone(routine);
  broken.bars[1].formation = "diamond";
  broken.bars[1].transitionCounts = 0; // instant teleport across stage
  broken.bars[2].lower = ["jump", "jump", "jump", "hold", "hold", "hold", "hold", "hold"];
  broken.bars[2].formation = "two-rows";
  broken.bars[2].pattern = "unison";
  broken.bars[2].upper[0] = "high-v";

  const audit = auditRoutine(broken);
  assert.equal(audit.ok, false);
  assert.ok(audit.transitionWarnings.length > 0);
  assert.ok(audit.staminaWarnings.length >= 2); // >2 jumps and consecutive jumps
  assert.ok(audit.sightlineWarnings.length > 0);
});

test("exportRoutineSheet includes all bars, section/formation info, and canon tail markers", () => {
  const routine = generateRoutine({ seed: "sheet-test", preset: "elka-5-front" });
  const sheet = exportRoutineSheet(routine);
  assert.match(sheet, /ELKA 스타일 5인 군무 32카운트/);
  assert.match(sheet, /4마디 \(32카운트\)/);
  assert.match(sheet, /## 1마디/);
  assert.match(sheet, /## 4마디/);
  assert.match(sheet, /\[파도 이어짐/);
  assert.match(sheet, /## 타당성 점검/);
});

test("generateRoutineFromAudio adapts sections, energy, and locks matching chorus motifs", () => {
  const audio: AudioAnalysisResult = {
    schema: "kc-audio-analysis-v1",
    title: "질풍가도",
    bpm: 152,
    startSeconds: 0.35,
    durationSeconds: 30,
    bars: [
      { barIndex: 0, startSeconds: 0.35, endSeconds: 3.51, section: "intro", energy: 0.12, onsetDensity: 0.2, motifId: null },
      { barIndex: 1, startSeconds: 3.51, endSeconds: 6.66, section: "pre-chorus", energy: 0.52, onsetDensity: 0.9, motifId: null },
      { barIndex: 2, startSeconds: 6.66, endSeconds: 9.82, section: "chorus", energy: 0.96, onsetDensity: 0.7, motifId: "M1" },
      { barIndex: 3, startSeconds: 9.82, endSeconds: 12.98, section: "chorus", energy: 0.91, onsetDensity: 0.65, motifId: "M1" },
    ],
  };

  const routine = generateRoutineFromAudio(audio, {
    seed: "jippunggado-seed",
    members: ["좌2", "좌1", "센터", "우1", "우2"],
    difficulty: "advanced",
  });

  assert.equal(routine.bpm, 152);
  assert.equal(routine.bars.length, 4);
  assert.equal(routine.bars[1].pattern, "canon");
  assert.deepEqual(routine.bars[2].upper, routine.bars[3].upper);
  const audit = auditRoutine(routine);
  assert.equal(audit.motifConsistent, true);
  assert.equal(audit.ok, true);
});

test("includes empirical bent-elbow set phrases and exports all 16 pose labels", () => {
  assert.ok(CHEER_SET_PHRASES.some((p) => p.poses.includes("dagger")));
  assert.ok(CHEER_SET_PHRASES.some((p) => p.poses.includes("broken-t")));
  assert.ok(CHEER_SET_PHRASES.some((p) => p.poses.includes("bow-arrow-left")));
  assert.ok(CHEER_SET_PHRASES.some((p) => p.poses.includes("k-left")));

  const routine = generateRoutine({ seed: "sixteen-test", preset: "elka-5-front" });
  routine.bars[0].upper = [
    "dagger",
    "broken-t",
    "bow-arrow-left",
    "bow-arrow-right",
    "k-left",
    "k-right",
    "clasp",
    "high-v",
  ];
  const sheet = exportRoutineSheet(routine);
  assert.match(sheet, /대거/);
  assert.match(sheet, /브로큰 T/);
  assert.match(sheet, /왼 활시위/);
  assert.match(sheet, /K 오른하이/);
});
