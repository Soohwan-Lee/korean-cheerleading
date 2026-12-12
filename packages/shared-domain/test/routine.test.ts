import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FORMATION_TEMPLATES,
  POSE_ARM_ANGLES,
  POSE_KINEMATICS,
  ROUTINE_POSES,
  analyzeFormationTransition,
  assignFormationSlots,
  expandRoutine,
  formationPositions,
  interpolateArmAngles,
  mirrorRoutinePose,
  parseAudioAnalysis,
  parseCvTrackImport,
  parseRoutine,
  parseRoutineSession,
  routineRoleForMember,
  serializeRoutineSession,
  type Routine,
  type RoutineSession,
  type RoutineSessionCellObservation,
} from '../src/index.ts';

const sampleRoutine: Routine = {
  title: 'ELKA 테스트 루틴',
  bpm: 120,
  members: ['지민', '서연', '하은', '민지', '수빈'],
  bars: [
    {
      section: 'verse',
      motifId: null,
      pattern: 'canon',
      waveDirection: 'left-to-right',
      formation: 'line',
      transitionCounts: 0,
      upper: ['high-v', 'high-v', 't', 't', 'diagonal-left', 'diagonal-left', 'clasp', 'clasp'],
      lower: ['bounce', 'bounce', 'bounce', 'bounce', 'march', 'march', 'march', 'march'],
    },
    {
      section: 'chorus',
      motifId: 'M1',
      pattern: 'mirror',
      formation: 'v-shape',
      transitionCounts: 4,
      upper: ['touchdown', 'high-v', 't', 'clasp', 'diagonal-left', 't', 'high-v', 'clasp'],
      lower: ['step-left', 'hold', 'step-right', 'hold', 'v-step', 'v-step', 'jump', 'hold'],
    },
    {
      section: 'chorus',
      motifId: 'M1',
      pattern: 'alternating',
      formation: 'two-rows',
      transitionCounts: 2,
      upper: ['touchdown', 'high-v', 't', 'clasp', 'diagonal-left', 't', 'high-v', 'clasp'],
      lower: ['bounce', 'bounce', 'bounce', 'bounce', 'bounce', 'bounce', 'bounce', 'bounce'],
    },
    {
      section: 'outro',
      motifId: null,
      pattern: 'level',
      formation: 'two-rows',
      transitionCounts: 2,
      upper: ['high-v', 'touchdown', 'punch-left', 'punch-right', 't', 'low-v', 'clasp', 'high-v'],
      lower: ['hold', 'hold', 'hold', 'hold', 'hold', 'hold', 'hold', 'hold'],
    },
  ],
};

test('computes role transforms for unison, mirror, alternating, level, and wave directions', () => {
  const bar = sampleRoutine.bars[0];
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((m) => routineRoleForMember({ ...bar, pattern: 'canon', waveDirection: 'left-to-right' }, m, 5).delay),
    [0, 1, 2, 3, 4],
  );
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((m) => routineRoleForMember({ ...bar, pattern: 'canon', waveDirection: 'right-to-left' }, m, 5).delay),
    [4, 3, 2, 1, 0],
  );
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((m) => routineRoleForMember({ ...bar, pattern: 'canon', waveDirection: 'center-out' }, m, 5).delay),
    [2, 1, 0, 1, 2],
  );

  assert.equal(routineRoleForMember(sampleRoutine.bars[1], 0, 5).mirror, false);
  assert.equal(routineRoleForMember(sampleRoutine.bars[1], 2, 5).mirror, false);
  assert.equal(routineRoleForMember(sampleRoutine.bars[1], 3, 5).mirror, true);

  assert.equal(routineRoleForMember(sampleRoutine.bars[2], 0, 5).alternate, false);
  assert.equal(routineRoleForMember(sampleRoutine.bars[2], 1, 5).alternate, true);

  assert.equal(routineRoleForMember(sampleRoutine.bars[3], 0, 5).level, 'low');
  assert.equal(routineRoleForMember(sampleRoutine.bars[3], 1, 5).level, 'high');
});

test('expands multi-bar routine with cross-bar canon tail continuity and role transforms', () => {
  const expanded = expandRoutine(sampleRoutine);
  assert.equal(expanded.totalCounts, 32);
  assert.ok(expanded.tailCarryCount > 0);

  // Member 4 (index 4) has delay 4 in bar 0 canon -> counts 5..8 of bar 0 carry into counts 1..4 of bar 1
  const member4Bar1Start = expanded.cells[4][8];
  assert.equal(member4Bar1Start?.tailCarry, true);
  assert.equal(member4Bar1Start?.sourceBarIndex, 0);
  assert.equal(member4Bar1Start?.sourceCountInBar, 5);
  assert.equal(member4Bar1Start?.pose, 'diagonal-left');

  // Member 4 joins bar 1 mirror by count 5 of bar 1 (global index 12)
  const member4Bar1Join = expanded.cells[4][12];
  assert.equal(member4Bar1Join?.tailCarry, false);
  assert.equal(member4Bar1Join?.pose, 'diagonal-right'); // mirrored diagonal-left from bar 1 count 5

  // Bar 2 alternating: even index 0 keeps upper[0] = touchdown, odd index 1 alternates to clasp
  assert.equal(expanded.cells[0][16]?.pose, 'touchdown');
  assert.equal(expanded.cells[1][16]?.pose, 'clasp');

  // Bar 3 level on two-rows: front row (0) lowers high-v -> low-v, back row (1) keeps high-v
  assert.equal(expanded.cells[0][24]?.pose, 'low-v');
  assert.equal(expanded.cells[1][24]?.pose, 'high-v');
});

test('generates well-spaced formation positions and detects unsafe transitions', () => {
  for (const template of FORMATION_TEMPLATES) {
    for (const count of [3, 4, 5, 6, 8]) {
      const pts = formationPositions(template, count);
      assert.equal(pts.length, count);
      for (const pt of pts) {
        assert.ok(pt.x >= -1 && pt.x <= 1);
        assert.ok(pt.y >= 0 && pt.y <= 1);
      }
      const selfCheck = analyzeFormationTransition(pts, pts, 2, 120);
      assert.ok(selfCheck.minSeparationM >= 0.55, `${template} N=${count} minSep=${selfCheck.minSeparationM}`);
      assert.equal(selfCheck.hasCollisionRisk, false);
    }
  }

  const from = formationPositions('line', 5);
  const to = formationPositions('diamond', 5);
  const unsafe = analyzeFormationTransition(from, to, 0, 140);
  assert.equal(unsafe.isTooFast, true);

  const safe = analyzeFormationTransition(from, to, 4, 120);
  assert.equal(safe.isTooFast, false);

  // Explicit crossing collision check: swapping outer members directly through center
  const swapA = [{ x: -0.8, y: 0.5 }, { x: 0.8, y: 0.5 }];
  const swapB = [{ x: 0.8, y: 0.5 }, { x: -0.8, y: 0.5 }];
  const crossing = analyzeFormationTransition(swapA, swapB, 4, 120);
  assert.equal(crossing.hasCollisionRisk, true);
  assert.deepEqual(crossing.collisionPairs, [[0, 1]]);
});

test('validates routine boundaries and round-trips v2 routine sessions', () => {
  assert.throws(() => parseRoutine({ ...sampleRoutine, title: '  ' }), TypeError);
  assert.throws(() => parseRoutine({ ...sampleRoutine, bars: [] }), TypeError);
  assert.throws(
    () => parseRoutine({ ...sampleRoutine, bars: [{ ...sampleRoutine.bars[0], transitionCounts: 5 }] }),
    TypeError,
  );

  const observations: (RoutineSessionCellObservation | null)[][] = sampleRoutine.members.map(() =>
    Array.from({ length: 32 }, (_, idx): RoutineSessionCellObservation | null =>
      idx === 0 ? { pose: 'high-v', timingOffsetMs: 40, confidence: 0.92 } : null,
    ),
  );
  observations[1][1] = { pose: 'high-v', occluded: true, confidence: 0.3 };

  const session: RoutineSession = {
    routine: sampleRoutine,
    observations,
    formationObservations: [{ barIndex: 1, arrivalOffsetMs: 85 }],
    overrides: [{ barIndex: 0, memberIndex: 0, countInBar: 3, reason: '리더 시범 의도 변형' }],
  };

  const json = serializeRoutineSession(session);
  const loaded = parseRoutineSession(json);
  assert.deepEqual(loaded, session);

  assert.throws(() => parseRoutineSession('{'), SyntaxError);
  assert.throws(() => parseRoutineSession(JSON.stringify({ version: 1, ...session })), TypeError);
  assert.throws(
    () =>
      parseRoutineSession(
        JSON.stringify({
          version: 2,
          routine: sampleRoutine,
          observations: [[]],
        }),
      ),
    TypeError,
  );
});

test('interpolates arm angles along shortest arc with snap ease-out', () => {
  const start = interpolateArmAngles('t', 'low-v', 0);
  const end = interpolateArmAngles('t', 'low-v', 1);
  const mid = interpolateArmAngles('t', 'low-v', 0.5);

  assert.equal(start.leftUpper, 180);
  assert.equal(end.leftUpper, -135);
  // Shortest arc from 180 to -135 goes through 180..225 without crossing 0
  assert.ok(mid.leftUpper >= 180 && mid.leftUpper <= 225, `Unexpected mid angle: ${mid.leftUpper}`);
  // Snap ease-out reaches >90% of transition by t=0.5 (1 - 0.5^4 = 0.9375)
  assert.ok(mid.leftUpper > 215);
});

test('assignFormationSlots eliminates crossed paths and minimizes total travel distance', () => {
  const from = [
    { x: -0.8, y: 0.5 },
    { x: 0.8, y: 0.5 },
  ];
  const to = [
    { x: 0.8, y: 0.5 },
    { x: -0.8, y: 0.5 },
  ];

  const result = assignFormationSlots(from, to);
  assert.deepEqual(result.assignment, [1, 0]);
  assert.equal(result.crossingPairs, 0);
  assert.equal(result.totalDistanceM, 0);
  assert.equal(result.improvedOverIdentity, true);

  // Diagonal crossing 4-member swap
  const quadFrom = [
    { x: -0.7, y: 0.2 },
    { x: 0.7, y: 0.2 },
    { x: -0.7, y: 0.8 },
    { x: 0.7, y: 0.8 },
  ];
  const quadTo = [
    { x: 0.7, y: 0.8 },
    { x: -0.7, y: 0.8 },
    { x: 0.7, y: 0.2 },
    { x: -0.7, y: 0.2 },
  ];
  const quadResult = assignFormationSlots(quadFrom, quadTo);
  assert.equal(quadResult.crossingPairs, 0);
  assert.equal(quadResult.improvedOverIdentity, true);
});

test('validates kc-audio-analysis-v1 contracts cleanly', () => {
  const valid = {
    schema: 'kc-audio-analysis-v1',
    title: '질풍가도',
    bpm: 152,
    startSeconds: 0.35,
    durationSeconds: 30,
    bars: [
      { barIndex: 0, startSeconds: 0.35, endSeconds: 3.5, section: 'intro', energy: 0.2, onsetDensity: 0.3, motifId: null },
      { barIndex: 1, startSeconds: 3.5, endSeconds: 6.66, section: 'chorus', energy: 0.95, onsetDensity: 0.85, motifId: 'M1' },
    ],
  };
  const parsed = parseAudioAnalysis(valid);
  assert.equal(parsed.bpm, 152);
  assert.equal(parsed.bars[1].motifId, 'M1');
  assert.throws(() => parseAudioAnalysis({ ...valid, schema: 'wrong' }), TypeError);
  assert.throws(
    () =>
      parseAudioAnalysis({
        ...valid,
        bars: [{ ...valid.bars[0], energy: 1.5 }],
      }),
    TypeError,
  );
});

test('imports kc-pose-track-v2 JSON with abstention and ID-switch flags preserved', () => {
  const trackJson = JSON.stringify({
    schema: 'kc-pose-track-v2',
    detector: 'yolo11s-pose',
    diagnostics: { glitchesRepaired: 2, abstainedCells: 1, idSwitchRiskCells: 1 },
    members: [
      {
        trackId: 1,
        label: '좌1',
        counts: [
          { count: 1, pose: 'high-v', confidence: 0.91, occluded: false, idSwitchRisk: false },
          { count: 2, pose: null, confidence: 0.0, occluded: true, idSwitchRisk: true },
        ],
      },
    ],
  });

  const parsed = parseCvTrackImport(trackJson, 3, 16);
  assert.equal(parsed.summary.detector, 'yolo11s-pose');
  assert.equal(parsed.summary.glitchesRepaired, 2);
  assert.equal(parsed.observations[0][0]?.pose, 'high-v');
  assert.equal(parsed.observations[0][1]?.occluded, true);
  assert.equal(parsed.observations[0][1]?.idSwitchRisk, true);
  assert.equal(parsed.observations[2][0], null);
  assert.throws(() => parseCvTrackImport('{}', 3, 16), TypeError);
});

test('supports all 17 articulated poses, mirror symmetry, kinematics metadata, and overlayFrames import', () => {
  assert.equal(ROUTINE_POSES.length, 17);
  for (const pose of ROUTINE_POSES) {
    assert.ok(POSE_ARM_ANGLES[pose]);
    assert.ok(POSE_KINEMATICS[pose].label.length > 0);
  }
  assert.equal(mirrorRoutinePose('bow-arrow-left'), 'bow-arrow-right');
  assert.equal(mirrorRoutinePose('bow-arrow-right'), 'bow-arrow-left');
  assert.equal(mirrorRoutinePose('k-left'), 'k-right');
  assert.equal(mirrorRoutinePose('broken-t'), 'broken-t');
  assert.equal(mirrorRoutinePose('dagger'), 'dagger');
  assert.equal(mirrorRoutinePose('hands-on-hips'), 'hands-on-hips');
  const hips = POSE_ARM_ANGLES['hands-on-hips'];
  // left/right arms are exact mirror images (a -> 180 - a), so the pose is symmetric.
  const wrap = (deg: number) => ((deg + 540) % 360) - 180;
  assert.equal(wrap(180 - hips.leftUpper), wrap(hips.rightUpper));
  assert.equal(wrap(180 - hips.leftForearm), wrap(hips.rightForearm));

  const overlayJson = JSON.stringify({
    schema: 'kc-pose-track-v2',
    detector: 'yolo11s-pose',
    diagnostics: { glitchesRepaired: 1, abstainedCells: 0, idSwitchRiskCells: 0 },
    members: [
      {
        trackId: 1,
        label: '단원1',
        counts: [{ count: 1, pose: 'dagger', confidence: 0.9, occluded: false, idSwitchRisk: false }],
      },
    ],
    overlayFrames: [
      {
        frameIndex: 90,
        t: 3.0,
        dancers: [
          {
            memberIndex: 0,
            trackId: 1,
            label: '단원1',
            bbox: [0.1, 0.2, 0.3, 0.8],
            keypoints: Array.from({ length: 17 }, () => [0.2, 0.4, 0.9]),
            pose: 'dagger',
            occluded: false,
            idSwitchRisk: false,
            confidence: 0.9,
            leftUpperDeg: -110,
            rightUpperDeg: -70,
          },
        ],
      },
    ],
  });
  const imported = parseCvTrackImport(overlayJson, 2, 8);
  assert.equal(imported.observations[0][0]?.pose, 'dagger');
  assert.equal(imported.overlayFrames?.length, 1);
  assert.equal(imported.overlayFrames?.[0].dancers[0].pose, 'dagger');
  assert.equal(imported.overlayFrames?.[0].dancers[0].keypoints.length, 17);
});
