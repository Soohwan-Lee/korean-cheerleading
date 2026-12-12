import {
  BAR_COUNTS,
  ROUTINE_POSES,
  expandRoutine,
  formationPositions,
  mirrorRoutinePose,
  parseRoutine,
  routineRoleForMember,
  STAGE_DIMENSIONS_M,
  type ExpandedRoutineCell,
  type Routine,
  type RoutineFormationObservation,
  type RoutinePose,
  type RoutineSessionCellObservation,
  type RoutineSessionOverride,
  type StagePoint,
  type TransitionAnalysis,
  type WaveDirection,
} from '../../shared-domain/src/index.ts'

export type RoutineCellObservation = RoutineSessionCellObservation
export type FormationObservation = RoutineFormationObservation
export type LeaderOverride = RoutineSessionOverride

export interface RoutineEvaluationOptions {
  mode?: 'reference' | 'consensus'
  timingToleranceMs?: number
  minConfidence?: number
  formationToleranceM?: number
  formationObservations?: readonly FormationObservation[]
  overrides?: readonly LeaderOverride[]
}

export interface RoutineCellEvaluation {
  barIndex: number
  countInBar: number
  globalCount: number
  sourceBarIndex: number | null
  sourceCountInBar: number | null
  tailCarry: boolean
  pose: {
    status: 'match' | 'mismatch' | 'unavailable' | 'no-target' | 'abstained' | 'overridden'
    observed: RoutinePose | null
    expected: RoutinePose | null
    abstentionReason: string | null
    overrideReason: string | null
  }
  timing: {
    status: 'within' | 'early' | 'late' | 'unavailable' | 'no-target' | 'abstained'
    offsetMs: number | null
    targetBeatMs: number | null
  }
}

export interface WaveAnalysis {
  barIndex: number
  waveDirection: WaveDirection
  status: 'ok' | 'global-shift' | 'spacing-drift' | 'order-broken' | 'insufficient'
  expectedIntervalMs: number
  meanIntervalMs: number | null
  intervalSpreadMs: number | null
  globalMusicOffsetMs: number | null
  orderCorrect: boolean
  orderInversions: number
  sampledMembers: number
  diagnosis: string
}

export interface FormationBarEvaluation {
  barIndex: number
  path: TransitionAnalysis
  maxArrivalErrorM: number | null
  outOfPositionMembers: number[]
  arrivalOffsetMs: number | null
  arrivalTimingStatus: 'within' | 'early' | 'late' | 'unavailable'
  hasAlert: boolean
  summary: string
}

export interface RoutineBarSummary {
  barIndex: number
  poseMatched: number
  poseCompared: number
  timingWithin: number
  timingCompared: number
  abstained: number
  overridden: number
  waveAnalysis: WaveAnalysis | null
  formationEval: FormationBarEvaluation
}

export interface RoutineDrillCard {
  id: string
  barIndex: number
  category: 'pose' | 'timing' | 'wave' | 'formation' | 'abstention'
  severity: 'action' | 'review'
  title: string
  detail: string
  targetMembers: string[]
}

export interface RoutineEvaluationReport {
  mode: 'reference' | 'consensus'
  timingToleranceMs: number
  minConfidence: number
  formationToleranceM: number
  members: string[]
  cells: RoutineCellEvaluation[][]
  bars: RoutineBarSummary[]
  drillCards: RoutineDrillCard[]
  summary: {
    poseCompared: number
    poseMatched: number
    timingCompared: number
    timingWithinTolerance: number
    abstainedCount: number
    overriddenCount: number
    falseAlarmsPrevented: number
    waveBarsEvaluated: number
    formationAlerts: number
  }
}

export interface IssueDescriptor {
  key: string
  label: string
}

export interface RoutineComparisonReport {
  resolvedIssues: IssueDescriptor[]
  persistingIssues: IssueDescriptor[]
  newlyIntroducedIssues: IssueDescriptor[]
  poseMatchedDelta: number
  timingWithinDelta: number
  summaryLines: string[]
}

const ROUTINE_POSE_LABELS: Record<RoutinePose, string> = {
  neutral: '기본 자세',
  'high-v': '하이 V',
  'low-v': '로우 V',
  t: 'T 자세',
  'diagonal-left': '왼쪽 대각',
  'diagonal-right': '오른쪽 대각',
  touchdown: '터치다운',
  clasp: '클라스프',
  'punch-left': '왼팔 펀치',
  'punch-right': '오른팔 펀치',
  'broken-t': '브로큰 T',
  dagger: '대거',
  'bow-arrow-left': '왼 활시위',
  'bow-arrow-right': '오른 활시위',
  'k-left': 'K 왼하이',
  'k-right': 'K 오른하이',
  'hands-on-hips': '허리 손',
}

function isRoutinePose(value: unknown): value is RoutinePose {
  return typeof value === 'string' && ROUTINE_POSES.some((pose) => pose === value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stageDistanceM(a: StagePoint, b: StagePoint): number {
  const dx = ((b.x - a.x) / 2) * STAGE_DIMENSIONS_M.width
  const dy = (b.y - a.y) * STAGE_DIMENSIONS_M.depth
  return Math.round(Math.hypot(dx, dy) * 1000) / 1000
}

function abstentionReasonFor(
  obs: RoutineCellObservation | null | undefined,
  minConfidence: number,
): string | null {
  if (!obs) return null
  if (obs.occluded) return '가림(Occlusion)'
  if (obs.idSwitchRisk) return 'ID 교환 위험'
  const conf = finiteNumber(obs.confidence)
  if (conf !== null && conf < minConfidence) {
    return `신뢰도 부족(${conf.toFixed(2)} < ${minConfidence.toFixed(2)})`
  }
  return null
}

function inferRoutineConsensus(
  routine: Routine,
  cellsGrid: (ExpandedRoutineCell | null)[][],
  observations: readonly (readonly (RoutineCellObservation | null | undefined)[] | null | undefined)[],
  minConfidence: number,
  overrides: Map<string, LeaderOverride>,
): Map<string, RoutinePose> {
  // Keyed by `${sourceBarIndex}:${sourceCountInBar}:${subgroupKey}` -> majority pose
  const buckets = new Map<string, Map<RoutinePose, number>>()

  routine.members.forEach((_, memberIndex) => {
    cellsGrid[memberIndex].forEach((planned, globalIndex) => {
      if (!planned) return
      const obs = observations[memberIndex]?.[globalIndex]
      if (abstentionReasonFor(obs, minConfidence)) return
      const overrideKey = `${planned.barIndex}:${memberIndex}:${planned.countInBar}`
      if (overrides.has(overrideKey)) return
      const pose = isRoutinePose(obs?.pose) ? obs.pose : null
      if (!pose) return

      const sourceBar = routine.bars[planned.sourceBarIndex]
      const role = routineRoleForMember(sourceBar, memberIndex, routine.members.length)
      const subgroup =
        sourceBar.pattern === 'alternating'
          ? `alt-${role.alternate ? 1 : 0}`
          : sourceBar.pattern === 'level'
            ? `lvl-${role.level}`
            : 'shared'

      const normalized = role.mirror ? mirrorRoutinePose(pose) : pose
      const bucketKey = `${planned.sourceBarIndex}:${planned.sourceCountInBar}:${subgroup}`
      let counts = buckets.get(bucketKey)
      if (!counts) {
        counts = new Map()
        buckets.set(bucketKey, counts)
      }
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1)
    })
  })

  const winners = new Map<string, RoutinePose>()
  for (const [key, counts] of buckets) {
    let total = 0
    let topVotes = 0
    let winner: RoutinePose | null = null
    for (const [pose, votes] of counts) {
      total += votes
      if (votes > topVotes) {
        topVotes = votes
        winner = pose
      }
    }
    if (winner && topVotes >= 2 && topVotes * 2 > total) {
      winners.set(key, winner)
    }
  }
  return winners
}

function analyzeWaveBar(
  routine: Routine,
  barIndex: number,
  cellsGrid: (ExpandedRoutineCell | null)[][],
  evaluatedCells: RoutineCellEvaluation[][],
  timingToleranceMs: number,
): WaveAnalysis | null {
  const bar = routine.bars[barIndex]
  if (bar.pattern !== 'canon') return null

  const waveDirection = bar.waveDirection ?? 'left-to-right'
  const beatMs = 60_000 / routine.bpm
  const expectedIntervalMs = Math.round(beatMs)

  interface EntrySample {
    delay: number
    plannedMs: number
    offsetMs: number
    actualMs: number
  }
  const samples: EntrySample[] = []
  const barStart = barIndex * BAR_COUNTS
  const barEnd = barStart + BAR_COUNTS

  routine.members.forEach((_, memberIndex) => {
    const role = routineRoleForMember(bar, memberIndex, routine.members.length)
    let entryGlobal = -1
    for (let g = barStart; g < barEnd; g++) {
      const planned = cellsGrid[memberIndex][g]
      if (planned && planned.sourceBarIndex === barIndex && planned.sourceCountInBar === 1) {
        entryGlobal = g
        break
      }
    }
    if (entryGlobal < 0) return
    const evalCell = evaluatedCells[memberIndex][entryGlobal]
    if (!evalCell || evalCell.timing.status === 'abstained' || evalCell.timing.offsetMs === null) return
    const plannedMs = entryGlobal * beatMs
    samples.push({
      delay: role.delay,
      plannedMs,
      offsetMs: evalCell.timing.offsetMs,
      actualMs: plannedMs + evalCell.timing.offsetMs,
    })
  })

  if (samples.length < 2) {
    return {
      barIndex,
      waveDirection,
      status: 'insufficient',
      expectedIntervalMs,
      meanIntervalMs: null,
      intervalSpreadMs: null,
      globalMusicOffsetMs: null,
      orderCorrect: true,
      orderInversions: 0,
      sampledMembers: samples.length,
      diagnosis: `${barIndex + 1}마디 파도 분석을 위한 유효 타이밍 기록이 2명 미만입니다.`,
    }
  }

  // Group by wave delay tier so center-out symmetry ties don't count as inversions
  const byDelay = new Map<number, EntrySample[]>()
  for (const sample of samples) {
    const list = byDelay.get(sample.delay)
    if (list) list.push(sample)
    else byDelay.set(sample.delay, [sample])
  }
  const tiers = Array.from(byDelay.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([delay, list]) => ({
      delay,
      actualMs: list.reduce((sum, s) => sum + s.actualMs, 0) / list.length,
    }))

  let orderInversions = 0
  const intervalsPerStep: number[] = []
  const intervalErrors: number[] = []

  for (let i = 1; i < tiers.length; i++) {
    const prev = tiers[i - 1]
    const curr = tiers[i]
    const delayGap = curr.delay - prev.delay
    const actualGap = curr.actualMs - prev.actualMs
    if (actualGap < -20) {
      orderInversions++
    }
    if (delayGap > 0) {
      const normalizedStep = actualGap / delayGap
      intervalsPerStep.push(normalizedStep)
      intervalErrors.push(Math.abs(normalizedStep - beatMs))
    }
  }

  const orderCorrect = orderInversions === 0
  const meanIntervalMs = intervalsPerStep.length
    ? Math.round(intervalsPerStep.reduce((s, v) => s + v, 0) / intervalsPerStep.length)
    : null
  const intervalSpreadMs = intervalErrors.length ? Math.round(Math.max(...intervalErrors)) : 0
  const globalMusicOffsetMs = Math.round(
    samples.reduce((sum, s) => sum + s.offsetMs, 0) / samples.length,
  )

  let status: WaveAnalysis['status'] = 'ok'
  let diagnosis = `${barIndex + 1}마디 파도 순서, 간격(평균 ${meanIntervalMs ?? expectedIntervalMs}ms), 음악 박자 모두 허용 범위 안입니다.`

  if (!orderCorrect) {
    status = 'order-broken'
    diagnosis = `${barIndex + 1}마디 파도 진입 순서가 ${orderInversions}구간에서 역전되었습니다. 후발 단원의 진입 순번을 먼저 맞추세요.`
  } else if (intervalSpreadMs > timingToleranceMs) {
    status = 'spacing-drift'
    diagnosis = `${barIndex + 1}마디 파도 순서는 맞지만 단원 간 간격 편차(±${intervalSpreadMs}ms)가 허용 범위(±${timingToleranceMs}ms)를 넘었습니다.`
  } else if (Math.abs(globalMusicOffsetMs) > timingToleranceMs) {
    status = 'global-shift'
    const dir = globalMusicOffsetMs > 0 ? '늦게' : '빠르게'
    diagnosis = `${barIndex + 1}마디 파도 순서와 간격은 일정하지만 전체가 음악 박자보다 ${Math.abs(globalMusicOffsetMs)}ms ${dir} 진입했습니다.`
  }

  return {
    barIndex,
    waveDirection,
    status,
    expectedIntervalMs,
    meanIntervalMs,
    intervalSpreadMs,
    globalMusicOffsetMs,
    orderCorrect,
    orderInversions,
    sampledMembers: samples.length,
    diagnosis,
  }
}

function evaluateFormationBar(
  routine: Routine,
  barIndex: number,
  path: TransitionAnalysis,
  obs: FormationObservation | undefined,
  formationToleranceM: number,
  timingToleranceMs: number,
): FormationBarEvaluation {
  const bar = routine.bars[barIndex]
  const expected = formationPositions(bar.formation, routine.members.length)

  let maxArrivalErrorM: number | null = null
  const outOfPositionMembers: number[] = []
  if (obs?.observedPositions) {
    expected.forEach((pt, idx) => {
      const actual = obs.observedPositions?.[idx]
      if (!actual) return
      const err = stageDistanceM(pt, actual)
      if (maxArrivalErrorM === null || err > maxArrivalErrorM) {
        maxArrivalErrorM = err
      }
      if (err > formationToleranceM) {
        outOfPositionMembers.push(idx)
      }
    })
  }

  const arrivalOffsetMs = finiteNumber(obs?.arrivalOffsetMs)
  let arrivalTimingStatus: FormationBarEvaluation['arrivalTimingStatus'] = 'unavailable'
  if (arrivalOffsetMs !== null) {
    if (arrivalOffsetMs < -timingToleranceMs) arrivalTimingStatus = 'early'
    else if (arrivalOffsetMs > timingToleranceMs) arrivalTimingStatus = 'late'
    else arrivalTimingStatus = 'within'
  }

  const hasAlert =
    path.isTooFast ||
    path.hasCollisionRisk ||
    outOfPositionMembers.length > 0 ||
    arrivalTimingStatus === 'early' ||
    arrivalTimingStatus === 'late'

  const parts: string[] = []
  if (path.isTooFast) {
    parts.push(`이동 속도 과다(${path.maxSpeedMps}m/s)`)
  }
  if (path.hasCollisionRisk) {
    parts.push(`경로 교차 주의(최소 ${path.minSeparationM}m)`)
  }
  if (outOfPositionMembers.length > 0 && maxArrivalErrorM !== null) {
    parts.push(`도착 자리 이탈 ${outOfPositionMembers.length}명(최대 ${maxArrivalErrorM}m)`)
  }
  if (arrivalTimingStatus === 'early' || arrivalTimingStatus === 'late') {
    parts.push(
      `도착 박자 ${Math.abs(arrivalOffsetMs!)}ms ${arrivalTimingStatus === 'early' ? '빠름' : '늦음'}`,
    )
  }

  const summary = parts.length
    ? `${barIndex + 1}마디 대형: ${parts.join(' · ')}`
    : `${barIndex + 1}마디 대형 이동 경로·도착 상태 양호`

  return {
    barIndex,
    path,
    maxArrivalErrorM,
    outOfPositionMembers,
    arrivalOffsetMs,
    arrivalTimingStatus,
    hasAlert,
    summary,
  }
}

export function evaluateRoutine(
  routineInput: Routine,
  observations: readonly (readonly (RoutineCellObservation | null | undefined)[] | null | undefined)[],
  options: RoutineEvaluationOptions = {},
): RoutineEvaluationReport {
  const routine = parseRoutine(routineInput)
  const mode = options.mode ?? 'reference'
  const timingToleranceMs = options.timingToleranceMs ?? 100
  const minConfidence = options.minConfidence ?? 0.6
  const formationToleranceM = options.formationToleranceM ?? 0.35

  if (!Number.isFinite(timingToleranceMs) || timingToleranceMs < 0) {
    throw new RangeError('timingToleranceMs must be finite and non-negative')
  }
  if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1) {
    throw new RangeError('minConfidence must be between 0 and 1')
  }
  if (!Number.isFinite(formationToleranceM) || formationToleranceM <= 0) {
    throw new RangeError('formationToleranceM must be positive and finite')
  }
  if (observations.length !== routine.members.length) {
    throw new RangeError('Observation row count must match routine members')
  }

  const expanded = expandRoutine(routine)
  const totalCounts = expanded.totalCounts
  observations.forEach((row, m) => {
    if (row && row.length > totalCounts) {
      throw new RangeError(`Member ${m + 1} observations exceed total counts (${totalCounts})`)
    }
  })

  const overrideMap = new Map<string, LeaderOverride>()
  for (const ov of options.overrides ?? []) {
    overrideMap.set(`${ov.barIndex}:${ov.memberIndex}:${ov.countInBar}`, ov)
  }

  const formationObsByBar = new Map<number, FormationObservation>()
  for (const fObs of options.formationObservations ?? []) {
    formationObsByBar.set(fObs.barIndex, fObs)
  }

  const consensusWinners =
    mode === 'consensus'
      ? inferRoutineConsensus(routine, expanded.cells, observations, minConfidence, overrideMap)
      : null

  const summary = {
    poseCompared: 0,
    poseMatched: 0,
    timingCompared: 0,
    timingWithinTolerance: 0,
    abstainedCount: 0,
    overriddenCount: 0,
    falseAlarmsPrevented: 0,
    waveBarsEvaluated: 0,
    formationAlerts: 0,
  }

  const evaluatedCells: RoutineCellEvaluation[][] = routine.members.map((_, memberIndex) =>
    Array.from({ length: totalCounts }, (_, globalIndex) => {
      const barIndex = Math.floor(globalIndex / BAR_COUNTS)
      const countInBar = (globalIndex % BAR_COUNTS) + 1
      const planned = expanded.cells[memberIndex][globalIndex]
      const obs = observations[memberIndex]?.[globalIndex]
      const observedPose = isRoutinePose(obs?.pose) ? obs.pose : null
      const offsetMs = finiteNumber(obs?.timingOffsetMs)
      const abstentionReason = abstentionReasonFor(obs, minConfidence)
      const override = overrideMap.get(`${barIndex}:${memberIndex}:${countInBar}`)

      let expectedPose: RoutinePose | null = null
      if (planned) {
        if (mode === 'reference') {
          expectedPose = planned.pose
        } else if (consensusWinners) {
          const sourceBar = routine.bars[planned.sourceBarIndex]
          const role = routineRoleForMember(sourceBar, memberIndex, routine.members.length)
          const subgroup =
            sourceBar.pattern === 'alternating'
              ? `alt-${role.alternate ? 1 : 0}`
              : sourceBar.pattern === 'level'
                ? `lvl-${role.level}`
                : 'shared'
          const winner = consensusWinners.get(
            `${planned.sourceBarIndex}:${planned.sourceCountInBar}:${subgroup}`,
          )
          if (winner) {
            expectedPose = role.mirror ? mirrorRoutinePose(winner) : winner
          }
        }
      }

      if (override && planned) {
        summary.overriddenCount++
        if (observedPose && expectedPose && observedPose !== expectedPose) {
          summary.falseAlarmsPrevented++
        }
        let timingStatus: RoutineCellEvaluation['timing']['status'] = 'unavailable'
        if (offsetMs !== null) {
          summary.timingCompared++
          if (offsetMs < -timingToleranceMs) timingStatus = 'early'
          else if (offsetMs > timingToleranceMs) timingStatus = 'late'
          else {
            timingStatus = 'within'
            summary.timingWithinTolerance++
          }
        }
        return {
          barIndex,
          countInBar,
          globalCount: globalIndex + 1,
          sourceBarIndex: planned.sourceBarIndex,
          sourceCountInBar: planned.sourceCountInBar,
          tailCarry: planned.tailCarry,
          pose: {
            status: 'overridden',
            observed: observedPose,
            expected: expectedPose,
            abstentionReason: null,
            overrideReason: override.reason,
          },
          timing: { status: timingStatus, offsetMs, targetBeatMs: planned.beatMs },
        }
      }

      if (abstentionReason && planned) {
        summary.abstainedCount++
        return {
          barIndex,
          countInBar,
          globalCount: globalIndex + 1,
          sourceBarIndex: planned.sourceBarIndex,
          sourceCountInBar: planned.sourceCountInBar,
          tailCarry: planned.tailCarry,
          pose: {
            status: 'abstained',
            observed: observedPose,
            expected: expectedPose,
            abstentionReason,
            overrideReason: null,
          },
          timing: {
            status: 'abstained',
            offsetMs,
            targetBeatMs: planned.beatMs,
          },
        }
      }

      if (!planned) {
        return {
          barIndex,
          countInBar,
          globalCount: globalIndex + 1,
          sourceBarIndex: null,
          sourceCountInBar: null,
          tailCarry: false,
          pose: {
            status: 'no-target',
            observed: observedPose,
            expected: null,
            abstentionReason: null,
            overrideReason: null,
          },
          timing: { status: 'no-target', offsetMs, targetBeatMs: null },
        }
      }

      let poseStatus: RoutineCellEvaluation['pose']['status'] = 'no-target'
      if (expectedPose !== null) {
        if (observedPose === null) {
          poseStatus = 'unavailable'
        } else {
          summary.poseCompared++
          if (observedPose === expectedPose) {
            poseStatus = 'match'
            summary.poseMatched++
          } else {
            poseStatus = 'mismatch'
          }
        }
      }

      let timingStatus: RoutineCellEvaluation['timing']['status'] = 'unavailable'
      if (offsetMs !== null) {
        summary.timingCompared++
        if (offsetMs < -timingToleranceMs) timingStatus = 'early'
        else if (offsetMs > timingToleranceMs) timingStatus = 'late'
        else {
          timingStatus = 'within'
          summary.timingWithinTolerance++
        }
      }

      return {
        barIndex,
        countInBar,
        globalCount: globalIndex + 1,
        sourceBarIndex: planned.sourceBarIndex,
        sourceCountInBar: planned.sourceCountInBar,
        tailCarry: planned.tailCarry,
        pose: {
          status: poseStatus,
          observed: observedPose,
          expected: expectedPose,
          abstentionReason: null,
          overrideReason: null,
        },
        timing: { status: timingStatus, offsetMs, targetBeatMs: planned.beatMs },
      }
    }),
  )

  const drillCards: RoutineDrillCard[] = []

  const bars: RoutineBarSummary[] = routine.bars.map((_, barIndex) => {
    const start = barIndex * BAR_COUNTS
    const end = start + BAR_COUNTS
    let poseMatched = 0
    let poseCompared = 0
    let timingWithin = 0
    let timingCompared = 0
    let abstained = 0
    let overridden = 0

    const poseMismatches: { member: string; count: number; detail: string }[] = []
    const timingMismatches: { member: string; count: number; detail: string }[] = []
    const abstainedMembers = new Set<string>()

    routine.members.forEach((memberName, memberIndex) => {
      for (let g = start; g < end; g++) {
        const cell = evaluatedCells[memberIndex][g]
        if (cell.pose.status === 'overridden') overridden++
        if (cell.pose.status === 'abstained') {
          abstained++
          abstainedMembers.add(memberName)
        }
        if (cell.pose.status === 'match' || cell.pose.status === 'mismatch') {
          poseCompared++
          if (cell.pose.status === 'match') poseMatched++
          else if (cell.pose.observed && cell.pose.expected) {
            poseMismatches.push({
              member: memberName,
              count: cell.countInBar,
              detail: `${memberName} ${cell.countInBar}카운트(${ROUTINE_POSE_LABELS[cell.pose.observed]} → ${ROUTINE_POSE_LABELS[cell.pose.expected]})`,
            })
          }
        }
        if (
          cell.timing.status === 'within' ||
          cell.timing.status === 'early' ||
          cell.timing.status === 'late'
        ) {
          timingCompared++
          if (cell.timing.status === 'within') timingWithin++
          else if (cell.timing.offsetMs !== null) {
            const dir = cell.timing.status === 'early' ? '빠름' : '늦음'
            timingMismatches.push({
              member: memberName,
              count: cell.countInBar,
              detail: `${memberName} ${cell.countInBar}카운트(${Math.abs(cell.timing.offsetMs)}ms ${dir})`,
            })
          }
        }
      }
    })

    const waveAnalysis = analyzeWaveBar(
      routine,
      barIndex,
      expanded.cells,
      evaluatedCells,
      timingToleranceMs,
    )
    if (waveAnalysis && waveAnalysis.status !== 'insufficient') {
      summary.waveBarsEvaluated++
      if (waveAnalysis.status !== 'ok') {
        drillCards.push({
          id: `wave-${barIndex}`,
          barIndex,
          category: 'wave',
          severity: 'action',
          title: `${barIndex + 1}마디 파도 교정`,
          detail: waveAnalysis.diagnosis,
          targetMembers: [...routine.members],
        })
      }
    }

    const formationEval = evaluateFormationBar(
      routine,
      barIndex,
      expanded.transitions[barIndex],
      formationObsByBar.get(barIndex),
      formationToleranceM,
      timingToleranceMs,
    )
    if (formationEval.hasAlert) {
      summary.formationAlerts++
      drillCards.push({
        id: `formation-${barIndex}`,
        barIndex,
        category: 'formation',
        severity: 'action',
        title: `${barIndex + 1}마디 대형·동선 점검`,
        detail: formationEval.summary,
        targetMembers: formationEval.outOfPositionMembers.length
          ? formationEval.outOfPositionMembers.map((idx) => routine.members[idx])
          : [...routine.members],
      })
    }

    if (poseMismatches.length > 0) {
      const targetMembers = Array.from(new Set(poseMismatches.map((m) => m.member)))
      drillCards.push({
        id: `pose-${barIndex}`,
        barIndex,
        category: 'pose',
        severity: 'action',
        title: `${barIndex + 1}마디 팔 각도·자세 교정 (${poseMismatches.length}건)`,
        detail: poseMismatches.slice(0, 4).map((m) => m.detail).join(', ') +
          (poseMismatches.length > 4 ? ` 외 ${poseMismatches.length - 4}건` : ''),
        targetMembers,
      })
    }

    if (timingMismatches.length > 0 && (!waveAnalysis || waveAnalysis.status === 'ok')) {
      const targetMembers = Array.from(new Set(timingMismatches.map((m) => m.member)))
      drillCards.push({
        id: `timing-${barIndex}`,
        barIndex,
        category: 'timing',
        severity: 'action',
        title: `${barIndex + 1}마디 스냅 박자 교정 (${timingMismatches.length}건)`,
        detail: timingMismatches.slice(0, 4).map((m) => m.detail).join(', ') +
          (timingMismatches.length > 4 ? ` 외 ${timingMismatches.length - 4}건` : ''),
        targetMembers,
      })
    }

    if (abstained > 0) {
      drillCards.push({
        id: `abstain-${barIndex}`,
        barIndex,
        category: 'abstention',
        severity: 'review',
        title: `${barIndex + 1}마디 불확실 구간 판정 보류 (${abstained}셀)`,
        detail: '가림(Occlusion), ID 교환 위험 또는 신뢰도 부족으로 자동 감점을 보류했습니다. 영상 확인 후 수동 판정 또는 재촬영을 권장합니다.',
        targetMembers: Array.from(abstainedMembers),
      })
    }

    return {
      barIndex,
      poseMatched,
      poseCompared,
      timingWithin,
      timingCompared,
      abstained,
      overridden,
      waveAnalysis,
      formationEval,
    }
  })

  return {
    mode,
    timingToleranceMs,
    minConfidence,
    formationToleranceM,
    members: [...routine.members],
    cells: evaluatedCells,
    bars,
    drillCards,
    summary,
  }
}

function extractIssues(report: RoutineEvaluationReport): Map<string, string> {
  const issues = new Map<string, string>()

  report.cells.forEach((row, memberIndex) => {
    const member = report.members[memberIndex] ?? `${memberIndex + 1}번`
    row.forEach((cell, globalIndex) => {
      if (cell.pose.status === 'mismatch') {
        issues.set(
          `pose:${memberIndex}:${globalIndex}`,
          `${member} ${cell.barIndex + 1}마디 ${cell.countInBar}카운트 자세`,
        )
      }
      if (cell.timing.status === 'early' || cell.timing.status === 'late') {
        issues.set(
          `timing:${memberIndex}:${globalIndex}`,
          `${member} ${cell.barIndex + 1}마디 ${cell.countInBar}카운트 박자`,
        )
      }
    })
  })

  report.bars.forEach((bar) => {
    if (bar.waveAnalysis && bar.waveAnalysis.status !== 'ok' && bar.waveAnalysis.status !== 'insufficient') {
      issues.set(`wave:${bar.barIndex}`, `${bar.barIndex + 1}마디 파도 타이밍`)
    }
    if (bar.formationEval.hasAlert) {
      issues.set(`formation:${bar.barIndex}`, `${bar.barIndex + 1}마디 대형·동선`)
    }
  })

  return issues
}

export function compareRoutineReports(
  before: RoutineEvaluationReport,
  after: RoutineEvaluationReport,
): RoutineComparisonReport {
  const beforeIssues = extractIssues(before)
  const afterIssues = extractIssues(after)

  const resolvedIssues: IssueDescriptor[] = []
  const persistingIssues: IssueDescriptor[] = []
  const newlyIntroducedIssues: IssueDescriptor[] = []

  for (const [key, label] of beforeIssues) {
    if (!afterIssues.has(key)) resolvedIssues.push({ key, label })
    else persistingIssues.push({ key, label })
  }
  for (const [key, label] of afterIssues) {
    if (!beforeIssues.has(key)) newlyIntroducedIssues.push({ key, label })
  }

  const poseMatchedDelta = after.summary.poseMatched - before.summary.poseMatched
  const timingWithinDelta = after.summary.timingWithinTolerance - before.summary.timingWithinTolerance

  const summaryLines = [
    `교정 완료 ${resolvedIssues.length}건 · 유지 ${persistingIssues.length}건 · 새 오류 ${newlyIntroducedIssues.length}건`,
    `자세 일치 변화 ${poseMatchedDelta >= 0 ? '+' : ''}${poseMatchedDelta}셀 · 박자 허용 변화 ${timingWithinDelta >= 0 ? '+' : ''}${timingWithinDelta}셀`,
  ]

  return {
    resolvedIssues,
    persistingIssues,
    newlyIntroducedIssues,
    poseMatchedDelta,
    timingWithinDelta,
    summaryLines,
  }
}
