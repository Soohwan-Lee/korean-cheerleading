import assert from "node:assert/strict";
import test from "node:test";
import {
  BAR_COUNTS,
  parseAnalysisV3,
  parseRoutine,
  POSE_ARM_ANGLES,
} from "../../shared-domain/src/index.ts";
import {
  BODY,
  MAX_MEMBERS,
  auditRoutine,
  blockEnergy,
  buildPlayback,
  classifyBlocks,
  countCoord,
  defaultMemberNames,
  exportSongSheet,
  generateSongRoutine,
  regenerateRoutineBar,
  routineToReferenceAnalysis,
  sampleMemberFrame,
  solveSkeleton,
  songBlocks,
  worldSkeleton,
} from "../src/index.ts";

/** 17 blocks at 158 BPM starting 3.48 s in, with the last block cut short like a real clip. */
function fakeAudio(bars = 17, start = 3.48, bpm = 158) {
  const period = 60 / bpm;
  const counts: { t: number; bar: number; count: number }[] = [];
  for (let b = 0; b < bars; b++) {
    for (let c = 1; c <= 8; c++) {
      if (b === bars - 1 && c > 5) continue;
      counts.push({ t: Math.round((start + (b * 8 + c - 1) * period) * 1000) / 1000, bar: b, count: c });
    }
  }
  return { bpm, counts, beats: counts.map((c) => c.t), downbeats: [], countOffset: 0 };
}

const energyCurve = [0.1, 0.2, 0.25, 0.3, 0.45, 0.9, 0.95, 0.9, 0.92, 0.3, 0.25, 0.5, 0.88, 0.9, 0.93, 0.9, 0.3];

test("songBlocks groups the measured grid into 8-count blocks and extrapolates a cut-off last block", () => {
  const audio = fakeAudio();
  const blocks = songBlocks(audio);
  assert.equal(blocks.length, 17);
  assert.equal(blocks[0].counts.length, BAR_COUNTS);
  assert.equal(blocks[0].start, audio.counts[0].t);
  const period = 60 / audio.bpm;
  const local = blocks[16].counts[4] - blocks[16].counts[3];
  assert.ok(Math.abs(blocks[16].counts[7] - (blocks[16].counts[4] + 3 * local)) < 1e-9);
  assert.ok(Math.abs(local - period) < 2e-3);
  for (let i = 1; i < blocks.length; i++) assert.equal(blocks[i - 1].end, blocks[i].start);
});

test("songBlocks skips a leading partial block that does not start on count 1", () => {
  const audio = fakeAudio(4);
  audio.counts = audio.counts.filter((c) => !(c.bar === 0 && c.count < 5));
  const blocks = songBlocks(audio);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].start, audio.counts.find((c) => c.bar === 1 && c.count === 1)!.t);
});

test("classifyBlocks finds choruses, pre-chorus, intro/outro and alternates motifs", () => {
  const labels = classifyBlocks(energyCurve);
  assert.equal(labels[0].section, "intro");
  assert.equal(labels[16].section, "outro");
  assert.deepEqual(labels.slice(5, 9).map((l) => l.section), ["chorus", "chorus", "chorus", "chorus"]);
  assert.deepEqual(labels.slice(5, 9).map((l) => l.motifId), ["M1", "M2", "M1", "M2"]);
  assert.equal(labels[4].section, "pre-chorus");
  assert.equal(labels[12].motifId, "M1");
  assert.equal(classifyBlocks([]).length, 0);
});

test("blockEnergy is the normalised RMS of each block", () => {
  const sr = 100;
  const blocks = [
    { index: 0, counts: [], start: 0, end: 1 },
    { index: 1, counts: [], start: 1, end: 2 },
  ];
  const samples = Array.from({ length: 200 }, (_, i) => (i < 100 ? 0.1 : 0.5));
  assert.deepEqual(blockEnergy(samples, sr, blocks), [0, 1]);
  assert.deepEqual(blockEnergy(new Array(200).fill(0.2), sr, blocks), [0.5, 0.5]);
});

test("generateSongRoutine is deterministic per seed, sits on the real grid and reuses chorus motifs", () => {
  const audio = fakeAudio();
  const members = defaultMemberNames(6);
  const options = { title: "테스트곡", energy: energyCurve, seed: "s1", members };
  const a = generateSongRoutine(audio, options);
  const b = generateSongRoutine(audio, options);
  const c = generateSongRoutine(audio, { ...options, seed: "s2" });
  assert.deepEqual(a.routine, b.routine);
  assert.notDeepEqual(a.routine.bars.map((x) => x.upper), c.routine.bars.map((x) => x.upper));
  assert.equal(a.routine.bars.length, 17);
  assert.equal(a.countTimes.length, 17 * BAR_COUNTS);
  assert.equal(a.countTimes[0], audio.counts[0].t);
  const m1 = a.routine.bars.filter((bar) => bar.motifId === "M1");
  assert.ok(m1.length >= 2);
  for (const bar of m1) assert.deepEqual(bar.upper, m1[0].upper);
  assert.equal(auditRoutine(a.routine).motifConsistent, true);
  assert.ok(new Set(a.routine.bars.map((bar) => bar.formation)).size >= 3);
});

test("high-energy bars draw from high-energy set phrases more than quiet bars", () => {
  const audio = fakeAudio();
  const { routine } = generateSongRoutine(audio, { title: "e", energy: energyCurve, seed: 3, members: defaultMemberNames(5) });
  const energetic = new Set(["high-v", "touchdown", "punch-left", "punch-right", "k-left", "k-right", "t"]);
  const share = (index: number[]) =>
    index.flatMap((i) => routine.bars[i].upper).filter((p) => energetic.has(p)).length / (index.length * BAR_COUNTS);
  assert.ok(share([5, 6, 7, 8]) >= share([1, 2, 3, 9, 10]) - 0.001);
});

test("regenerating one 8-count keeps locked counts and leaves other bars unless the motif is shared", () => {
  const audio = fakeAudio();
  const { routine } = generateSongRoutine(audio, { title: "r", energy: energyCurve, seed: 9, members: defaultMemberNames(8) });
  const next = regenerateRoutineBar(routine, 2, { seed: "again", locks: { upper: [1, 2], lower: true, pattern: true, formation: true } });
  assert.equal(next.bars[2].upper[0], routine.bars[2].upper[0]);
  assert.equal(next.bars[2].upper[1], routine.bars[2].upper[1]);
  assert.deepEqual(next.bars[2].lower, routine.bars[2].lower);
  for (const i of [0, 1, 3, 4, 9, 10, 11]) assert.deepEqual(next.bars[i], routine.bars[i]);
});

test("member count limits are enforced", () => {
  assert.throws(() => defaultMemberNames(3), /인원/);
  assert.throws(() => defaultMemberNames(MAX_MEMBERS + 1), /인원/);
  assert.equal(defaultMemberNames(20).length, 20);
});

function playbackFor(memberCount = 6) {
  const audio = fakeAudio();
  const song = generateSongRoutine(audio, { title: "p", energy: energyCurve, seed: 5, members: defaultMemberNames(memberCount) });
  return { audio, song, model: buildPlayback(song.routine, song.countTimes) };
}

test("arms land on the pose of a count exactly on its beat and hold until the snap of the next", () => {
  const { model } = playbackFor();
  for (const k of [3, 20, 60]) {
    const cell = model.expanded.cells[0][k]!;
    const onBeat = sampleMemberFrame(model, 0, model.countTimes[k] + 0.001);
    const target = POSE_ARM_ANGLES[cell.pose];
    // the settle wobble is below 0.5 deg right after the hit for non-moving holds; allow 6 deg at t+1 ms
    assert.ok(Math.abs(onBeat.body.arms.leftUpper - target.leftUpper) < 6, `count ${k} leftUpper`);
    const beforeSnap = sampleMemberFrame(model, 0, model.countTimes[k] + 0.4 * (model.countTimes[k + 1] - model.countTimes[k]));
    assert.ok(Math.abs(beforeSnap.body.arms.rightUpper - target.rightUpper) < 1e-6, `count ${k} hold`);
  }
});

test("the snap is fast: most of the angle change happens within ~0.17 s before the beat", () => {
  const { model } = playbackFor();
  let checked = 0;
  for (let k = 1; k < 60 && checked < 5; k++) {
    const a = model.expanded.cells[0][k - 1]!.pose;
    const b = model.expanded.cells[0][k]!.pose;
    if (a === b) continue;
    const t = model.countTimes[k];
    const early = sampleMemberFrame(model, 0, t - 0.2).body.arms;
    const mid = sampleMemberFrame(model, 0, t - 0.06).body.arms;
    const end = POSE_ARM_ANGLES[b];
    const startAngles = POSE_ARM_ANGLES[a];
    const gap = (x: number, y: number) => Math.abs(((x - y + 540) % 360) - 180);
    const total = gap(end.leftUpper, startAngles.leftUpper) + gap(end.rightUpper, startAngles.rightUpper);
    if (total < 40) continue;
    const doneEarly = gap(early.leftUpper, startAngles.leftUpper) + gap(early.rightUpper, startAngles.rightUpper);
    const doneMid = gap(mid.leftUpper, startAngles.leftUpper) + gap(mid.rightUpper, startAngles.rightUpper);
    assert.ok(doneEarly < 1e-6, "no motion earlier than the snap window");
    assert.ok(doneMid > 0.6 * total, "most of the move is done 60 ms before the beat");
    checked++;
  }
  assert.ok(checked >= 3);
});

test("skeleton bone lengths stay rigid for every pose and step", () => {
  const { model } = playbackFor();
  const bones: [keyof ReturnType<typeof solveSkeleton>, keyof ReturnType<typeof solveSkeleton>, number][] = [
    ["lShoulder", "lElbow", BODY.upperArm],
    ["lElbow", "lWrist", BODY.foreArm],
    ["rShoulder", "rElbow", BODY.upperArm],
    ["rElbow", "rWrist", BODY.foreArm],
    ["lHip", "lKnee", BODY.thigh],
    ["lKnee", "lAnkle", BODY.shin],
    ["rHip", "rKnee", BODY.thigh],
    ["rKnee", "rAnkle", BODY.shin],
  ];
  for (let t = model.countTimes[0] - 0.4; t < model.countTimes[40]; t += 0.037) {
    for (let m = 0; m < 3; m++) {
      const skeleton = worldSkeleton(sampleMemberFrame(model, m, t));
      for (const [a, b, length] of bones) {
        const d = Math.hypot(...(skeleton[a].map((v, i) => v - skeleton[b][i]) as [number, number, number]));
        assert.ok(Math.abs(d - length) < 2e-3, `${a}-${b} ${d.toFixed(4)} at t=${t.toFixed(2)}`);
      }
      for (const joint of Object.values(skeleton)) assert.ok(joint.every(Number.isFinite));
      assert.ok(skeleton.lAnkle[1] >= BODY.ankle - 1e-9 && skeleton.rAnkle[1] >= BODY.ankle - 1e-9);
    }
  }
});

test("formation moves arrive on the planned count and positions stay on stage", () => {
  const { model } = playbackFor(10);
  const routine = model.routine;
  const bar = routine.bars.findIndex((b, i) => i > 0 && b.transitionCounts > 0);
  assert.ok(bar > 0);
  const n = routine.bars[bar].transitionCounts;
  const start = model.countTimes[bar * BAR_COUNTS];
  const arrive = model.countTimes[bar * BAR_COUNTS + n];
  const before = sampleMemberFrame(model, 4, start - 0.01);
  const mid = sampleMemberFrame(model, 4, (start + arrive) / 2);
  const after = sampleMemberFrame(model, 4, arrive + 0.01);
  assert.ok(Math.hypot(mid.x - before.x, mid.depth - before.depth) > 0.01 || before.x === after.x);
  assert.equal(after.moving, false);
  for (let t = model.countTimes[0]; t < model.countTimes[model.totalCounts - 1]; t += 0.11) {
    for (let m = 0; m < 10; m++) {
      const f = sampleMemberFrame(model, m, t);
      assert.ok(Math.abs(f.x) <= 4 + 1e-9 && f.depth >= 0 && f.depth <= 4);
    }
  }
});

test("countCoord handles pre-roll, interior and the tail", () => {
  const { model } = playbackFor();
  assert.equal(countCoord(model, 0).k, -1);
  const mid = countCoord(model, (model.countTimes[10] + model.countTimes[11]) / 2);
  assert.equal(mid.k, 10);
  assert.ok(Math.abs(mid.frac - 0.5) < 1e-9);
  assert.equal(countCoord(model, 1e6).k, model.totalCounts - 1);
});

test("the reference routine is a valid kc-analysis-v3 document with null judgements", () => {
  const { audio, song } = playbackFor(5);
  const ref = routineToReferenceAnalysis(song.routine, song.countTimes, audio, { title: "ref", fps: 5, seed: 5 });
  const parsed = parseAnalysisV3(JSON.parse(JSON.stringify(ref)));
  assert.equal(parsed.members.length, 5);
  assert.equal(parsed.audio.counts.length, 17 * BAR_COUNTS);
  assert.equal(parsed.judgements.windows.length, 17 * BAR_COUNTS * 2);
  assert.equal(parsed.judgements.windows.every((w) => w.team.total === null), true);
  assert.equal(parsed.pipeline.kind, "reference-routine");
  assert.equal(parsed.frames[0].people[0].kp.length, 17);
  const wrist = parsed.frames[20].people[0].kp[9];
  assert.ok(wrist[0] > 0 && wrist[0] < 1 && wrist[1] > 0 && wrist[1] < 1);
});

test("the song sheet lists real times and every 8-count", () => {
  const { song } = playbackFor(5);
  const md = exportSongSheet(song.routine, song.countTimes, { songTitle: "테스트곡", seed: 5 });
  assert.match(md, /^# /);
  assert.match(md, /3:?\d|0:0\d\.\d/);
  assert.equal((md.match(/^## \d+번째 8카운트/gm) ?? []).length, 17);
  assert.match(md, /시드: 5/);
  parseRoutine(song.routine);
});
