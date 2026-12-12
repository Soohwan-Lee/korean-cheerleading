/**
 * Stage-level progress of a `kc-analyze video` run, read from the lines the analyzer already prints (no change to
 * the analyzer needed). What it prints, in order:
 *   [pose] 50/1922 frames  5.4 fps      every 50 frames while pose runs (also `[pose] quality=high ...`)
 *   [pose] {...timing...} provider=...  pose finished (then tracklets are built)
 *   [track] N tracklets
 *   [id] members=...                    identity resolution finished
 *   [floor] method=...                  (only when a floor was found/given)
 *   [audio] bpm=...                     beat analysis finished (silent when audio.json is cached)
 *   [analyze] windows=...               judgement finished
 *   [done] <path>                       analysis.json written
 * Stages that print nothing while running (video probe, model load, beat analysis) are inferred from the next line.
 */

export const STAGES = ['prepare', 'pose', 'track', 'id', 'beats', 'judge', 'write'] as const;
export type StageId = (typeof STAGES)[number];
export type StageState = 'pending' | 'running' | 'done' | 'skipped';

export const STAGE_LABEL: Record<StageId, string> = {
  prepare: '영상 읽기',
  pose: '포즈 추정',
  track: '사람 추적',
  id: '멤버 확인',
  beats: '박자 분석',
  judge: '판정',
  write: '저장',
};

export interface JobProgress {
  stages: Record<StageId, StageState>;
  poseDone: number;
  poseTotal: number;
  /** frames per second of the pose stage as printed by the analyzer */
  poseFps: number | null;
}

export function initialProgress(): JobProgress {
  return {
    stages: { prepare: 'running', pose: 'pending', track: 'pending', id: 'pending', beats: 'pending', judge: 'pending', write: 'pending' },
    poseDone: 0,
    poseTotal: 0,
    poseFps: null,
  };
}

/** Marks every stage before `stage` as finished (skipped when it never ran) and starts `stage`. */
function enter(p: JobProgress, stage: StageId) {
  const at = STAGES.indexOf(stage);
  STAGES.forEach((s, i) => {
    if (i < at && (p.stages[s] === 'pending' || p.stages[s] === 'running')) p.stages[s] = p.stages[s] === 'running' ? 'done' : 'skipped';
  });
  if (p.stages[stage] !== 'done') p.stages[stage] = 'running';
}

function finish(p: JobProgress, stage: StageId) {
  enter(p, stage);
  p.stages[stage] = 'done';
  const next = STAGES[STAGES.indexOf(stage) + 1];
  if (next && p.stages[next] === 'pending') p.stages[next] = 'running';
}

/** Feeds one output line into the progress (mutates and returns it). Unknown lines are ignored. */
export function applyLine(p: JobProgress, raw: string): JobProgress {
  const line = raw.trim();
  const frames = /^\[pose\]\s+(\d+)\/(\d+)\s+frames(?:\s+([\d.]+)\s+fps)?/.exec(line);
  if (frames) {
    enter(p, 'pose');
    p.poseDone = Number(frames[1]);
    p.poseTotal = Number(frames[2]);
    if (frames[3]) p.poseFps = Number(frames[3]);
    return p;
  }
  if (/^\[pose\]\s+(quality=high|cache parameters differ)/.test(line)) {
    enter(p, 'pose');
    return p;
  }
  if (/^\[pose\]\s+\{/.test(line)) {
    finish(p, 'pose'); // pose done, tracklets are being built
    return p;
  }
  if (/^\[track\]/.test(line)) {
    finish(p, 'track');
    return p;
  }
  if (/^\[id\]/.test(line)) {
    finish(p, 'id');
    return p;
  }
  if (/^\[floor\]/.test(line)) {
    enter(p, 'beats');
    return p;
  }
  if (/^\[audio\]/.test(line)) {
    finish(p, 'beats');
    return p;
  }
  if (/^\[analyze\]/.test(line)) {
    finish(p, 'judge');
    return p;
  }
  if (/^\[done\]/.test(line)) {
    finish(p, 'write');
    return p;
  }
  return p;
}

export interface Estimate {
  /** total expected wall time of the job in seconds */
  totalSec: number;
  remainingSec: number;
  /** 0..1 */
  fraction: number;
  basis: 'typical-speed' | 'measured-speed';
}

/** Cost of everything after pose (tracking, identity, beat analysis, judgement, writing), seconds: 5-20 s measured on this Mac (128 s and 36 s clips). */
export const REST_SEC = 20;

/**
 * Honest estimate: before pose starts, video length x analysis fps / typical pose speed (measured on this machine's
 * earlier runs); once pose prints its fps, the remaining frames at that speed. The rest is a constant.
 */
export function estimate(p: JobProgress, elapsedSec: number, ctx: { durationSec: number | null; analysisFps: number; typicalPoseFps: number }): Estimate | null {
  const stateDone = p.stages.write === 'done';
  if (stateDone) return { totalSec: elapsedSec, remainingSec: 0, fraction: 1, basis: 'measured-speed' };
  let totalFrames = p.poseTotal;
  if (!totalFrames && ctx.durationSec) totalFrames = Math.round(ctx.durationSec * ctx.analysisFps);
  if (!totalFrames) return null;
  const poseFps = p.poseFps && p.poseFps > 0 ? p.poseFps : ctx.typicalPoseFps;
  const poseCached = p.stages.pose === 'skipped';
  const poseFinished = p.stages.pose === 'done' || poseCached;
  const poseLeft = poseFinished ? 0 : Math.max(0, totalFrames - p.poseDone) / poseFps;
  let remainingSec = poseLeft + REST_SEC;
  if (poseFinished) {
    // after pose: count the stages that are still ahead
    const ahead = (['track', 'id', 'beats', 'judge', 'write'] as StageId[]).filter((s) => p.stages[s] !== 'done' && p.stages[s] !== 'skipped').length;
    remainingSec = (REST_SEC * ahead) / 5;
  }
  const totalSec = elapsedSec + remainingSec;
  return { totalSec, remainingSec, fraction: totalSec > 0 ? Math.min(0.99, elapsedSec / totalSec) : 0, basis: p.poseFps ? 'measured-speed' : 'typical-speed' };
}
