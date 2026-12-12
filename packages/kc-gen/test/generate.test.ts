import assert from "node:assert/strict";
import test from "node:test";

import { generateBar, regenerateBar } from "../src/index.ts";

const options = { seed: "연습용", bpm: 120, members: ["하나", "둘", "셋"] };

test("a seed produces the same eight counts and honors an explicit pattern", () => {
  const bar = generateBar({ ...options, pattern: "mirror" });
  assert.deepEqual(bar, generateBar({ ...options, pattern: "mirror" }));
  assert.notDeepEqual(bar, generateBar({ ...options, pattern: "mirror", seed: "다른 버전" }));
  assert.equal(bar.upper.length, 8);
  assert.equal(bar.lower.length, 8);
  assert.equal(bar.pattern, "mirror");
  assert.deepEqual(bar.members, options.members);
});

test("generation satisfies per-count transition rules and the jump budget", () => {
  let advancedJumpCounts = 0;
  for (let seed = 0; seed < 40; seed++) {
    const beginner = generateBar({ ...options, seed });
    const advanced = generateBar({ ...options, seed, difficulty: "advanced" });

    assert.equal(beginner.lower.includes("jump"), false);
    const jumps = advanced.lower.filter((step) => step === "jump").length;
    assert.ok(jumps <= 2);
    advancedJumpCounts += jumps;

    for (let index = 1; index < 8; index++) {
      for (const bar of [beginner, advanced]) {
        const pair = new Set(bar.upper.slice(index - 1, index + 1));
        assert.ok(!(pair.has("high-v") && pair.has("low-v")));
      }
      const beginnerPair = new Set(beginner.upper.slice(index - 1, index + 1));
      assert.ok(!(beginnerPair.has("diagonal-left") && beginnerPair.has("diagonal-right")));
      assert.ok(advanced.lower[index - 1] !== "jump" || advanced.lower[index] !== "jump");
    }
  }
  assert.ok(advancedJumpCounts > 0);
});

test("whole-track and partial locks preserve exactly the requested counts", () => {
  const original = generateBar(options);
  const originalSnapshot = structuredClone(original);
  const regenerated = regenerateBar(original, {
    seed: "상체 수정",
    locks: { lower: true, pattern: true, upper: [1, 5, 8] },
  });

  assert.deepEqual(original, originalSnapshot);
  assert.equal(regenerated.bpm, original.bpm);
  assert.deepEqual(regenerated.members, original.members);
  assert.equal(regenerated.pattern, original.pattern);
  assert.deepEqual(regenerated.lower, original.lower);
  for (const count of [1, 5, 8]) assert.equal(regenerated.upper[count - 1], original.upper[count - 1]);
  for (const count of [2, 3, 4, 6, 7]) assert.notEqual(regenerated.upper[count - 1], original.upper[count - 1]);

  const patternOnly = regenerateBar(original, { seed: 42, locks: { upper: true, lower: true } });
  assert.deepEqual(patternOnly.upper, original.upper);
  assert.deepEqual(patternOnly.lower, original.lower);
  assert.notEqual(patternOnly.pattern, original.pattern);
});

test("track results stay independent when lock selections change", () => {
  const original = generateBar(options);
  const first = regenerateBar(original, { seed: 17, locks: { upper: true } });
  const second = regenerateBar(original, { seed: 17, locks: { lower: [2] } });
  const baseline = regenerateBar(original, { seed: 17 });

  assert.deepEqual(first.lower, baseline.lower);
  assert.deepEqual(second.upper, baseline.upper);
  assert.equal(first.pattern, baseline.pattern);
  assert.equal(second.pattern, baseline.pattern);
  assert.equal(second.lower[1], original.lower[1]);
});

test("invalid counts and unsatisfiable locked cues produce actionable errors", () => {
  const original = generateBar(options);
  assert.throws(() => regenerateBar(original, { seed: 1, locks: { upper: [0] } }), /1부터 8까지/);

  original.lower[2] = "jump";
  assert.throws(() => regenerateBar(original, { seed: 1, locks: { lower: [3] } }), /잠긴 하체/);
  const advanced = regenerateBar(original, { seed: 1, difficulty: "advanced", locks: { lower: [3] } });
  assert.equal(advanced.lower[2], "jump");

  original.upper[1] = "high-v";
  original.upper[2] = "low-v";
  assert.throws(() => regenerateBar(original, { seed: 1, locks: { upper: [2, 3] } }), /잠긴 상체/);
});
