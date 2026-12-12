import assert from 'node:assert/strict'
import test from 'node:test'
import { expandRoutine, formationPositions, type Routine } from '../../shared-domain/src/index.ts'
import {
  compareRoutineReports,
  evaluateRoutine,
  type RoutineCellObservation,
} from '../src/index.ts'

const routine: Routine = {
  title: '평가 테스트 루틴',
  bpm: 120, // 500 ms per beat
  members: ['단원1', '단원2', '단원3', '단원4'],
  bars: [
    {
      section: 'verse',
      motifId: null,
      pattern: 'canon',
      waveDirection: 'left-to-right',
      formation: 'line',
      transitionCounts: 0,
      upper: ['high-v', 't', 'clasp', 'high-v', 't', 'clasp', 'high-v', 'clasp'],
      lower: ['bounce', 'bounce', 'bounce', 'bounce', 'bounce', 'bounce', 'bounce', 'bounce'],
    },
    {
      section: 'chorus',
      motifId: 'M1',
      pattern: 'mirror',
      formation: 'v-shape',
      transitionCounts: 4,
      upper: ['diagonal-left', 't', 'high-v', 'clasp', 'punch-left', 't', 'high-v', 'clasp'],
      lower: ['step-left', 'hold', 'step-right', 'hold', 'bounce', 'bounce', 'bounce', 'bounce'],
    },
    {
      section: 'chorus',
      motifId: 'M1',
      pattern: 'alternating',
      formation: 'two-rows',
      transitionCounts: 2,
      upper: ['diagonal-left', 't', 'high-v', 'clasp', 'punch-left', 't', 'high-v', 'clasp'],
      lower: ['hold', 'hold', 'hold', 'hold', 'hold', 'hold', 'hold', 'hold'],
    },
    {
      section: 'outro',
      motifId: null,
      pattern: 'level',
      formation: 'two-rows',
      transitionCounts: 0,
      upper: ['high-v', 'touchdown', 't', 'clasp', 'high-v', 't', 'clasp', 'high-v'],
      lower: ['hold', 'hold', 'hold', 'hold', 'hold', 'hold', 'hold', 'hold'],
    },
  ],
}

function buildIdealObservations(source: Routine): (RoutineCellObservation | null)[][] {
  const expanded = expandRoutine(source)
  return expanded.cells.map((row) =>
    row.map((cell) => (cell ? { pose: cell.pose, timingOffsetMs: 0, confidence: 0.95 } : null)),
  )
}

test('evaluates unison, mirror, alternating, level, and cross-bar canon tails accurately', () => {
  const obs = buildIdealObservations(routine)
  const report = evaluateRoutine(routine, obs)

  assert.equal(report.summary.poseCompared > 0, true)
  assert.equal(report.summary.poseMatched, report.summary.poseCompared)
  assert.equal(report.summary.timingWithinTolerance, report.summary.timingCompared)
  assert.equal(report.drillCards.length, 0)

  // Consensus mode normalizes mirror & alternating/level subgroups cleanly
  const consensus = evaluateRoutine(routine, obs, { mode: 'consensus' })
  assert.equal(consensus.summary.poseMatched, consensus.summary.poseCompared)
})

test('abstains on occluded, ID-switch, and low-confidence cells without false alarms', () => {
  const obs = buildIdealObservations(routine)
  // Corrupt pose on occluded/low-conf cells; should STILL abstain instead of marking mismatch
  obs[1][8 + 4] = { pose: 'neutral', timingOffsetMs: 320, occluded: true, confidence: 0.9 }
  obs[2][16] = { pose: 'neutral', timingOffsetMs: -240, idSwitchRisk: true, confidence: 0.85 }
  obs[3][24] = { pose: 'neutral', timingOffsetMs: 180, confidence: 0.42 }

  const report = evaluateRoutine(routine, obs, { minConfidence: 0.6 })
  assert.equal(report.summary.abstainedCount, 3)
  assert.equal(report.cells[1][12].pose.status, 'abstained')
  assert.equal(report.cells[1][12].timing.status, 'abstained')
  assert.equal(report.cells[1][12].pose.abstentionReason, '가림(Occlusion)')
  assert.equal(report.cells[2][16].pose.abstentionReason, 'ID 교환 위험')
  assert.match(report.cells[3][24].pose.abstentionReason ?? '', /신뢰도 부족/)
  // Zero false mismatches!
  assert.equal(report.summary.poseMatched, report.summary.poseCompared)
  assert.ok(report.drillCards.some((card) => card.category === 'abstention'))
})

test('decomposes wave timing into order, interval spread, and global music offset', () => {
  // Case A: All members enter +140ms late together -> global shift, order & spacing intact
  const caseA = buildIdealObservations(routine)
  for (let m = 0; m < 4; m++) {
    caseA[m][m] = { ...caseA[m][m], timingOffsetMs: 140 }
  }
  const repA = evaluateRoutine(routine, caseA)
  const waveA = repA.bars[0].waveAnalysis!
  assert.equal(waveA.status, 'global-shift')
  assert.equal(waveA.orderCorrect, true)
  assert.equal(waveA.intervalSpreadMs, 0)
  assert.equal(waveA.globalMusicOffsetMs, 140)
  assert.match(waveA.diagnosis, /전체가 음악 박자보다 140ms 늦게/)

  // Case B: Member 2 enters +300ms late at 120 BPM (500ms/beat) -> order still preserved (1300 < 1500), spacing broken
  const caseB = buildIdealObservations(routine)
  caseB[2][2] = { ...caseB[2][2], timingOffsetMs: 300 }
  const repB = evaluateRoutine(routine, caseB)
  const waveB = repB.bars[0].waveAnalysis!
  assert.equal(waveB.status, 'spacing-drift')
  assert.equal(waveB.orderCorrect, true)
  assert.ok((waveB.intervalSpreadMs ?? 0) > 100)

  // Case C: Member 2 enters before Member 1 -> order inverted!
  const caseC = buildIdealObservations(routine)
  caseC[1][1] = { ...caseC[1][1], timingOffsetMs: 350 } // 500 + 350 = 850ms
  caseC[2][2] = { ...caseC[2][2], timingOffsetMs: -250 } // 1000 - 250 = 750ms < 850ms
  const repC = evaluateRoutine(routine, caseC)
  const waveC = repC.bars[0].waveAnalysis!
  assert.equal(waveC.status, 'order-broken')
  assert.equal(waveC.orderCorrect, false)
  assert.ok(waveC.orderInversions >= 1)
})

test('separates formation arrival accuracy from path safety and honors leader overrides', () => {
  const obs = buildIdealObservations(routine)
  // Intentional pose difference by member 0 at bar 1 count 1 (global index 8)
  obs[0][8] = { pose: 'high-v', timingOffsetMs: 0, confidence: 0.95 }

  // Formation arrival: member 3 out of position (>0.35m) on v-shape bar 1
  const vPositions = formationPositions('v-shape', 4).map((pt) => ({ ...pt }))
  vPositions[3] = { x: vPositions[3].x - 0.3, y: vPositions[3].y } // 1.2m horizontal error

  const withoutOverride = evaluateRoutine(routine, obs, {
    formationObservations: [{ barIndex: 1, observedPositions: vPositions, arrivalOffsetMs: 160 }],
  })
  assert.equal(withoutOverride.cells[0][8].pose.status, 'mismatch')
  assert.equal(withoutOverride.bars[1].formationEval.path.isTooFast, false)
  assert.deepEqual(withoutOverride.bars[1].formationEval.outOfPositionMembers, [3])
  assert.equal(withoutOverride.bars[1].formationEval.arrivalTimingStatus, 'late')

  const withOverride = evaluateRoutine(routine, obs, {
    overrides: [{ barIndex: 1, memberIndex: 0, countInBar: 1, reason: '센터 인트로 솔로 포즈' }],
  })
  assert.equal(withOverride.cells[0][8].pose.status, 'overridden')
  assert.equal(withOverride.summary.overriddenCount, 1)
  assert.equal(withOverride.summary.falseAlarmsPrevented, 1)
  assert.equal(withOverride.summary.poseMatched, withOverride.summary.poseCompared)
})

test('compares two practice attempts to surface resolved, persisting, and newly introduced issues', () => {
  const attempt1 = buildIdealObservations(routine)
  attempt1[0][0] = { pose: 't', timingOffsetMs: 150, confidence: 0.95 } // pose + timing error
  attempt1[1][9] = { pose: 'low-v', timingOffsetMs: 0, confidence: 0.95 } // pose error

  const attempt2 = buildIdealObservations(routine)
  // Fixed member 0 pose and timing, kept member 1 pose error, added member 2 timing error
  attempt2[1][9] = { pose: 'low-v', timingOffsetMs: 0, confidence: 0.95 }
  attempt2[2][10] = { ...attempt2[2][10], timingOffsetMs: -180 }

  const before = evaluateRoutine(routine, attempt1)
  const after = evaluateRoutine(routine, attempt2)
  const diff = compareRoutineReports(before, after)

  assert.equal(diff.resolvedIssues.length, 3)
  assert.deepEqual(
    diff.resolvedIssues.map((issue) => issue.key),
    ['pose:0:0', 'timing:0:0', 'wave:0'],
  )
  assert.equal(diff.persistingIssues.length, 1)
  assert.equal(diff.newlyIntroducedIssues.length, 1)
  assert.ok(diff.poseMatchedDelta >= 1)
  assert.ok(diff.summaryLines[0].includes('교정 완료 3건'))
})

test('evaluates 16-pose mirrored pairs (bow-arrow & k-line) and drill labels cleanly', () => {
  const bentRoutine: Routine = {
    title: '16포즈 미러 점검',
    bpm: 120,
    members: ['좌', '우'],
    bars: [
      {
        section: 'chorus',
        motifId: null,
        pattern: 'mirror',
        formation: 'line',
        transitionCounts: 0,
        upper: ['dagger', 'broken-t', 'bow-arrow-left', 'k-left', 'dagger', 'broken-t', 'bow-arrow-left', 'k-left'],
        lower: Array(8).fill('bounce'),
      },
    ],
  }
  const obs: (RoutineCellObservation | null)[][] = [
    [
      { pose: 'dagger', timingOffsetMs: 0, confidence: 0.95 },
      { pose: 'broken-t', timingOffsetMs: 0, confidence: 0.95 },
      { pose: 'bow-arrow-left', timingOffsetMs: 0, confidence: 0.95 },
      { pose: 'k-left', timingOffsetMs: 0, confidence: 0.95 },
      null, null, null, null,
    ],
    [
      { pose: 'dagger', timingOffsetMs: 0, confidence: 0.95 },
      { pose: 'broken-t', timingOffsetMs: 0, confidence: 0.95 },
      { pose: 'bow-arrow-right', timingOffsetMs: 0, confidence: 0.95 },
      { pose: 't', timingOffsetMs: 0, confidence: 0.95 }, // deliberate mismatch vs k-right
      null, null, null, null,
    ],
  ]
  const report = evaluateRoutine(bentRoutine, obs)
  assert.equal(report.summary.poseCompared, 8)
  assert.equal(report.summary.poseMatched, 7)
  assert.match(report.drillCards[0].detail, /T 자세 → K 오른하이/)
})
