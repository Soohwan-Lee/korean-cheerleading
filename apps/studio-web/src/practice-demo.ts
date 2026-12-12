import {
  BAR_COUNTS,
  POSE_ARM_ANGLES,
  POSE_KINEMATICS,
  alternatePoseFor,
  expandRoutine,
  formationPositions,
  interpolateArmAngles,
  mirrorRoutinePose,
  type CvOverlayDancer,
  type CvOverlayFrame,
  type Routine,
  type RoutineFormationObservation,
  type RoutinePose,
  type RoutineSessionCellObservation,
  type StagePoint,
} from '../../../packages/shared-domain/src/index.ts';
import { figureJoints, type FigureJoints } from './figure.ts';

/**
 * “예시 연습 결과” — a deterministic synthetic rehearsal for the current routine so first-time users
 * can see the coaching flow without their own video. Clearly labelled as an example in the UI.
 */

export const DEMO_FPS = 12;
const FRAME_ASPECT = 16 / 9;

export interface PracticeDemo {
  observations: (RoutineSessionCellObservation | null)[][];
  formationObservations: RoutineFormationObservation[];
  overlayFrames: CvOverlayFrame[];
  /** Video-time (seconds) of count 1 — 0 for the synthetic clip. */
  startSeconds: number;
  bpm: number;
}

type Kp = [number, number, number];

/**
 * COCO-17 keypoints (normalized 0..1, y down) from figure joints. COCO “left” is the performer's
 * left, which is the viewer's right for a dancer facing the camera.
 */
export function cocoFromJoints(j: FigureJoints, cx: number, footY: number, unit: number, armConfidence = 0.92): Kp[] {
  const P = (x: number, y: number, c = 0.92): Kp => [
    Math.round((cx + (x * unit) / FRAME_ASPECT) * 10_000) / 10_000,
    Math.round((footY + y * unit) * 10_000) / 10_000,
    c,
  ];
  const h = j.head;
  return [
    P(h.x, h.y + 2),
    P(h.x + 3.5, h.y - 2),
    P(h.x - 3.5, h.y - 2),
    P(h.x + 9, h.y),
    P(h.x - 9, h.y),
    P(j.shoulderR.x, j.shoulderR.y),
    P(j.shoulderL.x, j.shoulderL.y),
    P(j.elbowR.x, j.elbowR.y, armConfidence),
    P(j.elbowL.x, j.elbowL.y, armConfidence),
    P(j.wristR.x, j.wristR.y, armConfidence),
    P(j.wristL.x, j.wristL.y, armConfidence),
    P(j.hipR.x, j.hipR.y),
    P(j.hipL.x, j.hipL.y),
    P(j.kneeR.x, j.kneeR.y),
    P(j.kneeL.x, j.kneeL.y),
    P(j.footR.x, j.footR.y),
    P(j.footL.x, j.footL.y),
  ];
}

function placeInFrame(p: StagePoint): { cx: number; footY: number; unit: number } {
  const depth = Math.max(0, Math.min(1, p.y));
  return {
    cx: 0.5 + p.x * (0.4 - depth * 0.1),
    footY: 0.9 - depth * 0.26,
    unit: 0.0027 - depth * 0.0008,
  };
}

export function buildPracticeDemo(routine: Routine): PracticeDemo {
  const expanded = expandRoutine(routine);
  const n = routine.members.length;
  const total = expanded.totalCounts;
  const beatMs = 60_000 / routine.bpm;

  const observations: (RoutineSessionCellObservation | null)[][] = expanded.cells.map((row, m) =>
    row.map((cell, g) => (cell ? { pose: cell.pose, timingOffsetMs: (((m + g) % 5) - 2) * 14, confidence: 0.93 } : null)),
  );

  const chorusIdx = routine.bars.findIndex((b) => b.section === 'chorus');
  const chorusBar = chorusIdx >= 0 ? chorusIdx : Math.min(2, routine.bars.length - 1);
  const chorusStart = chorusBar * BAR_COUNTS;
  const set = (m: number, g: number, patch: RoutineSessionCellObservation) => {
    if (m < n && g < total && observations[m][g]) observations[m][g] = { ...observations[m][g], ...patch };
  };

  // 1) Wrong arm shape on a chorus hit
  const planned = expanded.cells[0][chorusStart + 3];
  if (planned) {
    const wrong = alternatePoseFor(planned.pose);
    set(0, chorusStart + 3, { pose: wrong === planned.pose ? 't' : wrong, timingOffsetMs: -130 });
  }
  // 2) Occluded by a teammate → engine abstains
  set(1, chorusStart + 4, { pose: 'neutral', occluded: true, confidence: 0.35, timingOffsetMs: 220 });
  // 3) A mirrored mistake in the opening bar
  if (n > 2) {
    for (const g of [2, 6]) {
      const c = expanded.cells[2][g];
      if (c && mirrorRoutinePose(c.pose) !== c.pose) set(2, g, { pose: mirrorRoutinePose(c.pose) });
      else if (c) set(2, g, { pose: c.pose === 'high-v' ? 't' : 'high-v' });
    }
  }
  // 4) Late hit
  set(n - 1, 5, { timingOffsetMs: 165 });
  // 5) Wave entries all late
  const canonBar = routine.bars.findIndex((b) => b.pattern === 'canon');
  if (canonBar >= 0) {
    const start = canonBar * BAR_COUNTS;
    for (let m = 0; m < n; m++) {
      for (let g = start; g < start + BAR_COUNTS; g++) {
        const c = expanded.cells[m][g];
        if (c && c.sourceBarIndex === canonBar && c.sourceCountInBar === 1) set(m, g, { timingOffsetMs: 150 });
      }
    }
  }
  // 6) Tracker unsure who is who
  if (n > 3) set(3, total - 6, { idSwitchRisk: true, confidence: 0.5 });

  const formationPts = formationPositions(routine.bars[chorusBar].formation, n).map((p) => ({ ...p }));
  if (n > 1) formationPts[n - 1] = { x: Math.max(-0.95, formationPts[n - 1].x - 0.2), y: formationPts[n - 1].y };
  const formationObservations: RoutineFormationObservation[] = [
    { barIndex: chorusBar, observedPositions: formationPts, arrivalOffsetMs: 140 },
  ];

  // Synthetic skeleton frames that actually perform the observed (imperfect) poses
  const overlayFrames: CvOverlayFrame[] = [];
  const frameCount = Math.ceil(((total + 0.5) * beatMs * DEMO_FPS) / 1000);
  const observedPose = (m: number, g: number): RoutinePose | null =>
    observations[m][g]?.pose ?? expanded.cells[m][g]?.pose ?? null;

  for (let fi = 0; fi < frameCount; fi++) {
    const t = fi / DEMO_FPS;
    const dancers: CvOverlayDancer[] = [];
    for (let m = 0; m < n; m++) {
      const beatNow = (t * 1000) / beatMs;
      const kNow = Math.max(0, Math.min(total - 1, Math.floor(beatNow)));
      const offset = observations[m][Math.min(total - 1, kNow + 1)]?.timingOffsetMs ?? 0;
      const beat = beatNow - offset / beatMs;
      const k = Math.max(0, Math.min(total - 1, Math.floor(beat)));
      const phase = Math.max(0, Math.min(1, beat - k));
      const cell = expanded.cells[m][k];
      const fromPose = observedPose(m, k) ?? 'neutral';
      const toPose = k + 1 < total ? observedPose(m, k + 1) ?? fromPose : fromPose;
      const snap = POSE_KINEMATICS[toPose].snapWindowFraction;
      const st = phase <= 1 - snap ? 0 : (phase - (1 - snap)) / snap;
      const arms = fromPose === toPose ? POSE_ARM_ANGLES[fromPose] : interpolateArmAngles(fromPose, toPose, st);
      const pos = cell?.position ?? formationPositions(routine.bars[Math.floor(k / BAR_COUNTS)].formation, n)[m];
      const obs = observations[m][k];
      const occluded = obs?.occluded === true;
      const joints = figureJoints(arms, cell?.step ?? 'hold', phase, k);
      const place = placeInFrame(pos);
      const keypoints = cocoFromJoints(joints, place.cx, place.footY, place.unit, occluded ? 0.18 : 0.92);
      const xs = keypoints.map((p) => p[0]);
      const ys = keypoints.map((p) => p[1]);
      dancers.push({
        memberIndex: m,
        trackId: m + 1,
        label: routine.members[m],
        bbox: [Math.min(...xs) - 0.02, Math.min(...ys) - 0.03, Math.max(...xs) + 0.02, Math.max(...ys) + 0.01],
        keypoints,
        pose: occluded ? null : fromPose,
        occluded,
        idSwitchRisk: obs?.idSwitchRisk === true,
        confidence: occluded ? 0.35 : 0.9,
        leftUpperDeg: Math.round(arms.leftUpper),
        rightUpperDeg: Math.round(arms.rightUpper),
      });
    }
    overlayFrames.push({ frameIndex: fi, t: Math.round(t * 1000) / 1000, dancers });
  }

  return { observations, formationObservations, overlayFrames, startSeconds: 0, bpm: routine.bpm };
}
