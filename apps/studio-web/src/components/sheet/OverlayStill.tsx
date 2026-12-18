'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { SheetShape } from '@kc/shared-domain';
import {
  GREEN_ARM_MAX_DIFF_DEG,
  armAgreesWithShape,
  armToPhoto,
  extractArm,
  ghostArm,
  isJudgeableShape,
  overlayConfidence,
  pickReference,
  wristArrow,
  type Arm,
  type BodyBones,
  type GhostArmResult,
  type OverlayReason,
  type Point2D,
  type ShapeVerdict,
} from '@/lib/sheet/ghost-arm';
import type { OverlayPoint } from '@/lib/sheet/overlay';
import type { PixelCrop, StillCropMode } from '@/lib/sheet/still';
import { nextRefPoseShown, overlayLook, refPoseToggleState, stillMetaUrl, stillUrl } from './feedback-ui';
import { Still, type StillSize, type StillTone } from './Still';
import f from './feedback.module.css';

export type OverlayKind = 'none' | 'own' | 'shape';

export interface OverlayStatus {
  kind: OverlayKind;
  arrow: boolean;
  /** Decision reason for whether the green reference arm was drawn. */
  reason: OverlayReason;
  /** The chosen 2D-verified reference member id (kept even if transfer to this member fails), else `null`. */
  refMember: string | null;
  /** True when reference candidates were checked and every evaluated candidate disagreed in 2D. */
  refRejected: boolean;
}

export interface StillMetaPayload {
  t: number;
  crop: PixelCrop;
  video: { width: number; height: number };
  out: { width: number; height: number };
  joints: string[];
  points: OverlayPoint[];
  bones?: BodyBones | null;
}

export interface ResolvedReference {
  member: string | null;
  verdict: ShapeVerdict | null;
  diffDeg: number | null;
  /** True when at least one candidate had valid metadata and every evaluated candidate disagreed in 2D. */
  rejected: boolean;
  meta: StillMetaPayload | null;
}

const FALLBACK_OUT = { width: 1, height: 1 };

interface ResolvedOverlay {
  key: string;
  out: { width: number; height: number };
  me: Arm | null;
  right: Arm | null;
  reason: OverlayReason;
  refMember: string | null;
  refRejected: boolean;
}

const COLOR_RIGHT = '#1f9d55';
const COLOR_ME = '#d64545';
const COLOR_TIMING = '#e8820c';
const COLOR_UNSURE = '#c9ced6';
const COLOR_OUTLINE = 'rgba(10, 14, 22, 0.85)';

const LINE_WIDTH = 4;
const OUTLINE_EXTRA = 3; // 1.5 px on each side -> 7 px dark line under 4 px colour line
const DOT_SIZE = 5;

const metaCache = new Map<string, Promise<StillMetaPayload | null>>();
const MAX_CACHE_ENTRIES = 240;

function isValidMeta(raw: unknown): raw is StillMetaPayload {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Record<string, unknown>;
  const crop = m.crop as Record<string, unknown> | undefined;
  const video = m.video as Record<string, unknown> | undefined;
  const out = m.out as Record<string, unknown> | undefined;
  return (
    typeof m.t === 'number' &&
    Boolean(crop && typeof crop.x === 'number' && typeof crop.y === 'number' && typeof crop.width === 'number' && typeof crop.height === 'number' && crop.width > 0 && crop.height > 0) &&
    Boolean(video && typeof video.width === 'number' && typeof video.height === 'number' && video.width > 0 && video.height > 0) &&
    Boolean(out && typeof out.width === 'number' && typeof out.height === 'number' && out.width > 0 && out.height > 0) &&
    Array.isArray(m.joints) &&
    Array.isArray(m.points)
  );
}

export function fetchStillMeta(url: string): Promise<StillMetaPayload | null> {
  const hit = metaCache.get(url);
  if (hit) return hit;
  if (metaCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = metaCache.keys().next().value;
    if (oldest !== undefined) metaCache.delete(oldest);
  }
  const promise = fetch(url)
    .then(async (res) => {
      if (!res.ok) {
        metaCache.delete(url);
        return null;
      }
      const json: unknown = await res.json();
      if (!isValidMeta(json)) {
        metaCache.delete(url);
        return null;
      }
      return json;
    })
    .catch(() => {
      metaCache.delete(url);
      return null;
    });
  metaCache.set(url, promise);
  return promise;
}

/** A 2D agreement close enough to draw the green arm from this reference. */
function isStrongAgree(verdict: ShapeVerdict | null, diffDeg: number | null): boolean {
  return verdict === 'agree' && diffDeg !== null && diffDeg <= GREEN_ARM_MAX_DIFF_DEG;
}

/**
 * Picks one reference candidate from `candidates` using only their 2D `still-meta` keypoints,
 * independent of any target member's joints or body scale. Prefers the first `'agree'` within
 * `GREEN_ARM_MAX_DIFF_DEG`, then the first looser `'agree'`, then the first `'unknown'`, and marks
 * `rejected: true` only when every evaluated candidate truly disagreed in 2D.
 */

export async function resolveReference({
  clipId,
  t,
  candidates,
  target,
  side,
  h = 480,
  crop = 'full',
}: {
  clipId: string;
  t: number;
  candidates: readonly string[];
  target: SheetShape | null;
  side: 'L' | 'R';
  h?: number;
  crop?: StillCropMode;
}): Promise<ResolvedReference> {
  if (candidates.length === 0) {
    return { member: null, verdict: null, diffDeg: null, rejected: false, meta: null };
  }
  const judgeable = isJudgeableShape(target);
  const verdicts: Record<string, ShapeVerdict | null> = {};
  const diffs = new Map<string, number | null>();
  const metas = new Map<string, StillMetaPayload>();
  for (const cand of candidates) {
    const refMeta = await fetchStillMeta(stillMetaUrl(clipId, t, cand, h, crop, side));
    if (!refMeta || refMeta.joints.length === 0) continue;
    const check = armAgreesWithShape(refMeta.points, refMeta.joints, refMeta.video, side, target);
    verdicts[cand] = check.verdict;
    diffs.set(cand, check.diffDeg);
    metas.set(cand, refMeta);
    // Stop fetching at the first candidate close enough for a green arm (or the first valid
    // candidate when the target is not a straight in-plane shape); a looser 'agree' keeps looking.
    if (!judgeable || isStrongAgree(check.verdict, check.diffDeg)) break;
  }
  // Prefer a candidate close enough for a green arm, then pickReference's order (agree, unknown).
  const strong = candidates.find((c) => isStrongAgree(verdicts[c] ?? null, diffs.get(c) ?? null));
  const picked = strong
    ? { member: strong, verdict: 'agree' as const, rejected: false }
    : pickReference(candidates, verdicts);
  return {
    member: picked.member,
    verdict: picked.verdict,
    diffDeg: picked.member ? (diffs.get(picked.member) ?? null) : null,
    rejected: picked.rejected,
    meta: picked.member ? (metas.get(picked.member) ?? null) : null,
  };
}

function armPoints(arm: Arm): Point2D[] {
  return arm.tip ? [arm.shoulder, arm.elbow, arm.wrist, arm.tip] : [arm.shoulder, arm.elbow, arm.wrist];
}

function polylineString(pts: readonly Point2D[]): string {
  return pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

function ArmPathGroup({
  arm,
  stroke,
  lineWidth,
  dotSize,
}: {
  arm: Arm;
  stroke: string;
  lineWidth: number;
  dotSize: number;
}) {
  const pts = armPoints(arm);
  return (
    <>
      <polyline
        points={polylineString(pts)}
        fill="none"
        stroke={stroke}
        strokeWidth={lineWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {pts.map(([x, y], idx) => (
        <line
          key={idx}
          x1={x.toFixed(1)}
          y1={y.toFixed(1)}
          x2={(x + 0.01).toFixed(1)}
          y2={y.toFixed(1)}
          stroke={stroke}
          strokeWidth={dotSize}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </>
  );
}

/**
 * Wraps `Still` and draws on the member's own photo:
 * - when `timing` is true: fetches only this member's metadata and draws only their own arm in orange
 *   (no reference metadata fetch, no green arm, no arrow);
 * - when `timing` is false: picks the reference photo via `pickReference` (first non-`'disagree'`),
 *   and draws the green reference arm + arrow ONLY when `overlayConfidence` returns `drawGreen: true`
 *   (target is judgeable in 2D, chosen ref `'agree'` with `diffDeg <= 30°`, member's own arm does not
 *   contradict `ownShape` in 2D, and 2D transfer succeeds). Otherwise only the red own arm stays.
 *
 * Reports what actually rendered (`kind`, `arrow`, `reason`, `refMember`, `refRejected`) via `onStatus`
 * and exposes `data-overlay-reason` on `<figure>` for debugging/tests.
 */
export function OverlayStill({
  clipId,
  t,
  member,
  refCandidates,
  refPending = false,
  refRejected: refRejectedProp = false,
  target = null,
  ownShape = null,
  side,
  crop = 'full',
  caption,
  timing = false,
  size = 'md',
  h = 480,
  onOpen,
  openLabel,
  onStatus,
}: {
  clipId: string;
  t: number;
  member: string;
  refCandidates: readonly string[];
  /** True while a parent (e.g. TeamFeedback row) is still choosing the shared reference candidate. */
  refPending?: boolean;
  /** True when a parent already checked all row candidates and every candidate disagreed in 2D. */
  refRejected?: boolean;
  target?: SheetShape | null;
  /** The member's own sheet label on `side` (`cell.L` / `cell.R`) for 2D contradiction screening. */
  ownShape?: SheetShape | null;
  side: 'L' | 'R';
  crop?: StillCropMode;
  caption: string;
  timing?: boolean;
  size?: StillSize;
  h?: number;
  onOpen?: () => void;
  openLabel?: string;
  onStatus?: (status: OverlayStatus) => void;
}) {
  const rawClipId = useId();
  const clipPathId = `clip_${rawClipId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const src = stillUrl(clipId, t, member, h, crop, side);
  const meMetaUrl = stillMetaUrl(clipId, t, member, h, crop, side);
  const candidateKey = refCandidates.join(',');
  const judgeable = isJudgeableShape(target);
  const reqKey = timing
    ? `${meMetaUrl}|${side}|own`
    : refPending
      ? null
      : refRejectedProp
        ? `${meMetaUrl}|${target ?? ''}|${side}|rejected`
        : !judgeable
          ? `${meMetaUrl}|${candidateKey}|${target ?? ''}|${side}|not-judgeable`
          : refCandidates.length > 0
            ? `${meMetaUrl}|${candidateKey}|${target ?? ''}|${ownShape ?? ''}|${side}|shape`
            : `${meMetaUrl}|${target ?? ''}|${side}|no-ref`;

  const [resolved, setResolved] = useState<ResolvedOverlay | null>(null);
  const [hiddenKey, setHiddenKey] = useState<string | null>(null);

  useEffect(() => {
    if (refPending && !timing) {
      // Prefetch this member's own meta while the parent finishes the row's 2D reference check.
      void fetchStillMeta(meMetaUrl);
      return;
    }
    if (!reqKey) return;
    let cancelled = false;
    const candidates = candidateKey ? candidateKey.split(',') : [];

    if (timing || refRejectedProp || !judgeable || candidates.length === 0) {
      fetchStillMeta(meMetaUrl).then((meMeta) => {
        if (cancelled) return;
        const meValid = Boolean(meMeta && meMeta.joints.length > 0);
        const meArm = meValid ? extractArm(meMeta!.points, side, meMeta!.joints, meMeta!.video) : null;
        const hasRef = !timing && !refRejectedProp && candidates.length > 0;
        // Own-photo doubts do not depend on the reference, so check them here too.
        const checkOwn = !timing && meValid;
        const conf = overlayConfidence({
          timing,
          target,
          hasRef,
          refCheck: null,
          ownCheck: checkOwn ? armAgreesWithShape(meMeta!.points, meMeta!.joints, meMeta!.video, side, ownShape) : null,
          ownTargetCheck: checkOwn ? armAgreesWithShape(meMeta!.points, meMeta!.joints, meMeta!.video, side, target) : null,
        });
        setResolved({
          key: reqKey,
          out: meMeta?.out ?? FALLBACK_OUT,
          me: meArm && meMeta ? armToPhoto(meArm, meMeta.crop, meMeta.out) : null,
          right: null,
          reason: conf.reason,
          refMember: !timing && !refRejectedProp && !judgeable ? (candidates[0] ?? null) : null,
          refRejected: !timing && refRejectedProp,
        });
      });
    } else {
      (async () => {
        const [meMeta, refRes] = await Promise.all([
          fetchStillMeta(meMetaUrl),
          resolveReference({ clipId, t, candidates, target, side, h, crop }),
        ]);
        if (cancelled) return;

        const meValid = Boolean(meMeta && meMeta.joints.length > 0);
        const refCheck =
          refRes.member !== null && refRes.verdict !== null
            ? { verdict: refRes.verdict, diffDeg: refRes.diffDeg }
            : null;
        const ownCheck = meValid ? armAgreesWithShape(meMeta!.points, meMeta!.joints, meMeta!.video, side, ownShape) : null;
        const ownTargetCheck = meValid
          ? armAgreesWithShape(meMeta!.points, meMeta!.joints, meMeta!.video, side, target)
          : null;
        const pre = overlayConfidence({
          timing: false,
          target,
          hasRef: refRes.member !== null,
          refCheck,
          ownCheck,
          ownTargetCheck,
        });

        if (pre.drawGreen) {
          const arms: GhostArmResult | null =
            meValid && refRes.meta && refRes.meta.joints.length === meMeta!.joints.length
              ? ghostArm(meMeta!.points, refRes.meta.points, side, meMeta!.joints, meMeta!.video, {
                  me: meMeta!.bones ?? null,
                  ref: refRes.meta.bones ?? null,
                })
              : null;
          const finalConf = overlayConfidence({
            timing: false,
            target,
            hasRef: true,
            refCheck,
            ownCheck,
            ownTargetCheck,
            transferOk: Boolean(arms),
          });
          if (finalConf.drawGreen && arms) {
            setResolved({
              key: reqKey,
              out: meMeta!.out,
              me: armToPhoto(arms.me, meMeta!.crop, meMeta!.out),
              right: armToPhoto(arms.right, meMeta!.crop, meMeta!.out),
              reason: finalConf.reason,
              refMember: refRes.member,
              refRejected: false,
            });
          } else {
            const meArm = meValid ? extractArm(meMeta!.points, side, meMeta!.joints, meMeta!.video) : null;
            setResolved({
              key: reqKey,
              out: meMeta?.out ?? FALLBACK_OUT,
              me: meArm && meMeta ? armToPhoto(meArm, meMeta.crop, meMeta.out) : null,
              right: null,
              reason: finalConf.reason,
              refMember: refRes.member,
              refRejected: false,
            });
          }
        } else {
          const meArm = meValid ? extractArm(meMeta!.points, side, meMeta!.joints, meMeta!.video) : null;
          setResolved({
            key: reqKey,
            out: meMeta?.out ?? FALLBACK_OUT,
            me: meArm && meMeta ? armToPhoto(meArm, meMeta.crop, meMeta.out) : null,
            right: null,
            reason: pre.reason,
            refMember: refRes.member,
            refRejected: refRes.member === null ? refRes.rejected : false,
          });
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [candidateKey, clipId, crop, h, judgeable, meMetaUrl, ownShape, refPending, refRejectedProp, reqKey, side, t, target, timing]);

  const active = resolved && resolved.key === reqKey ? resolved : null;
  const settled = (timing || !refPending) && (!reqKey || active !== null);
  const look = overlayLook(active?.reason ?? null, timing);
  const stillTone: StillTone = timing ? 'timing' : settled ? look.tone : 'pending';
  const meColor = look.arm === 'timing' ? COLOR_TIMING : look.arm === 'unsure' ? COLOR_UNSURE : COLOR_ME;
  const meArm = active?.me ?? null;
  const rightArm = !timing && look.arm !== 'unsure' && active ? active.right : null;
  const arrow = active && meArm && rightArm ? wristArrow(meArm, rightArm, active.out) : null;

  const refShown = hiddenKey !== reqKey;
  const toggle = refPoseToggleState(refShown);
  const drawRight = refShown ? rightArm : null;
  const drawArrow = refShown ? arrow : null;

  // A hide toggle is per photo: switching to another photo (or back) starts shown again.
  useEffect(() => {
    setHiddenKey((prev) => (prev === reqKey ? prev : null));
  }, [reqKey]);

  // Report what is actually drawn, so legends drop the green/arrow items while they are hidden.
  const kind: OverlayKind = meArm ? (drawRight ? 'shape' : 'own') : 'none';
  const hasArrow = Boolean(drawArrow);
  const reason: OverlayReason = active?.reason ?? (timing ? 'timing' : 'no-ref');
  const chosenRef = !timing && active ? active.refMember : null;
  const refRejected = !timing && Boolean(active?.refRejected);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  useEffect(() => {
    if (!settled) return;
    onStatusRef.current?.({ kind, arrow: hasArrow, reason, refMember: chosenRef, refRejected });
  }, [settled, reqKey, kind, hasArrow, reason, chosenRef, refRejected]);

  const svg =
    active && meArm ? (
      <svg
        className={f.overlaySvg}
        viewBox={`0 0 ${active.out.width} ${active.out.height}`}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      >
        <defs>
          <clipPath id={clipPathId}>
            <rect x={0} y={0} width={active.out.width} height={active.out.height} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipPathId})`}>
          {/* Casing pass: dark outline under both arms so outlines never cut across coloured strokes */}
          <ArmPathGroup arm={meArm} stroke={COLOR_OUTLINE} lineWidth={LINE_WIDTH + OUTLINE_EXTRA} dotSize={DOT_SIZE + OUTLINE_EXTRA} />
          {drawRight && <ArmPathGroup arm={drawRight} stroke={COLOR_OUTLINE} lineWidth={LINE_WIDTH + OUTLINE_EXTRA} dotSize={DOT_SIZE + OUTLINE_EXTRA} />}
          {/* Colour pass: member's own arm first, reference arm on top */}
          <ArmPathGroup arm={meArm} stroke={meColor} lineWidth={LINE_WIDTH} dotSize={DOT_SIZE} />
          {drawRight && <ArmPathGroup arm={drawRight} stroke={COLOR_RIGHT} lineWidth={LINE_WIDTH} dotSize={DOT_SIZE} />}
          {drawArrow &&
            [COLOR_OUTLINE, '#ffffff'].map((stroke, k) => (
              <g key={stroke} fill="none" stroke={stroke} strokeWidth={k === 0 ? 5 : 2.5} strokeLinecap="round" strokeLinejoin="round">
                <polyline points={polylineString(drawArrow.shaft)} strokeDasharray={k === 0 ? undefined : '5 4'} vectorEffect="non-scaling-stroke" />
                <polyline points={polylineString(drawArrow.head)} vectorEffect="non-scaling-stroke" />
              </g>
            ))}
        </g>
      </svg>
    ) : undefined;

  const cornerAction = rightArm ? (
    <button
      type="button"
      className={f.refToggle}
      data-shown={toggle.shown ? 'true' : 'false'}
      onClick={() => setHiddenKey((prev) => (nextRefPoseShown(prev !== reqKey) ? null : reqKey))}
    >
      {toggle.label}
    </button>
  ) : undefined;

  return (
    <Still
      src={src}
      caption={caption}
      tone={stillTone}
      size={size}
      overlay={svg}
      overlayReason={active?.reason ?? null}
      cornerAction={cornerAction}
      onOpen={onOpen}
      openLabel={openLabel}
    />
  );
}
