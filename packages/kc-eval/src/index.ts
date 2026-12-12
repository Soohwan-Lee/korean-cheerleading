import {
  BAR_COUNTS,
  PATTERNS,
  POSES,
  expandBar,
  mirrorPose,
  roleForMember,
} from '../../shared-domain/src/index.ts'
import type { Bar, Pattern, Pose } from '../../shared-domain/src/index.ts'

export type Observation = {
  pose?: Pose | null
  timingOffsetMs?: number | null
}

type ObservationRow = readonly (Observation | null | undefined)[]
export type ObservationGrid = readonly (ObservationRow | null | undefined)[]

export type EvaluationOptions = {
  reference?: Bar
  pattern?: Pattern
  timingToleranceMs?: number
}

type PoseEvidence = {
  status: 'match' | 'mismatch' | 'unavailable' | 'no-target'
  observed: Pose | null
  expected: Pose | null
  consensus: { votes: number; observations: number } | null
}

type TimingEvidence = {
  status: 'within' | 'early' | 'late' | 'unavailable' | 'no-target'
  offsetMs: number | null
  targetBeatMs: number | null
}

export type CellEvaluation = {
  count: number
  sourceCount: number | null
  pose: PoseEvidence
  timing: TimingEvidence
}

export type Feedback = {
  memberIndex: number
  count: number
  kind: 'pose' | 'timing'
  message: string
}

export type EvaluationReport = {
  mode: 'reference' | 'consensus'
  pattern: Pattern
  timingToleranceMs: number
  cells: CellEvaluation[][]
  feedback: Feedback[]
  summary: {
    poseCompared: number
    poseMatched: number
    timingCompared: number
    timingWithinTolerance: number
  }
}

const POSE_LABELS: Record<Pose, string> = {
  neutral: '기본 자세',
  'high-v': '하이 V',
  'low-v': '로우 V',
  t: 'T 자세',
  'diagonal-left': '왼쪽 대각 자세',
  'diagonal-right': '오른쪽 대각 자세',
}

type Consensus = { pose: Pose | null; votes: number; observations: number }

function observedPose(observation: Observation | null | undefined): Pose | null {
  const pose = observation?.pose
  return pose != null && POSES.includes(pose) ? pose : null
}

function observedOffset(observation: Observation | null | undefined): number | null {
  const offset = observation?.timingOffsetMs
  return typeof offset === 'number' && Number.isFinite(offset) ? offset : null
}

function inferConsensus(rows: ObservationGrid, pattern: Pattern): Consensus[] {
  const votesByCount = Array.from({ length: BAR_COUNTS }, () => new Map<Pose, number>())

  rows.forEach((row, memberIndex) => {
    const { mirror, delay } = roleForMember(pattern, memberIndex, rows.length)
    for (let sourceIndex = 0; sourceIndex + delay < BAR_COUNTS; sourceIndex++) {
      const pose = observedPose(row?.[sourceIndex + delay])
      const votes = votesByCount[sourceIndex]
      if (pose === null || !votes) continue

      const normalizedPose = mirror ? mirrorPose(pose) : pose
      votes.set(normalizedPose, (votes.get(normalizedPose) ?? 0) + 1)
    }
  })

  return votesByCount.map((counts) => {
    let observations = 0
    let votes = 0
    let winner: Pose | null = null
    for (const [pose, count] of counts) {
      observations += count
      if (count > votes) {
        votes = count
        winner = pose
      }
    }

    return { pose: votes >= 2 && votes * 2 > observations ? winner : null, votes, observations }
  })
}

function comparePose(
  observed: Pose | null,
  expected: Pose | null,
  consensus: Consensus | undefined,
): PoseEvidence {
  let status: PoseEvidence['status'] = 'no-target'
  if (expected !== null) {
    status = observed === null ? 'unavailable' : observed === expected ? 'match' : 'mismatch'
  }

  const support = consensus ? { votes: consensus.votes, observations: consensus.observations } : null
  return { status, observed, expected, consensus: support }
}

function compareTiming(
  offsetMs: number | null,
  active: boolean,
  targetBeatMs: number | null,
  toleranceMs: number,
): TimingEvidence {
  let status: TimingEvidence['status'] = active ? 'unavailable' : 'no-target'
  if (active && offsetMs !== null) {
    if (offsetMs < -toleranceMs) status = 'early'
    else if (offsetMs > toleranceMs) status = 'late'
    else status = 'within'
  }

  return { status, offsetMs, targetBeatMs }
}

export function evaluateObservations(
  observations: ObservationGrid,
  options: EvaluationOptions = {},
): EvaluationReport {
  const { reference, timingToleranceMs = 100 } = options
  const pattern = reference?.pattern ?? options.pattern ?? 'unison'
  if (!PATTERNS.includes(pattern)) throw new RangeError('Unknown evaluation pattern')
  if (!Number.isFinite(timingToleranceMs) || timingToleranceMs < 0) {
    throw new RangeError('Timing tolerance must be a finite, non-negative number')
  }
  if (observations.some((row) => row != null && row.length > BAR_COUNTS)) {
    throw new RangeError('An observation row cannot exceed eight counts')
  }
  const referenceGrid = reference ? expandBar(reference) : null
  if (referenceGrid && observations.length !== referenceGrid.length) {
    throw new RangeError('Observation rows must match the reference member count')
  }

  const consensus = referenceGrid ? null : inferConsensus(observations, pattern)
  const mode = referenceGrid ? 'reference' : 'consensus'
  const feedback: Feedback[] = []
  const summary = { poseCompared: 0, poseMatched: 0, timingCompared: 0, timingWithinTolerance: 0 }

  const cells = Array.from(observations, (row, memberIndex) => {
    const { mirror, delay } = roleForMember(pattern, memberIndex, observations.length)

    return Array.from({ length: BAR_COUNTS }, (_, columnIndex) => {
      const count = columnIndex + 1
      const sourceCount = count > delay ? count - delay : null
      const inferred = sourceCount === null ? undefined : consensus?.[sourceCount - 1]
      const target = referenceGrid?.[memberIndex]?.[columnIndex]
      const inferredPose = inferred?.pose ?? null
      const expectedPose = target?.pose ?? (mirror && inferredPose !== null ? mirrorPose(inferredPose) : inferredPose)
      const observed = observedPose(row?.[columnIndex])
      const pose = comparePose(observed, expectedPose, inferred)
      const offset = observedOffset(row?.[columnIndex])
      const timing = compareTiming(offset, sourceCount !== null, target?.beatMs ?? null, timingToleranceMs)

      if (pose.status === 'match' || pose.status === 'mismatch') summary.poseCompared++
      if (pose.status === 'match') summary.poseMatched++
      if (pose.status === 'mismatch' && observed !== null && expectedPose !== null) {
        const targetLabel = POSE_LABELS[expectedPose]
        const observedLabel = POSE_LABELS[observed]
        const message = inferred
          ? `${count}카운트에서 역할 차이를 반영해 비교한 ${inferred.observations}명 중 ${inferred.votes}명이 일치했습니다. 다수의 자세를 이 역할에 적용하면 ${targetLabel}이고, 기록된 자세는 ${observedLabel}입니다. 리더와 이 카운트에서 맡은 역할과 의도한 자세를 확인해 보세요.`
          : `${count}카운트에서 기준 안무에 맞춰 ${targetLabel}를 연습해 보세요. 기록된 자세는 ${observedLabel}입니다.`
        feedback.push({
          memberIndex,
          count,
          kind: 'pose',
          message,
        })
      }

      if (timing.status === 'within' || timing.status === 'early' || timing.status === 'late') {
        summary.timingCompared++
      }
      if (timing.status === 'within') summary.timingWithinTolerance++
      if (offset !== null && (timing.status === 'early' || timing.status === 'late')) {
        const direction = timing.status === 'early' ? '빨랐습니다' : '늦었습니다'
        feedback.push({
          memberIndex,
          count,
          kind: 'timing',
          message: `${count}카운트에서 박자보다 ${Math.abs(offset)}ms ${direction}. 해당 카운트를 소리 내어 세면서 동작을 박자에 맞춰 보세요.`,
        })
      }

      return { count, sourceCount, pose, timing }
    })
  })

  return { mode, pattern, timingToleranceMs, cells, feedback, summary }
}

export * from './routine.ts'
