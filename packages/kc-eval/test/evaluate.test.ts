import assert from 'node:assert/strict'
import test from 'node:test'
import type { Bar } from '../../shared-domain/src/index.ts'
import { evaluateObservations } from '../src/index.ts'
import type { Observation } from '../src/index.ts'

const reference: Bar = {
  bpm: 120,
  members: ['A', 'B'],
  pattern: 'mirror',
  upper: ['diagonal-left', 'high-v', 'low-v', 't', 'neutral', 't', 'high-v', 'neutral'],
  lower: ['hold', 'hold', 'hold', 'hold', 'hold', 'hold', 'hold', 'hold'],
}

test('compares the role-specific reference pose and timing independently', () => {
  const report = evaluateObservations([
    [{ pose: 'diagonal-left', timingOffsetMs: -101 }, { pose: 't', timingOffsetMs: 100 }],
    [{ pose: 'diagonal-right', timingOffsetMs: -100 }, { timingOffsetMs: 101 }, { pose: 'low-v' }],
  ], { reference })

  assert.equal(report.mode, 'reference')
  assert.equal(report.pattern, 'mirror')
  assert.deepEqual(report.summary, { poseCompared: 4, poseMatched: 3, timingCompared: 4, timingWithinTolerance: 2 })
  assert.deepEqual(report.feedback.map(({ memberIndex, count, kind }) => [memberIndex, count, kind]), [
    [0, 1, 'timing'], [0, 2, 'pose'], [1, 2, 'timing'],
  ])
  assert.match(report.feedback[0]?.message ?? '', /101ms 빨랐습니다/)
  assert.match(report.feedback[1]?.message ?? '', /하이 V/)
  assert.match(report.feedback[2]?.message ?? '', /101ms 늦었습니다/)
  assert.deepEqual(report.cells[1]?.[0]?.pose, {
    status: 'match', expected: 'diagonal-right', observed: 'diagonal-right', consensus: null,
  })
  assert.deepEqual(report.cells[1]?.[1]?.timing, { status: 'late', offsetMs: 101, targetBeatMs: 500 })
  assert.equal(report.cells[1]?.[1]?.pose.status, 'unavailable')
  assert.equal(report.cells[1]?.[2]?.timing.status, 'unavailable')
  assert.equal(report.cells[1]?.length, 8)
})

test('derives mirror consensus in normalized roles and returns the local pose target', () => {
  const report = evaluateObservations([
    [{ pose: 'diagonal-left' }],
    [{ pose: 'diagonal-left' }],
    [{ pose: 'diagonal-right' }],
    [{ pose: 'diagonal-left' }],
  ], { pattern: 'mirror' })

  assert.deepEqual(report.summary, { poseCompared: 4, poseMatched: 3, timingCompared: 0, timingWithinTolerance: 0 })
  assert.deepEqual(report.cells[3]?.[0]?.pose, {
    status: 'mismatch', expected: 'diagonal-right', observed: 'diagonal-left', consensus: { votes: 3, observations: 4 },
  })
  const message = report.feedback[0]?.message ?? ''
  assert.match(message, /4명 중 3명이 일치/)
  assert.match(message, /오른쪽 대각 자세/)
  assert.match(message, /리더와.*맡은 역할과 의도한 자세를 확인/)
})

test('team agreement can coexist with a mismatch against the choreography', () => {
  const observations = [[{ pose: 'high-v' }], [{ pose: 'high-v' }]] as const
  const consensus = evaluateObservations(observations)
  const comparison = evaluateObservations(observations, { reference: { ...reference, pattern: 'unison' } })

  assert.equal(consensus.summary.poseCompared, 2)
  assert.equal(consensus.summary.poseMatched, 2)
  assert.deepEqual(consensus.feedback, [])
  assert.equal(comparison.summary.poseCompared, 2)
  assert.equal(comparison.summary.poseMatched, 0)
  assert.equal(comparison.feedback.length, 2)
  assert.match(comparison.feedback[0]?.message ?? '', /기준 안무에 맞춰 왼쪽 대각 자세를 연습/)
})

test('aligns canon by source count and preserves the actual count for timing', () => {
  const report = evaluateObservations([
    [{ pose: 'high-v' }, { pose: 'low-v' }],
    [{ pose: 't', timingOffsetMs: 200 }, { pose: 'high-v', timingOffsetMs: 120 }, { pose: 'low-v' }],
    [null, null, { pose: 'neutral' }, { pose: 'low-v' }],
  ], { pattern: 'canon' })

  assert.equal(report.cells[1]?.[0]?.sourceCount, null)
  assert.equal(report.cells[1]?.[0]?.pose.status, 'no-target')
  assert.equal(report.cells[1]?.[0]?.timing.status, 'no-target')
  assert.equal(report.cells[1]?.[1]?.sourceCount, 1)
  assert.equal(report.cells[1]?.[1]?.pose.status, 'match')
  assert.equal(report.cells[2]?.[2]?.pose.expected, 'high-v')
  assert.deepEqual(report.feedback.map(({ memberIndex, count, kind }) => [memberIndex, count, kind]), [
    [1, 2, 'timing'], [2, 3, 'pose'],
  ])

  const referenced = evaluateObservations([[], [{ pose: 't', timingOffsetMs: -250 }, { pose: 'diagonal-left', timingOffsetMs: 0 }]], {
    reference: { ...reference, pattern: 'canon' },
  })
  assert.equal(referenced.cells[1]?.[0]?.timing.status, 'no-target')
  assert.equal(referenced.cells[1]?.[1]?.pose.status, 'match')
  assert.equal(referenced.cells[1]?.[1]?.timing.targetBeatMs, 500)
})

test('leaves ties, pluralities, and single votes unrated and skips unknown observations', () => {
  const unknown = { pose: 'unknown', timingOffsetMs: Number.NaN } as unknown as Observation
  const report = evaluateObservations([
    [{ pose: 'high-v', timingOffsetMs: 30 }, { pose: 'high-v' }, { pose: 'low-v' }, { pose: 't' }],
    [{ pose: 't' }, unknown, { pose: 'low-v' }, { pose: 't' }],
    [null, null, { pose: 'high-v' }],
    [null, null, { pose: 't' }],
    null,
  ], { timingToleranceMs: 25 })

  assert.equal(report.cells[0]?.[0]?.pose.status, 'no-target')
  assert.equal(report.cells[0]?.[0]?.timing.status, 'late')
  assert.deepEqual(report.cells[0]?.[1]?.pose.consensus, { votes: 1, observations: 1 })
  assert.deepEqual(report.cells[1]?.[1]?.pose, {
    status: 'no-target', expected: null, observed: null, consensus: { votes: 1, observations: 1 },
  })
  assert.equal(report.cells[1]?.[1]?.timing.status, 'unavailable')
  assert.equal(report.cells[0]?.[2]?.pose.status, 'no-target')
  assert.equal(report.cells[4]?.[3]?.pose.status, 'unavailable')
  assert.equal(report.cells[4]?.[3]?.pose.expected, 't')
  assert.deepEqual(report.summary, { poseCompared: 2, poseMatched: 2, timingCompared: 1, timingWithinTolerance: 0 })
})

test('rejects mismatched grid dimensions and invalid timing tolerance', () => {
  assert.throws(() => evaluateObservations([[]], { reference }), /reference member count/)
  assert.throws(() => evaluateObservations([Array.from({ length: 9 })]), /eight counts/)
  assert.throws(() => evaluateObservations([], { timingToleranceMs: -1 }), /finite, non-negative/)
  assert.throws(() => evaluateObservations([], { timingToleranceMs: Infinity }), /finite, non-negative/)
})
