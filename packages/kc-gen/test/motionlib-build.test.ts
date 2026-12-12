import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseMotionLib, type AnalysisV3 } from "../../shared-domain/src/index.ts";
import { armAnglesOf, buildProvisionalLibrary, detectSnapAt, nearestPose, normaliseFrames, snippetQuality } from "../src/index.ts";

const fixture = parseMotionLib(JSON.parse(readFileSync(new URL("../../shared-domain/test/fixtures/motion-lib.min.json", import.meta.url), "utf8")));
const frameOf = (pose: string, i = 12) => fixture.moves.find((m) => m.pose === pose)!.snippets[0].kp[i];

/** A fake analysed clip: one member holding `poses[b]` on beat b, drawn from the synthetic fixture at 100 px torso. */
function fakeClip(poses: string[], opts: { conf?: number; torso?: number } = {}): AnalysisV3 {
  const W = 1920;
  const H = 1080;
  const torso = opts.torso ?? 160;
  const period = 0.4;
  const beats = Array.from({ length: poses.length + 4 }, (_, i) => 2 + i * period);
  const frames: unknown[] = [];
  for (let t = 0; t < beats[beats.length - 1]; t += 1 / 15) {
    const idx = Math.min(poses.length - 1, Math.max(0, Math.floor((t - 2 + 0.1) / period)));
    const f = frameOf(poses[idx]);
    frames.push({
      t,
      people: [{ id: "m1", kp: f.map((p) => [(960 + p[0] * torso) / W, (700 - p[1] * torso) / H, opts.conf ?? 0.95]), occluded: false }],
    });
  }
  return { source: { width: W, height: H, title: "fake" }, audio: { bpm: 150, beats }, members: [{ id: "m1" }], frames } as unknown as AnalysisV3;
}

test("normalising puts the hip-mid at the origin with torso = 1 and y up", () => {
  const px = frameOf("t").map((p) => [960 + p[0] * 160, 700 - p[1] * 160, 0.9] as [number, number, number]);
  const n = normaliseFrames([px], 40)!;
  assert.ok(Math.abs(n.torsoPx - 160) < 1);
  assert.ok(Math.abs((n.frames[0][11][0] + n.frames[0][12][0]) / 2) < 1e-6);
  assert.ok(Math.abs(Math.hypot((n.frames[0][5][0] + n.frames[0][6][0]) / 2, (n.frames[0][5][1] + n.frames[0][6][1]) / 2) - 1) < 1e-6);
  assert.ok(n.frames[0][5][1] > 0, "shoulders above the hips");
  assert.equal(normaliseFrames([px], 400), null, "tiny people are rejected");
});

test("pose labelling recovers the 16 fixture poses from their own keypoints (left/right by image position)", () => {
  for (const move of fixture.moves) {
    const got = nearestPose(frameOf(move.pose!));
    assert.equal(got.pose, move.pose);
    assert.ok(got.deg < 10);
  }
  const a = armAnglesOf(frameOf("diagonal-left"));
  assert.ok(a.leftUpper > 100 && a.leftUpper < 170, `left arm up: ${a.leftUpper}`);
});

test("snapAt is 0.25 for a still pose and later for a pose that arrives late", () => {
  assert.equal(detectSnapAt(Array.from({ length: 13 }, () => frameOf("t"))), 0.25);
  const frames = [...Array.from({ length: 6 }, () => frameOf("neutral")), ...Array.from({ length: 7 }, () => frameOf("high-v"))];
  const s = detectSnapAt(frames);
  assert.ok(s >= 0.4 && s <= 0.6, `late arrival ${s}`);
});

test("low-confidence and implausible bodies get quality 0", () => {
  assert.ok(snippetQuality(Array.from({ length: 13 }, () => frameOf("t").map((p) => [p[0], p[1], 0.95] as [number, number, number]))) > 0.8);
  assert.equal(snippetQuality(Array.from({ length: 13 }, () => frameOf("t").map((p) => [p[0], p[1], 0.2] as [number, number, number]))), 0);
  assert.equal(snippetQuality(Array.from({ length: 13 }, () => frameOf("t").map((p) => [p[0] * 3, p[1], 0.95] as [number, number, number]))), 0);
});

test("a person turning side-on in any frame is rejected", () => {
  const frames = Array.from({ length: 13 }, (_, i) =>
    frameOf("t").map((p) => [i === 6 ? p[0] * 0.3 : p[0], p[1], 0.95] as [number, number, number]),
  );
  assert.equal(snippetQuality(frames), 0);
});

test("building from a clip yields a valid library with labelled hold moves, mirror links and transitions", () => {
  const poses = ["high-v", "high-v", "t", "t", "diagonal-left", "diagonal-left", "t", "t", "high-v", "high-v", "diagonal-right", "diagonal-right"];
  const { library, report } = buildProvisionalLibrary([{ clipId: "fake", analysis: fakeClip(poses) }], { minQuality: 0.5 });
  assert.equal(library.provisional, true);
  parseMotionLib(JSON.parse(JSON.stringify(library)));
  const ids = library.moves.map((m) => m.pose);
  for (const p of ["high-v", "t", "diagonal-left", "diagonal-right"]) assert.ok(ids.includes(p as never), `${p} labelled`);
  assert.equal(library.moves.find((m) => m.pose === "diagonal-left")!.mirrorOf, "diagonal-right-hold");
  assert.ok(library.transitions.some((t) => t.from === "t-hold" && t.to === "diagonal-left-hold"));
  assert.ok(report.windows > 6);
  for (const m of library.moves) for (const s of m.snippets) assert.equal(s.kp.length, 13);
});

test("a clip whose people are tiny or unconfident contributes nothing", () => {
  const poses = ["t", "t", "t", "t", "t", "t", "t", "t", "t", "t", "t", "t"];
  assert.equal(buildProvisionalLibrary([{ clipId: "tiny", analysis: fakeClip(poses, { torso: 20 }) }]).library.moves.length, 0);
  assert.equal(buildProvisionalLibrary([{ clipId: "dim", analysis: fakeClip(poses, { conf: 0.2 }) }]).library.moves.length, 0);
});
