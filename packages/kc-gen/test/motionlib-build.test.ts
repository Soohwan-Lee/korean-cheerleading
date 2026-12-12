import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { emptyCuration, parseMotionLib, type AnalysisV3 } from "../../shared-domain/src/index.ts";
import { armAnglesOf, buildProvisionalLibrary, detectSnapAt, nearestPose, normaliseFrames, snippetQuality } from "../src/index.ts";

const fixture = parseMotionLib(JSON.parse(readFileSync(new URL("../../shared-domain/test/fixtures/motion-lib.min.json", import.meta.url), "utf8")));
const frameOf = (pose: string, i = 12) => fixture.moves.find((m) => m.pose === pose)!.snippets[0].kp[i];

/** A fake analysed clip: one member holding `poses[b]` on beat b, drawn from the synthetic fixture at 100 px torso. */
function fakeClip(poses: string[], opts: { conf?: number; torso?: number; members?: { id: string; poses: string[]; dx: number }[] } = {}): AnalysisV3 {
  const W = 1920;
  const H = 1080;
  const torso = opts.torso ?? 160;
  const period = 0.4;
  const beats = Array.from({ length: poses.length + 4 }, (_, i) => 2 + i * period);
  const frames: unknown[] = [];
  for (let t = 0; t < beats[beats.length - 1]; t += 1 / 15) {
    const idx = Math.min(poses.length - 1, Math.max(0, Math.floor((t - 2 + 0.1) / period)));
    const f = frameOf(poses[idx]);
    const roster = opts.members ?? [{ id: "m1", poses, dx: 0 }];
    frames.push({
      t,
      people: roster.map((m) => {
        const g = frameOf(m.poses[Math.min(m.poses.length - 1, idx)]);
        return { id: m.id, kp: g.map((p) => [(960 + m.dx + p[0] * torso) / W, (700 - p[1] * torso) / H, opts.conf ?? 0.95]), occluded: false };
      }),
    });
    void f;
  }
  const roster = opts.members ?? [{ id: "m1", poses, dx: 0 }];
  return { source: { width: W, height: H, title: "fake" }, audio: { bpm: 150, beats }, members: roster.map((m) => ({ id: m.id })), frames } as unknown as AnalysisV3;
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

test("leave-one-out consensus drops a member whose pose none of the others (nor their mirror) resemble", () => {
  const same = Array.from({ length: 12 }, () => "t");
  const odd = Array.from({ length: 12 }, () => "high-v");
  const clip = fakeClip(same, {
    members: [
      { id: "m1", poses: same, dx: -400 },
      { id: "m2", poses: same, dx: -130 },
      { id: "m3", poses: same, dx: 130 },
      { id: "m4", poses: odd, dx: 400 },
    ],
  });
  const { library, report } = buildProvisionalLibrary([{ clipId: "fake", analysis: clip }], { minQuality: 0.5 });
  const members = new Set(library.moves.flatMap((m) => m.snippets.map((s) => s.member)));
  assert.ok(members.has("m1") && members.has("m2") && members.has("m3"));
  assert.ok(!members.has("m4"), "the outlier is not in the library");
  assert.ok(report.rejected.disagree > 0);
});

test("a lone member (nobody to agree with) needs a high quality to be kept", () => {
  const poses = Array.from({ length: 12 }, () => "t");
  const strict = buildProvisionalLibrary([{ clipId: "a", analysis: fakeClip(poses) }], { loneQuality: 0.999 });
  assert.equal(strict.library.moves.length, 0);
  assert.ok(strict.report.rejected.unverified > 0);
});

// ---- W3c: curation applied while building --------------------------------------------------------------------

function curationFixture() {
  const same = Array.from({ length: 12 }, () => "t");
  const clip = fakeClip(same, {
    members: [
      { id: "m1", poses: same, dx: -400 },
      { id: "m2", poses: same, dx: -130 },
      { id: "m3", poses: same, dx: 130 },
    ],
  });
  const build = (curation?: ReturnType<typeof emptyCuration>) => buildProvisionalLibrary([{ clipId: "fake", analysis: clip }], { minQuality: 0.5, curation });
  return { build, all: build().library.moves.flatMap((m) => m.snippets) };
}

test("curation while building: rejected snippets and bulk-excluded members are left out", () => {
  const { build, all } = curationFixture();
  assert.ok(all.length > 6);
  const victim = all[0];
  const rejected = build({ ...emptyCuration(), snippets: { [victim.id]: { status: "rejected" } } });
  assert.equal(rejected.library.moves.flatMap((m) => m.snippets).some((s) => s.id === victim.id), false);
  assert.equal(rejected.report.rejected.curated, 1);
  const excluded = build({ ...emptyCuration(), rules: [{ type: "exclude-member", clipId: "fake", member: "m2" }] });
  assert.ok(excluded.library.moves.flatMap((m) => m.snippets).every((s) => s.member !== "m2"));
  assert.ok(excluded.report.rejected.curated > 0);
});

test("curation while building: a relabelled snippet lands under its new pose and approved ones are kept first and flagged", () => {
  const { build, all } = curationFixture();
  const pick = all[all.length - 1];
  const { library, report } = build({ ...emptyCuration(), snippets: { [pick.id]: { status: "approved", label: "hands-on-hips" } } });
  const hips = library.moves.find((m) => m.pose === "hands-on-hips")!;
  assert.deepEqual(hips.snippets.map((s) => s.id), [pick.id]);
  assert.equal(hips.snippets[0].approved, true);
  assert.equal(report.approved, 1);
  const tMove = build({ ...emptyCuration(), snippets: { [pick.id]: { status: "approved" } } }).library.moves.find((m) => m.pose === "t")!;
  assert.equal(tMove.snippets[0].id, pick.id, "approved snippets are listed first");
  parseMotionLib(JSON.parse(JSON.stringify(library)));
});

test("curation while building: an approved snippet survives the consensus filter that drops an outlier", () => {
  const same = Array.from({ length: 12 }, () => "t");
  const odd = Array.from({ length: 12 }, () => "high-v");
  const clip = fakeClip(same, {
    members: [
      { id: "m1", poses: same, dx: -400 },
      { id: "m2", poses: same, dx: -130 },
      { id: "m3", poses: same, dx: 130 },
      { id: "m4", poses: odd, dx: 400 },
    ],
  });
  const input = [{ clipId: "fake", analysis: clip }];
  const plain = buildProvisionalLibrary(input, { minQuality: 0.5 });
  assert.ok(!plain.library.moves.some((m) => m.snippets.some((s) => s.member === "m4")));
  const id = "fake:m4:" + clip.audio.beats[3].toFixed(2);
  const kept = buildProvisionalLibrary(input, { minQuality: 0.5, curation: { ...emptyCuration(), snippets: { [id]: { status: "approved" } } } });
  assert.ok(kept.library.moves.some((m) => m.snippets.some((s) => s.id === id)), "approved outlier is kept");
});

test("curation while building: approved snippets are exempt from the per-move cap", () => {
  const same = Array.from({ length: 12 }, () => "t");
  const clip = fakeClip(same, { members: [{ id: "m1", poses: same, dx: -400 }, { id: "m2", poses: same, dx: -130 }, { id: "m3", poses: same, dx: 130 }] });
  const input = [{ clipId: "fake", analysis: clip }];
  const all = buildProvisionalLibrary(input, { minQuality: 0.5, perMove: 100 }).library.moves.flatMap((m) => m.snippets);
  assert.ok(all.length > 6);
  const snippets = Object.fromEntries(all.slice(-4).map((s) => [s.id, { status: "approved" as const }]));
  const capped = buildProvisionalLibrary(input, { minQuality: 0.5, perMove: 2, curation: { ...emptyCuration(), snippets } });
  const kept = new Set(capped.library.moves.flatMap((m) => m.snippets.map((s) => s.id)));
  for (const id of Object.keys(snippets)) assert.ok(kept.has(id), `${id} survives perMove=2`);
  assert.equal(capped.report.approved, 4);
});
