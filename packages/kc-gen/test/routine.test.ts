import assert from "node:assert/strict";
import test from "node:test";
import {
  ROUTINE_PRESETS,
  auditRoutine,
  exportRoutineSheet,
  generateRoutine,
  regenerateRoutineBar,
  type RoutinePresetId,
} from "../src/index.ts";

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
