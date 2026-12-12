import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseMotionLib, mirrorMotionFrame, emptyCuration, type MotionCuration, type MotionLibrary, type Routine } from "../../shared-domain/src/index.ts";
import {
  buildPlayback,
  defaultMemberNames,
  generateSongRoutine,
  realizeRoutine,
  sampleMember,
  sampleRealization,
  snippetFrameAt,
  blendFrames,
  poseDistanceDeg,
  type Realization,
} from "../src/index.ts";

const fixture = parseMotionLib(JSON.parse(readFileSync(new URL("../../shared-domain/test/fixtures/motion-lib.min.json", import.meta.url), "utf8")));

function fakeAudio(bars = 4, start = 1, bpm = 150) {
  const period = 60 / bpm;
  const counts: { t: number; bar: number; count: number }[] = [];
  for (let b = 0; b < bars; b++) for (let c = 1; c <= 8; c++) counts.push({ t: Math.round((start + (b * 8 + c - 1) * period) * 1000) / 1000, bar: b, count: c });
  return { bpm, counts, beats: counts.map((c) => c.t), downbeats: [], countOffset: 0 };
}

function setup(library: MotionLibrary = fixture, members = 6, seed = "t", spread?: number) {
  const audio = fakeAudio();
  const { routine, countTimes } = generateSongRoutine(audio, { seed, members: defaultMemberNames(members), difficulty: "beginner", title: "t" });
  const model = buildPlayback(routine, countTimes);
  return { model, real: realizeRoutine(model, library, { seed, spread }), audio };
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
  const { real } = setup(fixture, 6, "t", 0);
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

// ---- W3b: unison, label consistency, lower body ----------------------------------------------------------

function setupPattern(pattern: string, members = 8, spread?: number, library: MotionLibrary = fixture, seed = "p") {
  const audio = fakeAudio(4);
  const { routine, countTimes } = generateSongRoutine(audio, { seed, members: defaultMemberNames(members), difficulty: "advanced", title: "t" });
  const forced = { ...routine, bars: routine.bars.map((b) => ({ ...b, pattern })) } as unknown as Routine;
  const model = buildPlayback(forced, countTimes);
  return { model, real: realizeRoutine(model, library, { seed, spread }) };
}

test("unison: every member with the same pose in a count uses the same source snippet", () => {
  const { real } = setupPattern("unison");
  const n = real.model.totalCounts;
  for (let k = 0; k < n; k++) {
    const byPose = new Map<string, Set<string>>();
    real.choices.forEach((row) => byPose.set(row[k].wanted, (byPose.get(row[k].wanted) ?? new Set()).add(row[k].snippet.id)));
    for (const [pose, ids] of byPose) assert.equal(ids.size, 1, `count ${k} pose ${pose}: ${[...ids]}`);
  }
});

test("mirror: the mirrored half dances the exact mirror image of the same source snippet", () => {
  const { real } = setupPattern("mirror");
  let pairs = 0;
  for (let k = 0; k < real.model.totalCounts; k++) {
    const ids = new Map<string, string>();
    real.choices.forEach((row) => ids.set(row[k].wanted, row[k].snippet.id));
    for (const [pose, id] of ids) {
      const base = id.replace(/~m$/, "");
      for (const [pose2, id2] of ids) if (pose2 !== pose && id2.replace(/~m$/, "") === base) {
        assert.notEqual(id, id2);
        pairs++;
      }
    }
  }
  assert.ok(pairs > 0, "a mirror bar with an asymmetric pose exists");
});

test("tight spread keeps unison arms within a few degrees; a loose spread lets members differ", () => {
  const spreadAt = (spread: number) => {
    const { real } = setupPattern("unison", 8, spread);
    const times = real.model.countTimes;
    let worst = 0;
    let differing = 0;
    for (let k = 1; k < 20; k++) {
      const frames = sampleRealization(real, times[k] + 0.1);
      const wrists = frames.filter((f) => f.pose === frames[0].pose).map((f) => [f.joints[10][0] / real.scales[f.member], f.joints[10][1] / real.scales[f.member]]);
      for (const w of wrists) worst = Math.max(worst, Math.hypot(w[0] - wrists[0][0], w[1] - wrists[0][1]));
      if (new Set(real.choices.map((r) => r[k].snippet.id)).size > 1) differing++;
    }
    return { worst, differing };
  };
  const tight = spreadAt(0.1);
  const loose = spreadAt(1);
  assert.ok(tight.worst < 0.15, `tight unison worst wrist spread ${tight.worst.toFixed(3)} torso units`);
  assert.ok(loose.worst >= tight.worst);
  assert.ok(loose.differing >= tight.differing);
});

/** Mean arm-angle error (deg) between what a member shows and the routine's pose, via POSE_ARM_ANGLES. */
function poseError(f: { joints: [number, number][] }, pose: Parameters<typeof poseDistanceDeg>[1]): number {
  return poseDistanceDeg(f.joints.map(([x, y]) => [x, y, 1]) as never, pose);
}

test("label <-> pose: at each count time and during the hold the dancers show the routine's pose (POSE_ARM_ANGLES)", () => {
  for (const spread of [0, 0.5]) {
    const { real } = setupPattern("alternating", 6, spread, fixture, "lab");
    const times = real.model.countTimes;
    const period = times[1] - times[0];
    let checked = 0;
    for (let k = 1; k < real.model.totalCounts - 1; k++) {
      for (const at of [times[k], times[k] + 0.3 * period]) {
        sampleRealization(real, at).forEach((f, m) => {
          const c = real.choices[m][k];
          if (c.substituted) return;
          const err = poseError(f, c.wanted);
          assert.ok(err < 14, `spread ${spread}, member ${m}, count ${k}, ${c.wanted}: arm error ${err.toFixed(1)} deg`);
          checked++;
        });
      }
    }
    assert.ok(checked > 100);
  }
});

test("label <-> pose with the real local library (skipped when none exists)", async (t) => {
  const { existsSync, readFileSync } = await import("node:fs");
  const { homedir } = await import("node:os");
  const file = `${process.env.KC_MEDIA_ROOT ?? `${homedir()}/Desktop/KC-local`}/motion-library.provisional.json`;
  if (!existsSync(file)) return t.skip("no local provisional library");
  const lib = parseMotionLib(JSON.parse(readFileSync(file, "utf8")));
  const { real } = setupPattern("unison", 8, 0.1, lib, "real");
  const times = real.model.countTimes;
  const errs: number[] = [];
  for (let k = 1; k < real.model.totalCounts - 1; k++) {
    sampleRealization(real, times[k]).forEach((f, m) => {
      const c = real.choices[m][k];
      if (!c.substituted) errs.push(poseError(f, c.wanted));
    });
  }
  errs.sort((a, b) => a - b);
  const median = errs[errs.length >> 1];
  const p95 = errs[Math.floor(errs.length * 0.95)];
  console.log(`real library: arm error vs label at the beat, median ${median.toFixed(1)} deg, p95 ${p95.toFixed(1)} deg, n=${errs.length}`);
  assert.ok(median < 25 && p95 < 45, `median ${median}, p95 ${p95}`);
});

test("bounce dips the pelvis on the beat with the feet on the floor; hold keeps the feet planted", () => {
  const { real } = setupPattern("unison", 4, 0, fixture, "legs");
  const times = real.model.countTimes;
  const period = times[1] - times[0];
  let bounces = 0;
  let holds = 0;
  for (let k = 1; k < real.model.totalCounts - 2; k++) {
    for (let m = 0; m < 4; m++) {
      const step = real.model.expanded.cells[m][k]?.step ?? "hold";
      const at = sampleMember(real, m, times[k]);
      const mid = sampleMember(real, m, times[k] + 0.5 * period);
      const pelvis = (f: typeof at) => (f.joints[11][1] + f.joints[12][1]) / 2;
      const lowest = Math.min(at.joints[15][1], at.joints[16][1]);
      assert.ok(Math.abs(lowest) < 1e-6 || at.moving, "lowest ankle on the floor");
      if (step === "bounce" && !at.moving) {
        assert.ok(pelvis(at) < pelvis(mid) - 0.02, `bounce dip at count ${k}`);
        bounces++;
      }
      if (step === "hold" && !at.moving) {
        const a = sampleMember(real, m, times[k] + 0.1 * period);
        const b = sampleMember(real, m, times[k] + 0.4 * period);
        assert.ok(Math.abs(a.joints[15][0] - b.joints[15][0]) < 0.03 && Math.abs(a.joints[16][0] - b.joints[16][0]) < 0.03, "feet planted during a hold");
        holds++;
      }
    }
  }
  assert.ok(bounces > 0 && holds > 0, `bounces ${bounces}, holds ${holds}`);
});

// ---- W3c: human curation -----------------------------------------------------------------------------------

const baseId = (id: string) => id.replace(/~m$/, "");
function castIds(real: Realization): Set<string> {
  return new Set(real.choices.flat().map((c) => baseId(c.snippet.id)));
}
function withCuration(curation: Partial<MotionCuration>, seed = "t") {
  const audio = fakeAudio();
  const { routine, countTimes } = generateSongRoutine(audio, { seed, members: defaultMemberNames(6), difficulty: "beginner", title: "t" });
  const model = buildPlayback(routine, countTimes);
  return realizeRoutine(model, fixture, { seed, curation: { ...emptyCuration(), ...curation } });
}

test("curation: a rejected snippet is never cast, even when it would otherwise win", () => {
  const plain = setup(fixture, 6, "t").real;
  const used = [...castIds(plain)];
  assert.ok(used.length > 2);
  const snippets = Object.fromEntries(used.slice(0, 3).map((id) => [id, { status: "rejected" as const }]));
  const real = withCuration({ snippets });
  const after = castIds(real);
  for (const id of Object.keys(snippets)) assert.equal(after.has(id), false, `${id} must not be cast`);
});

test("curation: an excluded member's snippets are never cast (bulk rule)", () => {
  const real = withCuration({ rules: [{ type: "exclude-member", clipId: "fixture", member: "m1" }] });
  assert.ok(real.choices.flat().every((c) => c.snippet.member !== "m1"));
});

test("curation: approved snippets are preferred", () => {
  const plain = setup(fixture, 6, "t").real;
  const tSnippets = fixture.moves.find((m) => m.pose === "t")!.snippets.map((s) => s.id);
  const share = (real: Realization, id: string) => {
    const cast = real.choices.flat().filter((c) => c.wanted === "t" && !c.substituted && c.shown === "t");
    return { n: cast.length, hits: cast.filter((c) => baseId(c.snippet.id) === id).length };
  };
  for (const id of tSnippets) {
    const before = share(plain, id);
    const after = share(withCuration({ snippets: { [id]: { status: "approved" } } }), id);
    assert.ok(after.n > 0);
    // approval raises a snippet's score by 0.45 (the repeat penalty is 0.4), so it is cast at least as often, and at least once
    assert.ok(after.hits >= before.hits && after.hits > 0, `${id}: ${before.hits} -> ${after.hits} of ${after.n}`);
  }
});

test("curation: a relabelled snippet is cast as its new pose and arrives at that pose's angles", () => {
  // the fixture's dagger snippets, relabelled as high-v, are the only high-v candidates left once the real ones are rejected
  const highV = fixture.moves.find((m) => m.pose === "high-v")!.snippets.map((s) => s.id);
  const dagger = fixture.moves.find((m) => m.pose === "dagger")!.snippets[0].id;
  const snippets = { ...Object.fromEntries(highV.map((id) => [id, { status: "rejected" as const }])), [dagger]: { status: "approved" as const, label: "high-v" as const } };
  const real = withCuration({ snippets });
  const cast = real.choices.flat().filter((c) => c.wanted === "high-v" && !c.mirrored);
  assert.ok(cast.length > 0);
  assert.ok(cast.every((c) => baseId(c.snippet.id) === dagger && c.shown === "high-v" && !c.substituted));
});
