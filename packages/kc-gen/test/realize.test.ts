import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseMotionLib, mirrorMotionFrame, type MotionLibrary, type Routine } from "../../shared-domain/src/index.ts";
import {
  buildPlayback,
  defaultMemberNames,
  generateSongRoutine,
  realizeRoutine,
  sampleMember,
  sampleRealization,
  snippetFrameAt,
  blendFrames,
  type Realization,
} from "../src/index.ts";

const fixture = parseMotionLib(JSON.parse(readFileSync(new URL("../../shared-domain/test/fixtures/motion-lib.min.json", import.meta.url), "utf8")));

function fakeAudio(bars = 4, start = 1, bpm = 150) {
  const period = 60 / bpm;
  const counts: { t: number; bar: number; count: number }[] = [];
  for (let b = 0; b < bars; b++) for (let c = 1; c <= 8; c++) counts.push({ t: Math.round((start + (b * 8 + c - 1) * period) * 1000) / 1000, bar: b, count: c });
  return { bpm, counts, beats: counts.map((c) => c.t), downbeats: [], countOffset: 0 };
}

function setup(library: MotionLibrary = fixture, members = 6, seed = "t") {
  const audio = fakeAudio();
  const { routine, countTimes } = generateSongRoutine(audio, { seed, members: defaultMemberNames(members), difficulty: "beginner", title: "t" });
  const model = buildPlayback(routine, countTimes);
  return { model, real: realizeRoutine(model, library, { seed }), audio };
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

test("realization is deterministic per seed and the seed changes the casting", () => {
  const a = setup(fixture, 6, "x").real;
  const b = setup(fixture, 6, "x").real;
  assert.deepEqual(a.choices.map((r) => r.map((c) => c.snippet.id)), b.choices.map((r) => r.map((c) => c.snippet.id)));
  const c = setup(fixture, 6, "other").real;
  assert.notDeepEqual(a.choices.map((r) => r.map((x) => x.snippet.id)), c.choices.map((r) => r.map((x) => x.snippet.id)));
  assert.ok(a.choices.flat().filter((c) => c.substituted).every((c) => c.shown !== c.wanted), "substituted choices are flagged");
});

/** Wrist positions relative to the hips, in torso units, at the arrival frame of a choice. */
function arrivalFrame(real: Realization, member: number, k: number) {
  const c = real.choices[member][k];
  return snippetFrameAt(c.snippet, (c.snippet.snapAt ?? 0.25) * real.library.stepsPerBeat);
}

test("the snap lands on the beat: at count time the member shows the snippet's arrival frame", () => {
  const { real } = setup();
  const times = real.model.countTimes;
  let checked = 0;
  for (let m = 0; m < real.choices.length; m++) {
    for (let k = 1; k < 24; k++) {
      const c = real.choices[m][k];
      const f = sampleMember(real, m, times[k]);
      const want = arrivalFrame(real, m, k);
      const hipX = (want[11][0] + want[12][0]) / 2;
      const scale = real.scales[m];
      // right wrist (COCO 10) relative to the hips
      assert.ok(Math.abs(f.joints[10][0] - (want[10][0] - hipX) * scale) < 1e-6, `member ${m} count ${k} wrist x`);
      checked++;
    }
  }
  assert.ok(checked > 100);
});

test("the pose is reached within the snap window and held until the next count starts moving", () => {
  const { real } = setup();
  const times = real.model.countTimes;
  const period = times[1] - times[0];
  // find a member/count where the pose changes
  for (let m = 0; m < real.choices.length; m++) {
    for (let k = 2; k < 20; k++) {
      if (real.choices[m][k].wanted === real.choices[m][k - 1].wanted) continue;
      const c = real.choices[m][k];
      const startT = real.starts[m][k];
      const before = sampleMember(real, m, startT - 0.02).joints[10];
      const mid = sampleMember(real, m, (startT + times[k]) / 2).joints[10];
      const at = sampleMember(real, m, times[k]).joints[10];
      const hold = sampleMember(real, m, times[k] + 0.3 * period).joints[10];
      const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      assert.ok(dist(before, at) > 0.05 || dist(real.choices[m][k - 1].snippet.kp[12][10], c.snippet.kp[3][10]) < 0.1, "arm moved or poses were alike");
      assert.ok(dist(hold, at) < 0.08, "hold stays near the arrival pose");
      assert.ok(Number.isFinite(mid[0]));
      return;
    }
  }
  assert.fail("no pose change found");
});

test("blending keeps every limb segment rigid (length between the two poses' lengths)", () => {
  const a = fixture.moves.find((m) => m.pose === "neutral")!.snippets[0].kp[12];
  const b = fixture.moves.find((m) => m.pose === "high-v")!.snippets[0].kp[12];
  const seg = (f: typeof a, i: number, j: number) => Math.hypot(f[j][0] - f[i][0], f[j][1] - f[i][1]);
  for (let s = 0.05; s < 1; s += 0.05) {
    const m = blendFrames(a, b, s);
    for (const [i, j] of [[5, 7], [7, 9], [6, 8], [8, 10], [11, 13], [13, 15]] as const) {
      const lo = Math.min(seg(a, i, j), seg(b, i, j)) - 1e-9;
      const hi = Math.max(seg(a, i, j), seg(b, i, j)) + 1e-9;
      const l = seg(m, i, j);
      assert.ok(l >= lo && l <= hi, `segment ${i}-${j} at ${s}: ${l}`);
    }
  }
  assert.equal(blendFrames(a, b, 0), a);
  assert.equal(blendFrames(a, b, 1), b);
});

test("joints never jump: bounded displacement at 120 Hz over the whole routine, no NaN", () => {
  const { real } = setup(fixture, 8, "walk");
  const times = real.model.countTimes;
  let maxStep = 0;
  let prev = sampleRealization(real, times[0] - 0.5);
  for (let t = times[0] - 0.5; t < times[times.length - 1] + 0.5; t += 1 / 120) {
    const now = sampleRealization(real, t);
    now.forEach((f, m) => {
      f.joints.forEach((p, j) => {
        assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > -0.05, `finite, above floor (${p})`);
        const q = prev[m].joints[j];
        maxStep = Math.max(maxStep, Math.hypot(p[0] - q[0] + (f.x - prev[m].x), p[1] - q[1]));
      });
    });
    prev = now;
  }
  assert.ok(maxStep < 0.2, `largest per-frame joint displacement ${maxStep.toFixed(3)} m`);
});

test("floor positions follow the formation and stay on stage", () => {
  const { real } = setup(fixture, 10, "stage");
  const times = real.model.countTimes;
  for (let t = times[0]; t < times[times.length - 1]; t += 0.05) {
    for (const f of sampleRealization(real, t)) {
      assert.ok(Math.abs(f.x) <= 4.001 && f.depth >= -0.001 && f.depth <= 4.001, `(${f.x}, ${f.depth})`);
    }
  }
});

test("a pose missing from the library is cast from its mirror image (left/right swapped), not substituted", () => {
  const lib: MotionLibrary = clone(fixture);
  lib.moves = lib.moves.filter((m) => m.pose !== "diagonal-right");
  lib.moves.forEach((m) => { if (m.mirrorOf === "diagonal-right-hold") m.mirrorOf = null; });
  const model = buildPlayback(
    { title: "m", bpm: 150, members: ["a", "b", "c", "d"], bars: Array.from({ length: 2 }, () => ({ section: "verse", motifId: "M1", pattern: "unison", formation: "line", transitionCounts: 0, upper: Array(8).fill("diagonal-right"), lower: Array(8).fill("hold") })) } as unknown as Routine,
    Array.from({ length: 16 }, (_, i) => 1 + i * 0.4),
  );
  const real = realizeRoutine(model, lib, { seed: "z" });
  const c = real.choices[0][3];
  assert.equal(c.wanted, "diagonal-right");
  assert.equal(c.mirrored, true);
  assert.equal(c.substituted, false);
  const original = lib.moves.find((m) => m.pose === "diagonal-left")!.snippets.find((s) => `${s.id}~m` === c.snippet.id)!;
  assert.deepEqual(c.snippet.kp[5], mirrorMotionFrame(original.kp[5]));
});

test("with no snippet for a pose or its mirror the nearest pose is used and flagged; an empty library is rejected", () => {
  const lib: MotionLibrary = clone(fixture);
  lib.moves = lib.moves.filter((m) => m.pose === "neutral" || m.pose === "t");
  lib.moves.forEach((m) => { m.mirrorOf = null; });
  const { model } = setup(lib, 4, "sub");
  const real = realizeRoutine(model, lib, { seed: "sub" });
  assert.ok(real.stats.substituted > 0);
  assert.ok(real.choices.flat().filter((c) => c.substituted).every((c) => c.shown !== c.wanted));
  const empty: MotionLibrary = { ...clone(fixture), moves: [] };
  assert.throws(() => realizeRoutine(model, empty), /no hold snippets/);
});

test("a held pose keeps one snippet per member (no flicker between takes)", () => {
  const { real } = setup(fixture, 4, "hold");
  for (const row of real.choices) {
    for (let k = 1; k < row.length; k++) if (row[k].wanted === row[k - 1].wanted) assert.equal(row[k].snippet.id, row[k - 1].snippet.id);
  }
});
