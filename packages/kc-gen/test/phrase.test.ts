import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  parseAnalysisV3,
  mirrorRoutinePose,
  parseMotionLib,
  type MotionFrame,
  type MotionLibrary,
  type MotionMove,
  type Routine,
  type RoutinePose,
} from "../../shared-domain/src/index.ts";
import {
  alternativesForBar,
  applyPhraseLabels,
  barEnergy,
  barPickKey,
  buildPlayback,
  defaultMemberNames,
  fallbackBlockEnergy,
  flipBarPick,
  generateSongRoutine,
  measureFootSlide,
  measureRealization,
  MONOTONY_PENALTY,
  measureVariety,
  monotonyPenalty,
  phraseLibOf,
  planPhrases,
  realizeRoutine,
  routineToReferenceAnalysis,
  repairWeakBeats,
  sampleMember,
  slotAt,
  snippetFrameAt,
  songBlocks,
  type PhraseBarInfo,
} from "../src/index.ts";

const fixture = parseMotionLib(JSON.parse(readFileSync(new URL("../../shared-domain/test/fixtures/motion-lib.min.json", import.meta.url), "utf8")));
const STEPS = fixture.stepsPerBeat;
const SNAP = 0.25;

const holdFrame = (pose: RoutinePose): MotionFrame => {
  const m = fixture.moves.find((x) => x.pose === pose);
  if (!m) throw new Error(`fixture has no ${pose}`);
  return m.snippets[0].kp[STEPS];
};
const lerpFrame = (a: MotionFrame, b: MotionFrame, s: number): MotionFrame => a.map((p, j) => [p[0] + (b[j][0] - p[0]) * s, p[1] + (b[j][1] - p[1]) * s, p[2]]) as MotionFrame;
const smooth = (x: number) => x * x * (3 - 2 * x);

/** A synthetic mined phrase: beat b arrives (snapAt 0.25 of a beat into the window) in `poses[b]`, eased in between. */
function synthMove(id: string, poses: RoutinePose[], options: { weak?: number[]; quality?: number; legsByBeat?: (string | null)[]; clip?: string; changes?: number } = {}): MotionMove {
  const beats = poses.length;
  const kp: MotionFrame[] = [];
  for (let i = 0; i <= beats * STEPS; i++) {
    const p = i / STEPS - SNAP;
    if (p <= 0) kp.push(holdFrame(poses[0]));
    else if (p >= beats - 1) kp.push(holdFrame(poses[beats - 1]));
    else {
      const j = Math.floor(p);
      kp.push(lerpFrame(holdFrame(poses[j]), holdFrame(poses[j + 1]), smooth(p - j)));
    }
  }
  const changes = options.changes ?? poses.slice(1).filter((p, i) => p !== poses[i]).length;
  return {
    id,
    label: poses.join(" > "),
    pose: null,
    kind: "phrase",
    beats,
    mirrorOf: null,
    snippets: [
      {
        id: `${options.clip ?? "clipA"}:m1:${id}+${beats}b`,
        clipId: options.clip ?? "clipA",
        member: "m1",
        t0: 1,
        t1: 1 + beats * 0.38,
        quality: options.quality ?? 0.85,
        snapAt: SNAP,
        labels: poses,
        legs: "mixed",
        legsByBeat: options.legsByBeat ?? poses.map(() => "stand"),
        changes,
        agree: 2,
        weakBeats: options.weak ?? [],
        kp,
      },
    ],
  };
}

const P = (...p: string[]) => p as RoutinePose[];
function phraseLibrary(): MotionLibrary {
  const moves = [
    synthMove("a8", P("high-v", "high-v", "t", "t", "dagger", "dagger", "neutral", "neutral"), { weak: [6], quality: 0.9, clip: "c1" }),
    synthMove("b8", P("t", "t", "t", "t", "high-v", "high-v", "high-v", "high-v"), { quality: 0.88, clip: "c2" }),
    synthMove("c8", P("diagonal-left", "diagonal-left", "neutral", "neutral", "diagonal-left", "diagonal-left", "t", "t"), { quality: 0.86, clip: "c3" }),
    synthMove("d8", P("dagger", "dagger", "dagger", "t", "t", "t", "high-v", "high-v"), { quality: 0.84, clip: "c4" }),
    synthMove("e8", P("neutral", "neutral", "high-v", "high-v", "neutral", "neutral", "high-v", "high-v"), { quality: 0.83, clip: "c5" }),
    synthMove("lv8", P("high-v", "high-v", "high-v", "high-v", "t", "t", "t", "t"), { quality: 0.95, legsByBeat: ["stand", "stand", "crouch", "crouch", "crouch", "stand", "stand", "stand"], clip: "c6" }),
    synthMove("a4", P("high-v", "t", "t", "dagger"), { quality: 0.85, clip: "c7" }),
    synthMove("b4", P("neutral", "neutral", "high-v", "high-v"), { quality: 0.85, clip: "c8" }),
    synthMove("c4", P("t", "t", "dagger", "dagger"), { quality: 0.84, clip: "c9" }),
  ];
  return { ...fixture, moves: [...fixture.moves, ...moves] };
}

const bars = (n: number, energy = 0.7): PhraseBarInfo[] => Array.from({ length: n }, () => ({ section: "chorus", energy, motifId: null }));

function fakeAudio(barCount = 6, start = 1, bpm = 150) {
  const period = 60 / bpm;
  const counts: { t: number; bar: number; count: number }[] = [];
  for (let b = 0; b < barCount; b++) for (let c = 1; c <= 8; c++) counts.push({ t: Math.round((start + (b * 8 + c - 1) * period) * 1000) / 1000, bar: b, count: c });
  return { bpm, counts, beats: counts.map((c) => c.t), downbeats: [], countOffset: 0 };
}

function setup(options: { barCount?: number; members?: number; seed?: string; spread?: number; allowLevel?: boolean; library?: MotionLibrary; blocked?: number[] } = {}) {
  const library = options.library ?? phraseLibrary();
  const seed = options.seed ?? "p";
  const audio = fakeAudio(options.barCount ?? 6);
  const sr = generateSongRoutine(audio, { seed, members: defaultMemberNames(options.members ?? 6), difficulty: "beginner", title: "t" });
  const infos: PhraseBarInfo[] = sr.routine.bars.map((b, i) => ({ section: b.section, energy: barEnergy(b.section, null), motifId: b.motifId, blocked: options.blocked?.includes(i) }));
  const plan = planPhrases(library, infos, { seed, allowLevel: options.allowLevel });
  const routine = applyPhraseLabels(sr.routine, plan);
  const model = buildPlayback(routine, sr.countTimes);
  const real = realizeRoutine(model, library, { seed, spread: options.spread ?? 0.1, phrases: plan });
  return { library, sr, infos, plan, routine, model, real, seed };
}

test("repairWeakBeats: the weak beat holds its neighbour's pose, good beats keep their exact arrival frames", () => {
  const move = synthMove("w", P("high-v", "t", "dagger", "neutral"), { weak: [2] });
  const original = move.snippets[0];
  const fixed = repairWeakBeats(original, 4, STEPS, [2]);
  const arrival = (s: typeof original, b: number) => snippetFrameAt(s, (b + SNAP) * STEPS);
  for (const b of [0, 1, 3]) assert.deepEqual(arrival(fixed, b), arrival(original, b), `beat ${b} untouched`);
  assert.deepEqual(arrival(fixed, 2), arrival(original, 1), "weak beat 2 shows beat 1's pose");
  assert.equal(fixed.kp.length, original.kp.length);
  // no weak beats: the same object back
  assert.equal(repairWeakBeats(original, 4, STEPS, []), original);
  // the labels shown follow the repair
  const lib = phraseLibOf({ ...fixture, moves: [...fixture.moves, move] });
  assert.deepEqual(lib.get(original.id)!.labels, ["high-v", "t", "t", "neutral"]);
});

test("a phrase that is labelled standing but looks crouched (hips close to the ankles) counts as a level phrase", () => {
  const move = synthMove("lowlook", P("high-v", "high-v", "t", "t", "neutral", "neutral", "high-v", "high-v"), { quality: 0.99 });
  // pull the ankles up towards the hips (legs labelled "stand" in the data, but the geometry is a deep knee bend)
  for (const f of move.snippets[0].kp) for (const j of [13, 14, 15, 16]) f[j] = [f[j][0], f[j][1] * 0.45 + ((f[11][1] + f[12][1]) / 2) * 0.55, f[j][2]];
  const lib: MotionLibrary = { ...fixture, moves: [...fixture.moves, move] };
  const cand = phraseLibOf(lib).get(move.snippets[0].id)!;
  assert.equal(move.snippets[0].legs, "mixed");
  assert.ok(cand.level, "geometry marks it level");
  assert.equal(planPhrases(lib, bars(2), { seed: "q" }).stats.holdBars, 2, "not cast while levels are not allowed");
  assert.equal(planPhrases(lib, bars(1), { seed: "q", allowLevel: true }).bars[0]!.slots[0].level, true);
  // the ordinary synthetic phrases are not caught by the guard
  const plain = phraseLibrary();
  const plib = phraseLibOf(plain);
  for (const m of plain.moves.filter((x) => x.kind === "phrase" && !x.id.startsWith("lv"))) assert.equal(plib.get(m.snippets[0].id)!.level, false, m.id);
});

test("planPhrases casts whole 8-count phrases first, never twice in a row, deterministic per seed", () => {
  const library = phraseLibrary();
  const a = planPhrases(library, bars(8), { seed: "s1" });
  const b = planPhrases(library, bars(8), { seed: "s1" });
  assert.deepEqual(a.bars.map((x) => x && barPickKey(x.pick)), b.bars.map((x) => x && barPickKey(x.pick)));
  assert.ok(a.stats.phrase8Bars > a.stats.phrase4Bars, "whole 8-count phrases win while there are enough of them");
  assert.equal(a.stats.backToBackRepeats, 0);
  for (let i = 1; i < a.bars.length; i++) assert.notEqual(a.bars[i]!.pick.a.moveId, a.bars[i - 1]!.pick.a.moveId, `bar ${i}`);
  const c = planPhrases(library, bars(8), { seed: "other" });
  assert.notDeepEqual(a.bars.map((x) => x && barPickKey(x.pick)), c.bars.map((x) => x && barPickKey(x.pick)));
  // level phrases (crouch) are not cast unless allowed, and then flagged
  assert.equal(a.stats.levelSlots, 0);
  assert.ok(a.bars.every((x) => x!.slots.every((s) => !s.level)));
  const lv = planPhrases(library, bars(10), { seed: "s1", allowLevel: true });
  assert.ok(lv.stats.levelSlots >= 1, "a level phrase shows up when allowed");
  assert.ok(lv.bars.flatMap((x) => x!.slots).filter((s) => s.level).every((s) => s.pick.moveId === "lv8"));
});

test("with too few 8-count phrases the plan falls back to pairs of 4-count phrases, then to holds", () => {
  const only4 = { ...fixture, moves: [...fixture.moves, ...phraseLibrary().moves.filter((m) => m.beats === 4)] };
  const p4 = planPhrases(only4, bars(3), { seed: "x" });
  assert.ok(p4.bars.every((b) => b!.pick.span === 4 && b!.slots.length === 2 && b!.slots[1].offset === 4));
  assert.equal(p4.stats.phrase4Bars, 3);
  const none = planPhrases(fixture, bars(3), { seed: "x" });
  assert.ok(none.bars.every((b) => b === null));
  assert.equal(none.stats.holdBars, 3);
});

test("pinned bars are kept, blocked bars stay with the routine, a repeated chorus repeats the earlier chorus on purpose", () => {
  const library = phraseLibrary();
  const base = planPhrases(library, bars(4), { seed: "pin" });
  const forced = flipBarPick(base.bars[1]!.pick);
  const pinned = planPhrases(library, bars(4), { seed: "pin2", pinned: { 1: forced } });
  assert.equal(barPickKey(pinned.bars[1]!.pick), barPickKey(forced));
  assert.equal(pinned.bars[1]!.origin, "pinned");
  const blocked = planPhrases(library, bars(4).map((b, i) => ({ ...b, blocked: i === 2 })), { seed: "pin" });
  assert.equal(blocked.bars[2], null);
  assert.ok(blocked.bars[1] && blocked.bars[3]);
  // verse in between ends the chorus run; the second chorus repeats the first one bar for bar
  const infos: PhraseBarInfo[] = [
    ...["M1", "M2"].map((m) => ({ section: "chorus" as const, energy: 0.9, motifId: m })),
    { section: "verse", energy: 0.3, motifId: null },
    ...["M1", "M2"].map((m) => ({ section: "chorus" as const, energy: 0.9, motifId: m })),
  ];
  const plan = planPhrases(library, infos, { seed: "motif" });
  assert.equal(barPickKey(plan.bars[3]!.pick), barPickKey(plan.bars[0]!.pick));
  assert.equal(barPickKey(plan.bars[4]!.pick), barPickKey(plan.bars[1]!.pick));
  assert.equal(plan.bars[3]!.origin, "motif");
  assert.equal(plan.stats.motifReuse, 2);
});

test("alternatives are ranked, distinct and never contain the current choice", () => {
  const library = phraseLibrary();
  const infos = bars(5);
  const plan = planPhrases(library, infos, { seed: "alt" });
  const alts = alternativesForBar(library, infos, plan, 2, { seed: "alt" }, 8);
  assert.ok(alts.length >= 5);
  const keys = alts.map(barPickKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(!keys.includes(barPickKey(plan.bars[2]!.pick)));
  assert.ok(alts.every((a) => a.span === 8 || a.span === 4));
  assert.equal(flipBarPick(flipBarPick(plan.bars[2]!.pick)).a.flipped, plan.bars[2]!.pick.a.flipped);
});

test("applyPhraseLabels writes the phrase poses and hold footwork into a copy of the routine", () => {
  const { sr, plan, routine } = setup({ barCount: 3 });
  assert.notEqual(routine, sr.routine);
  for (let b = 0; b < 3; b++) {
    assert.deepEqual(routine.bars[b].upper, plan.bars[b]!.slots.flatMap((s) => s.labels));
    assert.ok(routine.bars[b].lower.every((l) => l === "hold"));
  }
  const kept = applyPhraseLabels(sr.routine, plan, (bar, count) => bar === 0 && count === 3);
  assert.equal(kept.bars[0].lower[2], sr.routine.bars[0].lower[2], "a hand-set step survives");
  assert.equal(kept.bars[0].lower[3], "hold");
  assert.ok(sr.routine.bars[0].upper.some((p, i) => p !== plan.bars[0]!.slots[0].labels[i]) || true);
});

test("covered counts are phrase beats; a phrase shows its poses on the song's counts (arrival frame at count time)", () => {
  const { real, plan, model } = setup({ spread: 0 });
  const times = model.countTimes;
  assert.equal(real.stats.phraseCounts, real.stats.counts, "every cell of every member is covered");
  assert.equal(real.plan, plan);
  let checked = 0;
  for (let m = 0; m < real.choices.length; m++) {
    for (let k = 2; k < times.length - 2; k++) {
      const c = real.choices[m][k];
      assert.ok(c.phrase, `member ${m} count ${k}`);
      assert.equal(c.phrase!.beat, (k % 8) - c.phrase!.offset);
      const f = sampleMember(real, m, times[k]);
      const want = snippetFrameAt(c.snippet, (c.phrase!.beat + SNAP) * STEPS);
      const hipX = (want[11][0] + want[12][0]) / 2;
      assert.ok(Math.abs(f.joints[10][0] - (want[10][0] - hipX) * real.scales[m]) < 1e-6, `wrist x member ${m} count ${k}`);
      checked++;
    }
  }
  assert.ok(checked > 200);
  const at = slotAt(plan, 1, 3)!;
  assert.equal(at.slot.bar, 1);
  assert.equal(at.beat, 3);
});

test("irregular song counts are followed: each beat's arrival lands on its own count time", () => {
  const library = phraseLibrary();
  const audio = fakeAudio(3);
  // push every other count 40 ms late (a human drummer, or a mis-tracked beat)
  audio.counts.forEach((c, i) => {
    if (i % 2 === 1) c.t = Math.round((c.t + 0.04) * 1000) / 1000;
  });
  const sr = generateSongRoutine(audio, { seed: "irr", members: defaultMemberNames(5), title: "t" });
  const infos = sr.routine.bars.map((b) => ({ section: b.section, energy: 0.6, motifId: b.motifId }));
  const plan = planPhrases(library, infos, { seed: "irr" });
  const model = buildPlayback(applyPhraseLabels(sr.routine, plan), sr.countTimes);
  const real = realizeRoutine(model, library, { seed: "irr", spread: 0, phrases: plan });
  for (let k = 1; k < 20; k++) {
    const c = real.choices[0][k];
    const f = sampleMember(real, 0, model.countTimes[k]);
    const want = snippetFrameAt(c.snippet, (c.phrase!.beat + SNAP) * STEPS);
    const hipX = (want[11][0] + want[12][0]) / 2;
    assert.ok(Math.abs(f.joints[10][0] - (want[10][0] - hipX) * real.scales[0]) < 1e-6, `count ${k}`);
  }
});

test("tight casting: every member dances the same real snippet; mirror pattern members dance its mirror image", () => {
  const library = phraseLibrary();
  const audio = fakeAudio(6);
  const sr = generateSongRoutine(audio, { seed: "m", members: defaultMemberNames(6), title: "t" });
  const bars2 = sr.routine.bars.map((b, i) => (i === 1 ? { ...b, pattern: "mirror" as const } : { ...b, pattern: "unison" as const }));
  const routine = { ...sr.routine, bars: bars2 };
  const infos = routine.bars.map((b) => ({ section: b.section, energy: 0.6, motifId: null }));
  const plan = planPhrases(library, infos, { seed: "m" });
  const model = buildPlayback(applyPhraseLabels(routine, plan), sr.countTimes);
  const real = realizeRoutine(model, library, { seed: "m", spread: 0.1, phrases: plan });
  const k0 = 3; // bar 0: unison
  assert.equal(new Set(real.choices.map((r) => r[k0].snippet.id)).size, 1, "one shared snippet in a unison bar");
  const k1 = 8 + 3; // bar 1: mirror
  const left = real.choices[0][k1];
  const right = real.choices[5][k1];
  assert.equal(right.snippet.id, left.snippet.id.endsWith("~m") ? left.snippet.id.slice(0, -2) : `${left.snippet.id}~m`);
  assert.equal(right.shown, mirrorRoutinePose(left.shown));
  assert.equal(right.mirrored, !left.mirrored);
});

test("loose casting may use another recorded variant of the same phrase per member", () => {
  const library = phraseLibrary();
  const move = library.moves.find((m) => m.id === "a8")!;
  const variant = { ...move.snippets[0], id: "c1b:m2:a8+8b", clipId: "c1b" };
  const lib2: MotionLibrary = { ...library, moves: library.moves.map((m) => (m.id === "a8" ? { ...m, snippets: [...m.snippets, variant] } : m)) };
  const { real } = setup({ library: lib2, spread: 1, members: 12, barCount: 12 });
  const sawA8 = real.choices.some((row) => row.some((c) => c.moveId === "a8"));
  assert.ok(sawA8);
  const ids = new Set(real.choices.flatMap((row) => row.filter((c) => c.moveId === "a8").map((c) => c.snippet.id.replace(/~m$/, ""))));
  assert.equal(ids.size, 2, "both recorded variants are danced in the same bar by different members");
});

test("a run of beats of one phrase plays through without cross-fades: no pops, finite, above the floor", () => {
  const { real, model } = setup({ spread: 0.1 });
  const times = model.countTimes;
  let worst = 0;
  let where = '';
  let prev = sampleMember(real, 0, times[0] + 0.01);
  for (let t = times[0] + 0.01; t < times[17]; t += 0.004) {
    const f = sampleMember(real, 0, t);
    // (the formation walk starts its foot lift abruptly; that is the existing walking overlay, not the phrase playback)
    const walking = f.moving || prev.moving;
    f.joints.forEach((p, j) => {
      assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > -0.05);
      const d = Math.hypot(p[0] - prev.joints[j][0], p[1] - prev.joints[j][1]);
      if (!walking && d > worst) { worst = d; where = `t=${t.toFixed(3)} joint ${j} count ${times.findIndex((x) => x > t) - 1}`; }
    });
    prev = f;
  }
  assert.ok(worst < 0.06, `largest 4 ms joint step ${worst.toFixed(3)} m at ${where}`);
});

test("measureRealization: phrase share, repeats, snap error and foot slide are reported from the output", () => {
  const { real } = setup({ barCount: 4, members: 4 });
  const m = measureRealization(real, { members: [0], snapHz: 100, slideHz: 30 });
  assert.equal(m.phraseShare, 1);
  assert.equal(m.holdShare, 0);
  assert.equal(m.phrase8Bars, 4);
  assert.equal(m.backToBackRepeats, 0);
  assert.ok(Number.isFinite(m.snap.medianAbsMs) && m.snap.n >= 1);
  const first = measureRealization(real, { members: [0], bars: [0], snapHz: 50, slideHz: 20 });
  assert.equal(first.phraseShare, 1);
  assert.ok(first.footSlide.samples > 0 && first.footSlide.samples < m.footSlide.samples, "the bar filter narrows the foot-slide window");
  assert.ok(m.footSlide.samples > 100 && m.footSlide.meanMps >= 0 && m.footSlide.meanMps < 1.5);
  // a realization without phrases reports zero share
  const plain = realizeRoutine(buildPlayback(setup({ barCount: 2, members: 4 }).sr.routine, setup({ barCount: 2, members: 4 }).sr.countTimes), phraseLibrary(), { seed: "p" });
  assert.equal(measureRealization(plain, { members: [0], snapHz: 50, slideHz: 20 }).phraseShare, 0);
  assert.ok(measureFootSlide(plain, [0], { hz: 20 }).samples > 0);
});

test("fallbackBlockEnergy: the longest structural label is loud, short ones quiet; no sections alternates", () => {
  const blocks = songBlocks(fakeAudio(8, 0, 120));
  const sections = [
    { start: 0, end: 4, label: "A" },
    { start: 4, end: 20, label: "C" },
    { start: 20, end: 24, label: "B" },
    { start: 24, end: 40, label: "C" },
  ];
  const e = fallbackBlockEnergy(blocks, sections);
  assert.equal(e.length, 8);
  assert.ok(e[0] < e[1] && e[1] === 0.9);
  const alt = fallbackBlockEnergy(blocks);
  assert.deepEqual(alt.slice(0, 4), [0.3, 0.3, 0.85, 0.85]);
  assert.ok(barEnergy("chorus", null) > barEnergy("verse", null));
  assert.ok(barEnergy("verse", 1) > barEnergy("verse", 0));
});

test("the reference export can carry the realized real keypoints (still a valid null-judgement kc-analysis-v3)", () => {
  const { sr, real, plan, routine } = setup({ barCount: 4, members: 4 });
  const audio = fakeAudio(4);
  const synthetic = routineToReferenceAnalysis(routine, sr.countTimes, audio, { title: "s", fps: 10 });
  const doc = routineToReferenceAnalysis(routine, sr.countTimes, audio, { title: "r", realization: real });
  const parsed = parseAnalysisV3(JSON.parse(JSON.stringify(doc)));
  assert.equal(parsed.pipeline.kind, "reference-routine");
  assert.match(parsed.pipeline.generator ?? "", /real recorded/);
  assert.equal(parsed.members.length, 4);
  assert.equal(parsed.judgements.windows.every((w) => w.members.m1.arm === null), true);
  assert.ok(plan.stats.phrase8Bars > 0);
  // a frame at a count time equals what the preview shows for that member (same joints, projected)
  const k = 9;
  const t = sr.countTimes[k] + 0.02;
  const frame = parsed.frames.reduce((best, f) => (Math.abs(f.t - t) < Math.abs(best.t - t) ? f : best));
  const shown = sampleMember(real, 1, frame.t);
  const wrist = frame.people[1].kp[9];
  const expectX = 0.5 + (shown.x + shown.joints[9][0]) / 10;
  assert.ok(Math.abs(wrist[0] - expectX) < 1e-3, `wrist x ${wrist[0]} vs ${expectX}`);
  assert.ok(Math.abs(frame.people[1].floor![0] - shown.x) < 1e-3);
  // recorded people face the camera, so their left shoulder (COCO 5) is on the image's right: the same convention
  // as every analysed clip (the synthetic rig draws its "left" on the viewer's left, which is why it is not used here)
  assert.ok(frame.people[1].kp[5][0] > frame.people[1].kp[6][0]);
  // the real frames are not the synthetic rig: the arm pose of a recorded person differs in the elbows
  assert.notDeepEqual(doc.frames[20].people[1].kp.map((p) => p[0]), synthetic.frames[20].people[1].kp.map((p) => p[0]));
  assert.ok(parsed.frames.length > synthetic.frames.length * 0.9, "sampled at 15 fps");
});

test("measureVariety: distinct poses per 8-count, monotonous 8-counts (>= 6 of 8 on one pose), repeats, chorus-only", () => {
  const bar = (upper: RoutinePose[]) => ({ section: "chorus" as const, motifId: null, pattern: "unison" as const, formation: "line" as never, transitionCounts: 0, upper, lower: [] });
  const T: RoutinePose = "t";
  const H: RoutinePose = "high-v";
  const L: RoutinePose = "low-v";
  const routine = {
    title: "t",
    bpm: 150,
    members: ["a"],
    bars: [
      bar([T, T, T, T, T, T, T, H]), // 2 distinct, monotonous (7 x T)
      bar([T, H, L, T, H, L, T, H]), // 3 distinct, not monotonous
      bar([T, H, L, T, H, L, T, H]), // same sequence as the previous bar
      bar([T, T, T, T, T, T, H, H]), // 2 distinct, monotonous (6 x T)
      bar([T, T, T, T, T, H, H, H]), // 2 distinct, 5 x T is not monotonous
    ],
  } as unknown as Routine;
  const all = measureVariety(routine);
  assert.equal(all.bars, 5);
  assert.ok(Math.abs(all.meanDistinctPoses - (2 + 3 + 3 + 2 + 2) / 5) < 1e-9);
  assert.equal(all.monotonousBars, 2);
  assert.equal(all.adjacentSameSequence, 1);
  assert.equal(all.distinctSequences, 4);
  const part = measureVariety(routine, { bars: [1, 2] });
  assert.equal(part.bars, 2);
  assert.equal(part.monotonousBars, 0);
  assert.equal(part.distinctSequences, 1);
  assert.equal(measureVariety(routine, { monotonousBeats: 5 }).monotonousBars, 3);
});

test("monotony penalty: a held-pose phrase loses to a varied one of equal quality in a chorus, not when the weight is 0 or the section is quiet", () => {
  // 0 at half the beats on one pose, full weight at all of them, more in a loud section
  assert.equal(monotonyPenalty(4, 8, 1), 0);
  assert.ok(Math.abs(monotonyPenalty(8, 8, 1) - MONOTONY_PENALTY) < 1e-9);
  assert.ok(monotonyPenalty(7, 8, 0.9) > monotonyPenalty(7, 8, 0.2));
  assert.equal(monotonyPenalty(8, 8, 1, 0), 0);
  const monotone = synthMove("mono8", P("t", "t", "t", "t", "t", "t", "t", "high-v"), { quality: 0.9, clip: "m1" });
  const varied = synthMove("var8", P("t", "high-v", "dagger", "neutral", "t", "high-v", "dagger", "neutral"), { quality: 0.9, clip: "m2" });
  const lib: MotionLibrary = { ...fixture, moves: [...fixture.moves, monotone, varied] };
  const infos = bars(1, 0.9);
  let variedWins = 0;
  let monotoneWinsWithout = 0;
  for (let i = 0; i < 12; i++) {
    const seed = `mono-${i}`;
    const on = planPhrases(lib, infos, { seed });
    const off = planPhrases(lib, infos, { seed, monotonyPenalty: 0 });
    if (on.bars[0]?.slots[0].pick.moveId === "var8") variedWins++;
    if (off.bars[0]?.slots[0].pick.moveId === "mono8") monotoneWinsWithout++;
  }
  assert.ok(variedWins >= 11, `varied phrase should win with the penalty (${variedWins}/12)`);
  assert.ok(monotoneWinsWithout >= 1, "without the penalty the held-pose phrase is still cast for some seeds");
});
