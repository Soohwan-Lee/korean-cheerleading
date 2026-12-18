'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { SheetShape } from '@kc/shared-domain';
import {
  armAgreesWithShape,
  armToPhoto,
  extractArm,
  ghostArm,
  isJudgeableShape,
  pickReference,
  wristArrow,
  type Arm,
  type BodyBones,
  type GhostArmResult,
  type Point2D,
  type ShapeVerdict,
} from '@/lib/sheet/ghost-arm';
import type { OverlayPoint } from '@/lib/sheet/overlay';
import type { PixelCrop, StillCropMode } from '@/lib/sheet/still';
import { stillMetaUrl, stillUrl } from './feedback-ui';
import { Still, type StillSize, type StillTone } from './Still';
import f from './feedback.module.css';

export type OverlayKind = 'none' | 'own' | 'shape';

export interface OverlayStatus {
  kind: OverlayKind;
  arrow: boolean;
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
  refMember: string | null;
  refRejected: boolean;
}

const COLOR_RIGHT = '#1f9d55';
const COLOR_ME = '#d64545';
const COLOR_TIMING = '#e8820c';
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

/**
 * Picks one reference candidate from `candidates` using only their 2D `still-meta` keypoints,
 * independent of any target member's joints or body scale. Prefers the first `'agree'`, falls back
 * to the first `'unknown'`, and marks `rejected: true` only when every evaluated candidate truly
 * disagreed in 2D.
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
    return { member: null, verdict: null, rejected: false, meta: null };
  }
  const judgeable = isJudgeableShape(target);
  const verdicts: Record<string, ShapeVerdict | null> = {};
  const metas = new Map<string, StillMetaPayload>();
  for (const cand of candidates) {
    const refMeta = await fetchStillMeta(stillMetaUrl(clipId, t, cand, h, crop, side));
    if (!refMeta || refMeta.joints.length === 0) continue;
    const verdict = armAgreesWithShape(refMeta.points, refMeta.joints, refMeta.video, side, target);
    verdicts[cand] = verdict;
    metas.set(cand, refMeta);
    // Stop fetching at the first 'agree' (or first valid candidate when target is not a straight in-plane shape).
    if (verdict === 'agree' || !judgeable) break;
  }
  const picked = pickReference(candidates, verdicts);
  return {
    member: picked.member,
    verdict: picked.verdict,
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
 * - when `timing` is false and `refCandidates` is non-empty: checks candidate metas in order against
 *   `target` in 2D (`armAgreesWithShape`), preferring the first `'agree'` over `'unknown'` (stopping
 *   at the first `'agree'`). If every candidate disagrees, draws only this member's own arm in red
 *   and reports `kind: 'own'` + `refRejected: true`.
 *
 * Reports what actually rendered (`kind`, `arrow`, `refMember`, `refRejected`) via `onStatus` so
 * parent legends and the comparison photo stay in sync with the green arm.
 */
export function OverlayStill({
  clipId,
  t,
  member,
  refCandidates,
  refPending = false,
  refRejected: refRejectedProp = false,
  target = null,
  side,
  crop = 'full',
  caption,
  tone,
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
  side: 'L' | 'R';
  crop?: StillCropMode;
  caption: string;
  tone?: StillTone;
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
  const reqKey = timing
    ? `${meMetaUrl}|${side}|own`
    : refPending
      ? null
      : refRejectedProp
        ? `${meMetaUrl}|${side}|rejected`
        : refCandidates.length > 0
          ? `${meMetaUrl}|${candidateKey}|${target ?? ''}|${side}|shape`
          : null;

  const [resolved, setResolved] = useState<ResolvedOverlay | null>(null);

  useEffect(() => {
    if (refPending && !timing) {
      // Prefetch this member's own meta while the parent finishes the row's 2D reference check.
      void fetchStillMeta(meMetaUrl);
      return;
    }
    if (!reqKey) return;
    let cancelled = false;
    const candidates = candidateKey ? candidateKey.split(',') : [];

    if (timing || refRejectedProp) {
      fetchStillMeta(meMetaUrl).then((meMeta) => {
        if (cancelled) return;
        const meArm = meMeta && meMeta.joints.length > 0 ? extractArm(meMeta.points, side, meMeta.joints, meMeta.video) : null;
        setResolved({
          key: reqKey,
          out: meMeta?.out ?? FALLBACK_OUT,
          me: meArm && meMeta ? armToPhoto(meArm, meMeta.crop, meMeta.out) : null,
          right: null,
          refMember: null,
          refRejected: !timing && refRejectedProp,
        });
      });
    } else if (candidates.length > 0) {
      (async () => {
        const [meMeta, refRes] = await Promise.all([
          fetchStillMeta(meMetaUrl),
          resolveReference({ clipId, t, candidates, target, side, h, crop }),
        ]);
        if (cancelled) return;

        const meValid = Boolean(meMeta && meMeta.joints.length > 0);
        if (refRes.member !== null) {
          const arms: GhostArmResult | null =
            meValid && refRes.meta && refRes.meta.joints.length === meMeta!.joints.length
              ? ghostArm(meMeta!.points, refRes.meta.points, side, meMeta!.joints, meMeta!.video, {
                  me: meMeta!.bones ?? null,
                  ref: refRes.meta.bones ?? null,
                })
              : null;
          if (arms) {
            setResolved({
              key: reqKey,
              out: meMeta!.out,
              me: armToPhoto(arms.me, meMeta!.crop, meMeta!.out),
              right: armToPhoto(arms.right, meMeta!.crop, meMeta!.out),
              refMember: refRes.member,
              refRejected: false,
            });
          } else {
            // Candidate's 2D verdict is fine, but transfer to me failed (missing joints or scale out of range):
            // keep the chosen reference photo, draw no green arm, and do not mark the reference as rejected.
            const meArm = meValid ? extractArm(meMeta!.points, side, meMeta!.joints, meMeta!.video) : null;
            setResolved({
              key: reqKey,
              out: meMeta?.out ?? FALLBACK_OUT,
              me: meArm && meMeta ? armToPhoto(meArm, meMeta.crop, meMeta.out) : null,
              right: null,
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
            refMember: null,
            refRejected: refRes.rejected,
          });
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [candidateKey, clipId, crop, h, meMetaUrl, refPending, refRejectedProp, reqKey, side, t, target, timing]);

  const active = resolved && resolved.key === reqKey ? resolved : null;
  const settled = (timing || !refPending) && (!reqKey || active !== null);
  const meColor = timing ? COLOR_TIMING : COLOR_ME;
  const meArm = active?.me ?? null;
  const rightArm = !timing && active ? active.right : null;
  const arrow = active && meArm && rightArm ? wristArrow(meArm, rightArm, active.out) : null;

  const kind: OverlayKind = meArm ? (rightArm ? 'shape' : 'own') : 'none';
  const hasArrow = Boolean(arrow);
  const chosenRef = !timing && active ? active.refMember : null;
  const refRejected = !timing && Boolean(active?.refRejected);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  useEffect(() => {
    if (!settled) return;
    onStatusRef.current?.({ kind, arrow: hasArrow, refMember: chosenRef, refRejected });
  }, [settled, reqKey, kind, hasArrow, chosenRef, refRejected]);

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
          {rightArm && <ArmPathGroup arm={rightArm} stroke={COLOR_OUTLINE} lineWidth={LINE_WIDTH + OUTLINE_EXTRA} dotSize={DOT_SIZE + OUTLINE_EXTRA} />}
          {/* Colour pass: member's own arm first, correct arm on top */}
          <ArmPathGroup arm={meArm} stroke={meColor} lineWidth={LINE_WIDTH} dotSize={DOT_SIZE} />
          {rightArm && <ArmPathGroup arm={rightArm} stroke={COLOR_RIGHT} lineWidth={LINE_WIDTH} dotSize={DOT_SIZE} />}
          {arrow &&
            [COLOR_OUTLINE, '#ffffff'].map((stroke, k) => (
              <g key={stroke} fill="none" stroke={stroke} strokeWidth={k === 0 ? 5 : 2.5} strokeLinecap="round" strokeLinejoin="round">
                <polyline points={polylineString(arrow.shaft)} strokeDasharray={k === 0 ? undefined : '5 4'} vectorEffect="non-scaling-stroke" />
                <polyline points={polylineString(arrow.head)} vectorEffect="non-scaling-stroke" />
              </g>
            ))}
        </g>
      </svg>
    ) : undefined;

  return (
    <Still
      src={src}
      caption={caption}
      tone={tone ?? (timing ? 'timing' : 'me')}
      size={size}
      overlay={svg}
      onOpen={onOpen}
      openLabel={openLabel}
    />
  );
}
