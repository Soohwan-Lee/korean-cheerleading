import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BAR_COUNTS,
  POSE_ARM_ANGLES,
  ROUTINE_POSES,
  expandRoutine,
  parseAudioAnalysis,
  parseCvTrackImport,
} from '../../../packages/shared-domain/src/index.ts';
import { evaluateRoutine } from '../../../packages/kc-eval/src/index.ts';
import { generateRoutine, generateRoutineFromAudio } from '../../../packages/kc-gen/src/index.ts';
import { figureJoints, poseThumbnail } from '../src/figure.ts';
import { plainCoachText } from '../src/labels.ts';
import { buildPracticeDemo, cocoFromJoints } from '../src/practice-demo.ts';
import { SONG_TEMPLATES, TEMPLATE_MEMBERS } from '../src/song-templates.ts';
import { dancerStateAt, frontStageMarkup, topStageMarkup } from '../src/stage.ts';
import { findFrameAt, fitContain, segmentAngleDeg } from '../src/video-overlay.ts';

test('152 BPM song templates follow the requested section layouts and generate 8-bar routines', () => {
  const jil = SONG_TEMPLATES.jilpung;
  const ret = SONG_TEMPLATES.returns;
  assert.deepEqual(parseAudioAnalysis(jil), jil);
  assert.deepEqual(parseAudioAnalysis(ret), ret);
  assert.equal(jil.bpm, 152);
  assert.equal(ret.bpm, 152);
  assert.deepEqual(jil.bars.map((b) => b.section), ['intro', 'pre-chorus', ...Array(6).fill('chorus')]);
  assert.deepEqual(ret.bars.map((b) => b.section), ['intro', 'verse', 'verse', ...Array(5).fill('chorus')]);

  for (const audio of [jil, ret]) {
    const routine = generateRoutineFromAudio(audio, { seed: 'tpl', members: TEMPLATE_MEMBERS });
    assert.equal(routine.bars.length, 8);
    assert.equal(routine.bpm, 152);
    const chorusBars = routine.bars.filter((b) => b.section === 'chorus');
    for (const bar of chorusBars) assert.deepEqual(bar.upper, chorusBars[0].upper, 'chorus moves stay in sync');
  }
});

test('figure joints follow POSE_ARM_ANGLES with bent elbows where the pose bends', () => {
  const td = figureJoints(POSE_ARM_ANGLES.touchdown, 'hold');
  assert.ok(td.wristL.y < td.head.y && td.wristR.y < td.head.y, 'touchdown hands above head');
  const t = figureJoints(POSE_ARM_ANGLES.t, 'hold');
  assert.ok(Math.abs(t.wristL.y - t.shoulderL.y) < 1 && t.wristL.x < t.shoulderL.x - 40);
  const dagger = figureJoints(POSE_ARM_ANGLES.dagger, 'hold');
  const straight = Math.hypot(dagger.wristL.x - dagger.shoulderL.x, dagger.wristL.y - dagger.shoulderL.y);
  assert.ok(straight < 40, 'dagger elbow is bent');
  const jump = figureJoints(POSE_ARM_ANGLES['high-v'], 'jump', 0.5);
  assert.ok(jump.lift > 10 && jump.footL.y < 0, 'jump leaves the floor');
  for (const pose of ROUTINE_POSES) assert.match(poseThumbnail(pose), /^<svg [^>]*viewBox/);
});

test('stage markup renders every member in both views with a snap toward the next hit', () => {
  const routine = generateRoutine({ seed: 's', preset: 'elka-5-front' });
  const expanded = expandRoutine(routine);
  const front = frontStageMarkup(routine, expanded, 3.5);
  const top = topStageMarkup(routine, expanded, 12);
  for (const name of routine.members) {
    assert.ok(front.includes(name) && top.includes(name), `${name} drawn`);
  }
  const fallback = { x: 0, y: 0.5 };
  const onBeat = dancerStateAt(expanded, 0, 2, fallback);
  const target = expanded.cells[0][2]!.pose;
  assert.deepEqual(onBeat.arms, POSE_ARM_ANGLES[target]);
  assert.ok(!/undefined|NaN/.test(front + top));
});

test('practice demo injects pose, occlusion, and timing issues the engine catches', () => {
  const routine = generateRoutine({ seed: 'demo', preset: 'elka-5-front' });
  const demo = buildPracticeDemo(routine);
  const total = routine.bars.length * BAR_COUNTS;
  assert.equal(demo.observations.length, routine.members.length);
  assert.ok(demo.observations.every((row) => row.length === total));
  const report = evaluateRoutine(routine, demo.observations, { formationObservations: demo.formationObservations });
  assert.ok(report.summary.poseCompared > 0);
  assert.ok(report.summary.poseMatched < report.summary.poseCompared);
  assert.ok(report.summary.abstainedCount >= 1);
  assert.ok(report.drillCards.some((c) => c.category === 'pose'));
  assert.ok(report.drillCards.some((c) => c.category === 'abstention'));
  assert.ok(demo.overlayFrames.length > total);
  const dancer = demo.overlayFrames[10].dancers[0];
  assert.equal(dancer.keypoints.length, 17);
  assert.ok(dancer.keypoints.every(([x, y]) => x > 0 && x < 1 && y > 0 && y < 1));

  // The synthetic payload survives the shared CV import contract
  const payload = JSON.stringify({ schema: 'kc-pose-track-v2', members: [], overlayFrames: demo.overlayFrames.slice(0, 3) });
  const imported = parseCvTrackImport(payload, routine.members.length, total);
  assert.equal(imported.overlayFrames?.length, 3);
});

test('overlay helpers: contain-fit, nearest-frame lookup, angle convention, COCO sides', () => {
  assert.deepEqual(fitContain(1920, 1080, 800, 600), { x: 0, y: 75, w: 800, h: 450 });
  const frames = [0, 0.1, 0.2, 0.3].map((t, i) => ({ frameIndex: i, t, dancers: [] }));
  assert.equal(findFrameAt(frames, 0.14)?.frameIndex, 1);
  assert.equal(findFrameAt(frames, 0.16)?.frameIndex, 2);
  assert.equal(findFrameAt(frames, 5), null);
  assert.equal(findFrameAt([], 0), null);
  assert.equal(Math.round(segmentAngleDeg(0, 0, 10, -10)), 45);
  assert.equal(Math.round(segmentAngleDeg(0, 0, -10, 0)), 180);

  const kps = cocoFromJoints(figureJoints(POSE_ARM_ANGLES['punch-left'], 'hold'), 0.5, 0.9, 0.003);
  // COCO right wrist (10) is the viewer-left hand, which punches up in punch-left
  assert.ok(kps[10][1] < kps[0][1] && kps[10][0] < 0.5);
  assert.ok(kps[6][0] < kps[5][0], 'COCO right shoulder sits on viewer left');
});

test('coaching copy is converted to plain Korean units', () => {
  assert.equal(plainCoachText('민지 3카운트(145ms 늦음)'), '민지 3카운트(0.15초 늦음)');
  assert.equal(plainCoachText('가림(Occlusion), ID 교환 위험'), '가림, 사람 바뀜 위험');
});
