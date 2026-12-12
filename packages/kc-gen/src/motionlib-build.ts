import {
  MOTION_LIB_SCHEMA,
  POSE_ARM_ANGLES,
  ROUTINE_POSES,
  mirrorMotionFrame,
  mirrorRoutinePose,
  curatedLabel,
  snippetVerdict,
  type AnalysisV3,
  type MotionFrame,
  type MotionKeypoint,
  type MotionCuration,
  type MotionLibrary,
  type MotionMove,
  type MotionSnippet,
  type RoutinePose,
} from "../../shared-domain/src/index.ts";

/**
 * PROVISIONAL real-motion library builder (development stand-in for the analyzer's `kc-analyze motionlib`, A8).
 *
 * Cuts one-beat windows `[beat - 0.25 p, beat + 0.75 p]` per member from the real COCO-17 keypoints of analysed
 * corpus clips, normalises them per the `kc-motion-lib-v1` contract (hip-mid root, torso = 1, y up), keeps
 * high-confidence front-facing ones, labels each with the nearest of the 16 poses by arm angles and detects
 * when its snap lands. Nothing here is validated against ground truth.
 */

export interface BuildOptions {
  stepsPerBeat?: number;
  /** minimum torso length in source pixels (smaller people are too noisy) */
  minTorsoPx?: number;
  /** at most this many snippets per move */
  perMove?: number;
  /** max mean arm-angle distance (deg) to call a snippet "that pose" */
  maxLabelDeg?: number;
  /** keep a snippet only if its quality is at least this */
  minQuality?: number;
  /** leave-one-out consensus: max arm-angle distance (deg) to the closest other member on the same beat */
  maxLooDeg?: number;
  /** with fewer than 3 members to compare against on that beat, only snippets with at least this quality are kept */
  loneQuality?: number;
}

/** Build options plus the optional human review (`kc-motion-curation-v1`, kept out of the numeric defaults). */
export interface BuildInput extends BuildOptions {
  /** rejected snippets (and bulk-excluded members/clips) are left out, approved ones bypass the label and consensus filters and are kept first */
  curation?: MotionCuration;
}

const DEFAULTS: Required<BuildOptions> = { stepsPerBeat: 12, minTorsoPx: 40, perMove: 40, maxLabelDeg: 30, minQuality: 0.55, maxLooDeg: 40, loneQuality: 0.85 };
const LEAD = 0.25;

type Frame17 = MotionKeypoint[];

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Track {
  t: number[];
  kp: [number, number, number][][];
}

/** Per-member time series of normalised image keypoints (x, y in 0..1, y down). */
export function memberTracks(analysis: AnalysisV3): Map<string, Track> {
  const tracks = new Map<string, Track>();
  for (const member of analysis.members) tracks.set(member.id, { t: [], kp: [] });
  for (const frame of analysis.frames) {
    for (const person of frame.people) {
      const track = tracks.get(person.id);
      if (!track || person.occluded || person.kp.length !== 17) continue;
      track.t.push(frame.t);
      track.kp.push(person.kp.map((k) => [k[0], k[1], k[2]] as [number, number, number]));
    }
  }
  return tracks;
}

/** Linear interpolation of a track at time t; null when t is outside it or the neighbours are > maxGap apart. */
export function sampleTrack(track: Track, t: number, maxGap = 0.2): [number, number, number][] | null {
  const n = track.t.length;
  if (n < 2 || t < track.t[0] || t > track.t[n - 1]) return null;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track.t[mid] <= t) lo = mid;
    else hi = mid;
  }
  const gap = track.t[hi] - track.t[lo];
  if (gap > maxGap) return null;
  const s = gap > 0 ? (t - track.t[lo]) / gap : 0;
  const a = track.kp[lo];
  const b = track.kp[hi];
  return a.map((p, i) => [p[0] + (b[i][0] - p[0]) * s, p[1] + (b[i][1] - p[1]) * s, Math.min(p[2], b[i][2])] as [number, number, number]);
}

const SH = [5, 6];
const HIP = [11, 12];
const mid = (f: ArrayLike<ArrayLike<number>>, ids: number[]): [number, number] => [(f[ids[0]][0] + f[ids[1]][0]) / 2, (f[ids[0]][1] + f[ids[1]][1]) / 2];
const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Normalises image-space frames (pixels, y down) to hip-mid root, torso = 1, y up. Returns null for degenerate torsos. */
export function normaliseFrames(frames: Frame17[], minTorsoPx: number): { frames: MotionFrame[]; torsoPx: number } | null {
  const lens = frames.map((f) => dist(mid(f, SH), mid(f, HIP)));
  const torso = median(lens);
  if (!(torso >= minTorsoPx)) return null;
  const out = frames.map((f) => {
    const [hx, hy] = mid(f, HIP);
    return f.map((p) => [(p[0] - hx) / torso, -(p[1] - hy) / torso, p[2]] as MotionKeypoint);
  });
  return { frames: out, torsoPx: torso };
}

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Audience-view arm angles (deg; 0 = viewer right, 90 = up) of a normalised frame; arm side is decided by image position. */
export function armAnglesOf(frame: MotionFrame): { leftUpper: number; leftForearm: number; rightUpper: number; rightForearm: number } {
  const arm = (s: number, e: number, w: number) => ({
    upper: (Math.atan2(frame[e][1] - frame[s][1], frame[e][0] - frame[s][0]) * 180) / Math.PI,
    fore: (Math.atan2(frame[w][1] - frame[e][1], frame[w][0] - frame[e][0]) * 180) / Math.PI,
  });
  const a = arm(5, 7, 9);
  const b = arm(6, 8, 10);
  // viewer-left arm = the one whose shoulder has the smaller x
  const [left, right] = frame[5][0] <= frame[6][0] ? [a, b] : [b, a];
  return { leftUpper: left.upper, leftForearm: left.fore, rightUpper: right.upper, rightForearm: right.fore };
}

export function poseDistanceDeg(frame: MotionFrame, pose: RoutinePose): number {
  const have = armAnglesOf(frame);
  const want = POSE_ARM_ANGLES[pose];
  return (
    (Math.abs(wrap180(have.leftUpper - want.leftUpper)) +
      Math.abs(wrap180(have.leftForearm - want.leftForearm)) +
      Math.abs(wrap180(have.rightUpper - want.rightUpper)) +
      Math.abs(wrap180(have.rightForearm - want.rightForearm))) /
    4
  );
}

export function nearestPose(frame: MotionFrame): { pose: RoutinePose; deg: number } {
  let best: RoutinePose = "neutral";
  let bestDeg = Infinity;
  for (const pose of ROUTINE_POSES) {
    const d = poseDistanceDeg(frame, pose);
    if (d < bestDeg) {
      bestDeg = d;
      best = pose;
    }
  }
  return { pose: best, deg: bestDeg };
}

const averageFrame = (frames: MotionFrame[]): MotionFrame =>
  frames[0].map((_, j) => [mean(frames.map((f) => f[j][0])), mean(frames.map((f) => f[j][1])), mean(frames.map((f) => f[j][2]))] as MotionKeypoint);

/**
 * Fraction of the window at which the arms come to rest after the fastest movement (the "landing" of the snap),
 * clamped to a plausible range; 0.25 (landing on the beat) when nothing moves.
 */
export function detectSnapAt(frames: MotionFrame[]): number {
  const arms = [7, 8, 9, 10];
  const speed = frames.slice(1).map((f, i) => arms.reduce((s, j) => s + Math.hypot(f[j][0] - frames[i][j][0], f[j][1] - frames[i][j][1]), 0));
  const peak = Math.max(...speed);
  if (peak < 0.25) return 0.25;
  const peakAt = speed.indexOf(peak);
  let land = peakAt;
  while (land < speed.length - 1 && speed[land] > 0.3 * peak) land++;
  const fraction = (land + 1) / (frames.length - 1);
  return clamp(Math.round(fraction * 100) / 100, 0.25, 0.6);
}

/** 0..1 quality from confidence, front-facing proportions and hold steadiness. */
export function snippetQuality(frames: MotionFrame[]): number {
  const body = [0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  const frameConf = frames.map((f) => mean(body.map((j) => f[j][2])));
  if (Math.min(...frameConf) < 0.35) return 0;
  const shoulderW = median(frames.map((f) => dist(f[5], f[6])));
  if (shoulderW < 0.45 || shoulderW > 1.15) return 0;
  // a person turning side-on (narrow shoulders or hips in any frame) cannot be drawn as a frontal silhouette
  if (Math.min(...frames.map((f) => dist(f[5], f[6]))) < 0.38) return 0;
  if (Math.min(...frames.map((f) => dist(f[11], f[12]))) < 0.16) return 0;
  const legFrame = frames.flatMap((f) => [dist(f[11], f[13]), dist(f[12], f[14]), dist(f[13], f[15]), dist(f[14], f[16])]);
  if (Math.min(...legFrame) < 0.3 || Math.max(...legFrame) > 1.5) return 0;
  const upperArm = median(frames.flatMap((f) => [dist(f[5], f[7]), dist(f[6], f[8])]));
  const foreArm = median(frames.flatMap((f) => [dist(f[7], f[9]), dist(f[8], f[10])]));
  const thigh = median(frames.flatMap((f) => [dist(f[11], f[13]), dist(f[12], f[14])]));
  if (upperArm < 0.35 || upperArm > 1.0 || foreArm < 0.3 || foreArm > 0.95 || thigh < 0.55 || thigh > 1.5) return 0;
  const hold = frames.slice(Math.floor(frames.length / 2));
  const jitter = mean(hold.slice(1).map((f, i) => mean([7, 8, 9, 10].map((j) => Math.hypot(f[j][0] - hold[i][j][0], f[j][1] - hold[i][j][1])))));
  const calm = Math.exp(-jitter / 0.06);
  return clamp(0.65 * mean(frameConf) + 0.35 * calm, 0, 1);
}

export interface ProvisionalReport {
  clips: number;
  windows: number;
  rejected: { torso: number; incomplete: number; quality: number; unlabeled: number; disagree: number; unverified: number; curated: number };
  /** approved snippets that made it into the library */
  approved: number;
  moves: { id: string; pose: string; snippets: number; clips: number }[];
}

interface Candidate {
  pose: RoutinePose;
  snippet: MotionSnippet;
  /** mean hold frame, for the leave-one-out agreement check */
  hold: MotionFrame;
  /** clip + beat the window was cut at: members of the same group danced the same count */
  group: string;
  /** a human approved (or relabelled) it: skips the label threshold and the consensus filter, is picked first */
  approved: boolean;
}

const ARM_KEYS = ["leftUpper", "leftForearm", "rightUpper", "rightForearm"] as const;

/** Mean absolute arm-angle difference (deg) between two frames. */
export function armDistanceDeg(a: MotionFrame, b: MotionFrame): number {
  const x = armAnglesOf(a);
  const y = armAnglesOf(b);
  return mean(ARM_KEYS.map((k) => Math.abs(wrap180(x[k] - y[k]))));
}

/**
 * Leave-one-out agreement: distance of `frame` to the closest of the OTHER members' frames on the same beat,
 * also trying their mirror images (mirror / alternating patterns). Infinity when nobody else is there.
 */
export function looDistanceDeg(frame: MotionFrame, others: MotionFrame[]): number {
  let best = Infinity;
  for (const o of others) best = Math.min(best, armDistanceDeg(frame, o), armDistanceDeg(frame, mirrorMotionFrame(o)));
  return best;
}

/** Builds the provisional library from analysed clips that have a measured beat grid. */
export function buildProvisionalLibrary(
  clips: { clipId: string; analysis: AnalysisV3 }[],
  options: BuildInput = {},
): { library: MotionLibrary; report: ProvisionalReport } {
  const { curation, ...numeric } = options;
  const o = { ...DEFAULTS, ...Object.fromEntries(Object.entries(numeric).filter(([, v]) => v !== undefined)) } as Required<BuildOptions>;
  const report: ProvisionalReport = { clips: 0, windows: 0, rejected: { torso: 0, incomplete: 0, quality: 0, unlabeled: 0, disagree: 0, unverified: 0, curated: 0 }, approved: 0, moves: [] };
  const candidates: Candidate[] = [];
  const sequences = new Map<string, (RoutinePose | null)[]>();
  const sources: MotionLibrary["sources"] = [];

  for (const { clipId, analysis } of clips) {
    const beats = analysis.audio.beats;
    if (beats.length < 16) continue;
    report.clips++;
    sources.push({ clipId, title: analysis.source.title ?? clipId, bpm: analysis.audio.bpm });
    const W = analysis.source.width;
    const H = analysis.source.height;
    const tracks = memberTracks(analysis);
    for (const [member, track] of tracks) {
      const sequence: (RoutinePose | null)[] = [];
      for (let i = 0; i + 1 < beats.length; i++) {
        const b = beats[i];
        const p = beats[i + 1] - b;
        if (p < 0.25 || p > 0.7) continue;
        const start = b - LEAD * p;
        const px: Frame17[] = [];
        let ok = true;
        for (let f = 0; f <= o.stepsPerBeat && ok; f++) {
          const s = sampleTrack(track, start + (f * p) / o.stepsPerBeat);
          if (!s) ok = false;
          else px.push(s.map((k) => [k[0] * W, k[1] * H, k[2]] as MotionKeypoint));
        }
        if (!ok) {
          report.rejected.incomplete++;
          sequence.push(null);
          continue;
        }
        report.windows++;
        const norm = normaliseFrames(px, o.minTorsoPx);
        if (!norm) {
          report.rejected.torso++;
          sequence.push(null);
          continue;
        }
        const quality = snippetQuality(norm.frames);
        if (quality < o.minQuality) {
          report.rejected.quality++;
          sequence.push(null);
          continue;
        }
        const holdFrames = norm.frames.slice(Math.ceil(o.stepsPerBeat * 0.45));
        const id = `${clipId}:${member}:${b.toFixed(2)}`;
        const verdict = curation ? snippetVerdict(curation, { id, clipId, member }) : "pending";
        if (verdict === "rejected") {
          report.rejected.curated++;
          sequence.push(null);
          continue;
        }
        const approved = verdict === "approved";
        const human = curation ? curatedLabel(curation, id) : null;
        const label = human ? { pose: human, deg: 0 } : nearestPose(averageFrame(holdFrames));
        if (label.deg > o.maxLabelDeg && !approved) {
          report.rejected.unlabeled++;
          sequence.push(null);
          continue;
        }
        sequence.push(label.pose);
        candidates.push({
          pose: label.pose,
          hold: averageFrame(holdFrames),
          group: `${clipId}@${i}`,
          approved,
          snippet: {
            ...(approved ? { approved: true as const } : {}),
            id,
            clipId,
            member,
            t0: Math.round(start * 1000) / 1000,
            t1: Math.round((start + p) * 1000) / 1000,
            quality: Math.round(quality * 1000) / 1000,
            snapAt: detectSnapAt(norm.frames),
            kp: norm.frames.map((f) => f.map((k) => [Math.round(k[0] * 1000) / 1000, Math.round(k[1] * 1000) / 1000, Math.round(k[2] * 100) / 100] as MotionKeypoint)),
          },
        });
      }
      sequences.set(`${clipId}:${member}`, sequence);
    }
  }

  // leave-one-out consensus: a pose the others on the same beat do not resemble (even mirrored) is most likely a tracking error
  const groups = new Map<string, Candidate[]>();
  for (const c of candidates) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  const accepted: Candidate[] = [];
  for (const members of groups.values()) {
    for (const c of members) {
      const others = members.filter((m) => m !== c).map((m) => m.hold);
      if (c.approved) accepted.push(c);
      else if (others.length >= 2) {
        if (looDistanceDeg(c.hold, others) <= o.maxLooDeg) accepted.push(c);
        else report.rejected.disagree++;
      } else if (c.snippet.quality >= o.loneQuality) accepted.push(c);
      else report.rejected.unverified++;
    }
  }

  // best snippets per pose, spread over clips/members
  const byPose = new Map<RoutinePose, Candidate[]>();
  for (const c of accepted) byPose.set(c.pose, [...(byPose.get(c.pose) ?? []), c]);
  const moves: MotionMove[] = [];
  for (const pose of ROUTINE_POSES) {
    // human-approved snippets first, then by quality
    const all = (byPose.get(pose) ?? []).sort((a, b) => Number(b.approved) - Number(a.approved) || b.snippet.quality - a.snippet.quality);
    if (all.length === 0) continue;
    const perMember = new Map<string, number>();
    const picked: MotionSnippet[] = [];
    for (const c of all) {
      // the caps only limit the automatic picks: a human-approved snippet (they sort first) is never dropped
      if (!c.approved && picked.length >= o.perMove) break;
      const key = `${c.snippet.clipId}:${c.snippet.member}`;
      const used = perMember.get(key) ?? 0;
      if (!c.approved && used >= Math.max(3, Math.ceil(o.perMove / 6))) continue;
      perMember.set(key, used + 1);
      if (c.approved) report.approved++;
      picked.push(c.snippet);
    }
    const mirror = mirrorRoutinePose(pose);
    moves.push({
      id: `${pose}-hold`,
      label: pose,
      pose,
      kind: "hold",
      beats: 1,
      mirrorOf: mirror !== pose ? `${mirror}-hold` : null,
      snippets: picked,
    });
    report.moves.push({ id: `${pose}-hold`, pose, snippets: picked.length, clips: new Set(picked.map((s) => s.clipId)).size });
  }
  const have = new Set(moves.map((m) => m.id));
  for (const m of moves) if (m.mirrorOf && !have.has(m.mirrorOf)) m.mirrorOf = null;

  const transitionCounts = new Map<string, number>();
  for (const seq of sequences.values()) {
    for (let i = 1; i < seq.length; i++) {
      if (seq[i - 1] === null || seq[i] === null) continue;
      const key = `${seq[i - 1]}-hold>${seq[i]}-hold`;
      transitionCounts.set(key, (transitionCounts.get(key) ?? 0) + 1);
    }
  }
  const transitions = [...transitionCounts.entries()]
    .map(([key, count]) => {
      const [from, to] = key.split(">");
      return { from, to, count };
    })
    .filter((t) => have.has(t.from) && have.has(t.to));

  const library: MotionLibrary = {
    schema: MOTION_LIB_SCHEMA,
    createdAt: new Date().toISOString(),
    stepsPerBeat: o.stepsPerBeat,
    sources,
    moves,
    transitions,
    provisional: true,
  };
  return { library, report };
}
