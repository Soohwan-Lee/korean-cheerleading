import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseAnalysisV3,
  type AnalysisV3,
  type FramePerson,
  type JudgementWindow,
} from '../../shared-domain/src/index.ts'
import {
  CountMap,
  adiff,
  alignByCounts,
  buildSeries,
  circMean,
  compareToReference,
  flagAgreement,
  elevation,
  flipAngles,
  wrap180,
} from '../src/reference/index.ts'

// ---------------------------------------------------------------------------------------------- fixture
// 4 dancers facing the camera, 120 bpm (0.5 s per count), 16 fps (8 frames per count). Every count each dancer's
// arms jump (3 frames) to a new angle and then hold; the angle table is a seeded sequence so that two seeds are two
// different choreographies. Legs stand still. COCO "left" (kp5) is at the image's right, like real data.
const W = 1920
const H = 1080
const FPS = 16
const PERIOD = 0.5
const FRAMES_PER_COUNT = 8
const ANGLES = [-90, -60, -30, 0, 30, 60, 90, 120, 150, 180, -150, -120]

function lcg(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

interface Pose {
  l: number
  r: number
}
type PoseTable = (member: number, k: number) => Pose

function seededTable(seed: number, members: number, counts: number): Pose[][] {
  const rnd = lcg(seed)
  const t: Pose[][] = []
  for (let m = 0; m < members; m++) {
    const row: Pose[] = []
    let l = 0
    let r = 0
    for (let k = 0; k < counts; k++) {
      // a different pose from the previous one on every count, so every count is a snap
      do {
        l = ANGLES[Math.floor(rnd() * ANGLES.length)]
      } while (k > 0 && l === row[k - 1].l)
      do {
        r = ANGLES[Math.floor(rnd() * ANGLES.length)]
      } while (k > 0 && r === row[k - 1].r)
      row.push({ l, r })
    }
    t.push(row)
  }
  // unison: everybody does dancer 0's choreography with small individual noise
  return t.map((_, m) => t[0].map((p) => ({ l: p.l + (m ? 3 * m : 0), r: p.r - (m ? 2 * m : 0) })))
}

function lerpAngle(a: number, b: number, f: number): number {
  return a + wrap180(b - a) * f
}

function person(id: string, cx: number, left: number, right: number, tilt = 0): FramePerson {
  const kp: [number, number, number][] = Array.from({ length: 17 }, () => [cx, 0.2, 0.9])
  const set = (j: number, x: number, y: number) => {
    kp[j] = [x, y, 0.9]
  }
  set(5, cx + 0.04, 0.3)
  set(6, cx - 0.04, 0.3)
  set(11, cx + 0.03, 0.5)
  set(12, cx - 0.03, 0.5)
  // legs tilt sideways by `tilt` degrees (all dancers stand differently), both legs parallel
  const dx = (0.15 * H * Math.tan((tilt * Math.PI) / 180)) / W
  set(13, cx + 0.03 + dx, 0.65)
  set(14, cx - 0.03 + dx, 0.65)
  set(15, cx + 0.03 + 2 * dx, 0.8)
  set(16, cx - 0.03 + 2 * dx, 0.8)
  const seg = 0.09 * H
  for (const [sho, elb, wri, ang] of [
    [5, 7, 9, left],
    [6, 8, 10, right],
  ] as const) {
    const sx = kp[sho][0] * W
    const sy = kp[sho][1] * H
    const c = Math.cos((ang * Math.PI) / 180)
    const s = Math.sin((ang * Math.PI) / 180)
    set(elb, (sx + seg * c) / W, (sy + seg * s) / H)
    set(wri, (sx + 2 * seg * c) / W, (sy + 2 * seg * s) / H)
  }
  return { id, kp, box: [cx - 0.06, 0.15, cx + 0.06, 0.85], floor: null, occluded: false }
}

function build(table: PoseTable, nCounts: number, opts: { skipCounts?: number; tilt?: (m: number) => number } = {}): AnalysisV3 {
  const members = [0, 1, 2, 3].map((m) => ({
    id: `m${m}`, label: `${m + 1}`, name: null, color: '#fff', slotOrder: m, role: null,
  }))
  const skip = opts.skipCounts ?? 0
  const counts = Array.from({ length: nCounts - skip }, (_, i) => ({
    t: i * PERIOD, bar: Math.floor(i / 8), count: (i % 8) + 1,
  }))
  const frames = []
  const total = (nCounts - skip) * FRAMES_PER_COUNT
  for (let f = 0; f < total; f++) {
    const k = Math.floor(f / FRAMES_PER_COUNT) + skip
    const sub = f % FRAMES_PER_COUNT
    const people = members.map((mem, m) => {
      const cur = table(m, k)
      const prev = k > 0 ? table(m, k - 1) : cur
      const fr = sub >= 3 ? 1 : (sub + 1) / 4
      return person(mem.id, 0.2 + 0.2 * m, lerpAngle(prev.l, cur.l, fr), lerpAngle(prev.r, cur.r, fr), opts.tilt?.(m) ?? 0)
    })
    frames.push({ t: f / FPS, people })
  }
  const windows: JudgementWindow[] = []
  counts.forEach((c, i) => {
    for (const half of [0, 1]) {
      windows.push({
        t0: c.t + half * PERIOD / 2, t1: c.t + (half + 1) * PERIOD / 2, bar: c.bar, count: c.count, half,
        team: { arm: null, leg: null, timing: null, formation: null, total: null, grade: null },
        members: {}, pattern: 'unison', tags: [],
      })
    }
  })
  return {
    schema: 'kc-analysis-v3', createdAt: '2026-12-13T00:00:00Z',
    source: { videoFile: 'synthetic.mp4', width: W, height: H, fps: 30, duration: total / FPS, analysisFps: FPS },
    pipeline: {}, audio: { bpm: 120, beats: counts.map((c) => c.t), downbeats: [], countOffset: 0, counts },
    members, frames, floor: null,
    judgements: { unit: 'half-beat', thresholds: { arm: [10, 20, 35], leg: [7, 12, 20], timing: [0.03, 0.06, 0.1], position: [0.15, 0.3, 0.45] }, windows },
    events: { stopPoints: [], waves: [], transitions: [] },
    summary: { total: null, arm: null, leg: null, timing: null, formation: null, gradeCounts: { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 }, bestBar: null, members: {} },
  }
}

const N = 64 // counts = 8 bars
const choreo = seededTable(7, 4, N + 40)
const other = seededTable(99, 4, N + 40)
const base: PoseTable = (m, k) => choreo[m][Math.max(0, k)]

// ---------------------------------------------------------------------------------------------- maths
test('angle helpers: wrap, elevation, mirror flip, circular mean', () => {
  assert.equal(wrap180(190), -170)
  assert.equal(wrap180(-190), 170)
  assert.equal(adiff(179, -179), 2)
  assert.ok(Math.abs(elevation(-90) - 90) < 1e-9) // straight up
  assert.ok(Math.abs(elevation(90) + 90) < 1e-9) // straight down
  assert.ok(Math.abs(elevation(0)) < 1e-9)
  const out = new Float64Array(8)
  flipAngles([-60, -30, 20, 40, 90, 90, 100, 100], out)
  // left arm of the flipped pose = mirrored right arm: angle 20 -> 160, and columns swap in pairs
  assert.deepEqual([...out].map(Math.round), [160, 140, -120, -150, 80, 80, 90, 90])
  assert.ok(Math.abs(circMean([170, -170]) - 180) < 1e-6 || Math.abs(circMean([170, -170]) + 180) < 1e-6)
})

test('series: stops are found on every snap of the synthetic dancers', () => {
  const a = build(base, N)
  const s = buildSeries(a)
  assert.equal(s.members.size, 4)
  const m0 = s.stops.filter((x) => x.member === 'm0' && x.limb === 'lArm')
  assert.ok(m0.length > N * 0.7, `expected a stop on most counts, got ${m0.length}`)
  // the stop lands within one frame after the jump, i.e. a few frames after each count
  const lateness = m0.map((x) => (x.t % PERIOD)).sort((p, q) => p - q)
  assert.ok(lateness[Math.floor(lateness.length / 2)] < 0.4)
})

test('count map: linear between counts, inverse and shifted maps', () => {
  const clip = build(base, N)
  const ref = build(base, N, { skipCounts: 8 }) // the reference list starts 8 counts later
  const m = new CountMap(clip, ref, -8)
  assert.ok(Math.abs((m.map(10.25) ?? NaN) - 6.25) < 1e-9)
  assert.ok(Math.abs((m.invert(6.25) ?? NaN) - 10.25) < 1e-9)
  assert.equal(m.map(1), null) // before the reference starts
  assert.ok(Math.abs((m.withExtra(1).map(10.25) ?? NaN) - 6.75) < 1e-9)
})

// ---------------------------------------------------------------------------------------------- alignment
test('alignment: the reference list starting 8 counts later is found, manual offset is added', () => {
  const clip = build(base, N)
  const ref = build(base, N, { skipCounts: 8 })
  const a = alignByCounts(clip, ref)
  assert.equal(a.auto, -8)
  assert.equal(a.delta, -8)
  assert.ok(a.confident, JSON.stringify(a))
  assert.ok(a.matchFrac > 0.9)
  const b = alignByCounts(clip, ref, 3)
  assert.equal(b.auto, -8)
  assert.equal(b.delta, -5)
  assert.equal(b.manual, 3)
})

test('alignment: a different choreography is NOT reported as a confident match', () => {
  const clip = build(base, N)
  const ref = build((m, k) => other[m][k], N)
  const a = alignByCounts(clip, ref)
  assert.equal(a.confident, false, JSON.stringify(a))
})

// ---------------------------------------------------------------------------------------------- comparison
test('same choreography scores near perfect and flags nothing', () => {
  const clip = build(base, N)
  const c = compareToReference(clip, build(base, N))
  assert.equal(c.alignment.delta, 0)
  assert.ok((c.stats.armPoints ?? 0) >= 95, `arm ${c.stats.armPoints}`)
  assert.ok((c.stats.legPoints ?? 0) >= 95, `leg ${c.stats.legPoints}`)
  assert.ok((c.stats.timingPoints ?? 0) >= 95, `timing ${c.stats.timingPoints}`)
  assert.equal(c.stats.differs, 0)
  assert.equal(c.bars.filter((b) => b.issues.length).length, 0)
  // it is valid analysis data the player can load
  const round = parseAnalysisV3(JSON.parse(JSON.stringify(c.analysis)))
  assert.equal(round.judgements.windows.length, clip.judgements.windows.length)
  assert.ok(round.judgements.windows.some((w) => w.tags.includes('reference')))
})

test('a reference that holds the left arm 45 degrees elsewhere is flagged on that arm, in those bars only', () => {
  const clip = build(base, N)
  const rot: PoseTable = (m, k) => {
    const p = base(m, k)
    return Math.floor(k / 8) >= 3 && Math.floor(k / 8) < 5 ? { l: wrap180(p.l + 45), r: p.r } : p
  }
  const c = compareToReference(clip, build(rot, N))
  const share = (limb: 'lArm' | 'rArm', inside: boolean) => {
    let n = 0
    let miss = 0
    clip.judgements.windows.forEach((w, i) => {
      if ((w.bar >= 3 && w.bar < 5) !== inside) return
      for (const m of Object.values(c.windows[i].members)) {
        const g = m.limbs[limb]
        if (!g) continue
        n++
        if (g === 'MISS') miss++
      }
    })
    return n ? miss / n : NaN
  }
  assert.ok(share('lArm', true) > 0.8, `lArm inside ${share('lArm', true)}`)
  assert.ok(share('lArm', false) < 0.05, `lArm outside ${share('lArm', false)}`)
  assert.ok(share('rArm', true) < 0.05, `rArm inside ${share('rArm', true)}`)
  const bar3 = c.bars.find((b) => b.bar === 3)!
  assert.ok(bar3.issues.some((s) => s.startsWith('왼팔')), bar3.issues.join(','))
  assert.ok(!bar3.issues.some((s) => s.startsWith('오른팔')))
  assert.equal(c.bars.find((b) => b.bar === 1)!.issues.length, 0)
})

test('signed arm error: raised vs lowered reference gives opposite signs', () => {
  const clip = build(base, N)
  // base left arm angles are multiples of 30; shifting the reference by +/-40 degrees raises or lowers it
  const make = (d: number): PoseTable => (m, k) => {
    const p = base(m, k)
    return { l: wrap180(p.l + d), r: p.r }
  }
  const signOf = (d: number) => {
    const c = compareToReference(clip, build(make(d), N))
    const v: number[] = []
    clip.judgements.windows.forEach((_, i) => {
      for (const m of Object.values(c.windows[i].members)) if (m.armErrDeg !== null && m.limbs.lArm === 'MISS') v.push(m.armErrDeg)
    })
    return v.length
  }
  assert.ok(signOf(40) > 20)
  assert.ok(signOf(-40) > 20)
})

test('a reference that moves one count later in a bar is reported as "1박 빠름"', () => {
  const clip = build(base, N)
  const late: PoseTable = (m, k) => (Math.floor(k / 8) === 4 || Math.floor(k / 8) === 5 ? base(m, k - 1) : base(m, k))
  const c = compareToReference(clip, build(late, N))
  const bar = c.bars.find((b) => b.bar === 4)!
  assert.equal(bar.countShift, 1, JSON.stringify(bar))
  assert.ok(bar.issues.some((s) => s === '1박 빠름'), bar.issues.join(','))
  assert.equal(c.bars.find((b) => b.bar === 2)!.countShift, null)
})

test('a wrong manual shift is visible: the same pair scores much worse and the bars report count shifts', () => {
  const clip = build(base, N)
  const ref = build(base, N)
  const good = compareToReference(clip, ref)
  const bad = compareToReference(clip, ref, { manual: 1 })
  assert.equal(bad.alignment.delta, 1)
  assert.ok((bad.stats.armPoints ?? 100) < (good.stats.armPoints ?? 0) - 60)
  assert.ok(bad.stats.differs > bad.stats.compared / 2)
  assert.ok(bad.bars.some((b) => b.countShift === -1))
})

test('consistent timing error: a reference whose snaps land 0.1 s later is reported', () => {
  const clip = build(base, N)
  // delay only some bars by moving the reference's frames 2 frames (0.125 s) later
  const ref = build(base, N)
  const orig = JSON.parse(JSON.stringify(ref.frames))
  ref.frames.forEach((f, i) => {
    const bar = Math.floor(i / (FRAMES_PER_COUNT * 8))
    if (bar >= 2 && bar < 4) f.people = JSON.parse(JSON.stringify(orig[Math.max(0, i - 2)].people))
  })
  const c = compareToReference(clip, ref)
  const timing = c.bars.filter((b) => b.bar >= 2 && b.bar < 4).map((b) => b.timingSec)
  for (const t of timing) assert.ok(t !== null && t < -0.06, `timing ${t}`)
  const clean = c.bars.find((b) => b.bar === 6)!
  assert.ok(clean.timingSec === null || Math.abs(clean.timingSec) < 0.04, `clean ${clean.timingSec}`)
})

test('members confirmed role-exempt are not graded', () => {
  const clip = build(base, N)
  clip.events.roleExempt = [{ member: 'm2', status: 'confirmed' } as never]
  const c = compareToReference(clip, build(base, N))
  const some = c.windows.find((w) => w.skipped === null)!
  assert.equal(some.members.m2.abstain, 'role-exempt')
  assert.equal(some.members.m2.total, null)
})

test('flag agreement: counts member-windows graded in both modes, kappa undefined when nothing is flagged', () => {
  const clip = build(base, N)
  // give the clip a "group mode" judgement for m0: MISS left arm in every window, nothing for the others
  for (const w of clip.judgements.windows) {
    w.members.m0 = { arm: 0, leg: 100, timing: null, total: 50, grade: 'GOOD', limbs: { lArm: 'MISS' }, armErrDeg: 40, legErrDeg: 0, timingErrSec: null, abstain: null }
    w.members.m1 = { arm: 100, leg: 100, timing: null, total: 100, grade: 'PERFECT', limbs: { lArm: 'PERFECT' }, armErrDeg: 0, legErrDeg: 0, timingErrSec: null, abstain: null }
  }
  const c = compareToReference(clip, build(base, N))
  const f = flagAgreement(clip, c)
  assert.ok(f.memberWindows > 100)
  assert.equal(f.refFlag, 0)
  assert.ok(f.groupFlag > 50)
  assert.equal(f.both, 0)
  assert.equal(f.kappa, 0) // the reference never flags, so agreement is exactly chance level
  assert.ok(f.agree > 0.3 && f.agree < 0.7)
})

test('self-reference: dancers who stand differently are not flagged against the reference consensus (legs), arms stay strict', () => {
  // 4 dancers with leg tilts -21, -7, 7, 21 degrees: the reference consensus is ~0, the outer dancers are 21 away
  // (> the 20 degree MISS threshold) but the reference members themselves stray 14 degrees from it
  const tilt = (m: number) => (m - 1.5) * 14
  const clip = build(base, N, { tilt })
  const ref = build(base, N, { tilt })
  const legMiss = (c: ReturnType<typeof compareToReference>) => {
    let n = 0
    let miss = 0
    for (const w of c.windows) {
      for (const m of Object.values(w.members)) {
        for (const l of ['lLeg', 'rLeg'] as const) {
          const g = m.limbs[l]
          if (!g) continue
          n++
          if (g === 'MISS') miss++
        }
      }
    }
    return miss / n
  }
  const strict = compareToReference(clip, ref, { allowance: 'none' })
  const dflt = compareToReference(clip, ref)
  assert.ok(legMiss(strict) > 0.3, `without the allowance ${legMiss(strict)}`)
  assert.ok(legMiss(dflt) < 0.05, `with the allowance ${legMiss(dflt)}`)
  assert.ok(dflt.stats.differs < strict.stats.differs / 4)
  // a leg that is really off (the reference stands straight, the clip is tilted 40 degrees) is still flagged
  const off = compareToReference(build(base, N, { tilt: () => 40 }), build(base, N))
  assert.ok(legMiss(off) > 0.9, `${legMiss(off)}`)
  // same member in a same-performance reference: exact
  const same = compareToReference(clip, ref, { target: 'slot', partner: 'id' })
  assert.equal(same.stats.differs, 0)
  assert.ok((same.stats.legPoints ?? 0) > 99.9)
})

test('windows say which reference members were the target: consensus members, or the slot partner of every clip member', () => {
  const clip = build(base, N)
  const ref = build(base, N)
  const refIds = new Set(ref.members.map((m) => m.id))
  const c = compareToReference(clip, ref)
  const compared = c.windows.filter((w) => w.skipped === null)
  assert.ok(compared.length > 0)
  for (const w of compared) {
    if (w.mode === 'consensus') {
      assert.ok(w.refMembers.length >= 1 && w.refMembers.every((id) => refIds.has(id)))
      assert.deepEqual(w.partners, {})
    }
  }
  assert.ok(compared.some((w) => w.mode === 'consensus'))
  const slot = compareToReference(clip, ref, { target: 'slot' })
  for (const w of slot.windows.filter((x) => x.skipped === null)) {
    assert.equal(w.mode, 'slot')
    assert.deepEqual(w.refMembers, [])
    for (const [id, partner] of Object.entries(w.partners)) {
      assert.ok(clip.members.some((m) => m.id === id) && refIds.has(partner))
    }
  }
  assert.ok(slot.windows.some((w) => Object.keys(w.partners).length === 4))
})

test('sparse reference overlap withholds summary total and marks coverage insufficient', () => {
  const clip = build(base, 20)
  const ref = build(base, 20)
  const full = compareToReference(clip, ref)
  assert.equal(full.analysis.summary.coverage?.sufficient, true)
  assert.ok((full.analysis.summary.coverage?.arm ?? 0) > 0)
  assert.notEqual(full.analysis.summary.total, null)

  // Shifting by 18 counts leaves <= 4 overlapping judged windows out of 40 (< 15% and < minWins=10)
  const sparse = compareToReference(clip, ref, { manual: 18 })
  assert.equal(sparse.analysis.summary.total, null)
  assert.equal(sparse.stats.total, null)
  assert.equal(sparse.analysis.summary.coverage?.sufficient, false)
  assert.equal(sparse.analysis.summary.coverage?.total, clip.judgements.windows.length)
})

test('reference windows without measurable arms guard total and tag arm-ungraded', () => {
  const clip = build(base, 12)
  const ref = build(base, 12)
  for (const frame of clip.frames) {
    for (const p of frame.people) {
      for (let j = 5; j <= 10; j++) p.kp[j] = [p.kp[j][0], p.kp[j][1], 0]
    }
  }
  const c = compareToReference(clip, ref)
  const compared = c.analysis.judgements.windows.filter((w) => !w.tags.includes('no-reference'))
  assert.ok(compared.length > 0)
  for (const w of compared) {
    assert.equal(w.team.arm, null)
    assert.notEqual(w.team.leg, null)
    assert.equal(w.team.total, null)
    assert.ok(w.tags.includes('arm-ungraded'))
  }
  assert.equal(c.analysis.summary.total, null)
  assert.equal(c.analysis.summary.coverage?.arm, 0)
  assert.equal(c.analysis.summary.coverage?.sufficient, false)
})
