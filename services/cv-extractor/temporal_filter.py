"""Data-centric pose recovery, glitch rejection, and occlusion abstention."""

from __future__ import annotations

import math
from typing import Iterable

import numpy as np

# Canonical audience-front arm angles (16 basic cheer poses) matching packages/shared-domain/src/routine.ts
CANONICAL_POSE_ARMS: dict[str, tuple[float, float, float, float]] = {
    "neutral": (-102.0, -94.0, -78.0, -86.0),
    "high-v": (135.0, 135.0, 45.0, 45.0),
    "low-v": (-135.0, -135.0, -45.0, -45.0),
    "t": (180.0, 180.0, 0.0, 0.0),
    "diagonal-left": (135.0, 135.0, -45.0, -45.0),
    "diagonal-right": (-135.0, -135.0, 45.0, 45.0),
    "touchdown": (92.0, 90.0, 88.0, 90.0),
    "clasp": (-115.0, 25.0, -65.0, 155.0),
    "punch-left": (92.0, 90.0, -45.0, -140.0),
    "punch-right": (-135.0, -40.0, 88.0, 90.0),
    "broken-t": (180.0, 10.0, 0.0, 170.0),
    "dagger": (-110.0, 86.0, -70.0, 94.0),
    "bow-arrow-left": (180.0, 180.0, 0.0, 170.0),
    "bow-arrow-right": (180.0, 10.0, 0.0, 0.0),
    "k-left": (135.0, 135.0, -135.0, -135.0),
    "k-right": (-45.0, -45.0, 45.0, 45.0),
}


def angle_diff_deg(a: float, b: float) -> float:
    """Smallest signed angular difference (a - b) in [-180, 180]."""
    return ((a - b + 180.0) % 360.0) - 180.0


def circular_mean_deg(angles: Iterable[float]) -> float | None:
    vals = [a for a in angles if a is not None and math.isfinite(a)]
    if not vals:
        return None
    rads = np.deg2rad(vals)
    cx = float(np.mean(np.cos(rads)))
    sy = float(np.mean(np.sin(rads)))
    if math.hypot(cx, sy) < 1e-6:
        return round(float(vals[0]), 1)
    return round(math.degrees(math.atan2(sy, cx)), 1)


def circular_interp_deg(a: float, b: float, t: float) -> float:
    t = max(0.0, min(1.0, t))
    ra, rb = math.radians(a), math.radians(b)
    cx = (1.0 - t) * math.cos(ra) + t * math.cos(rb)
    sy = (1.0 - t) * math.sin(ra) + t * math.sin(rb)
    if math.hypot(cx, sy) < 1e-6:
        return round(a + angle_diff_deg(b, a) * t, 1)
    return round(math.degrees(math.atan2(sy, cx)), 1)


def _dist(p1: tuple[float, float], p2: tuple[float, float]) -> float:
    return math.hypot(p2[0] - p1[0], p2[1] - p1[1])


def check_anatomical_arm(
    shoulder: tuple[float, float, float],
    elbow: tuple[float, float, float],
    wrist: tuple[float, float, float],
    torso_len: float,
    width: int,
    height: int,
    min_conf: float = 0.45,
) -> tuple[float | None, float | None, float, str]:
    """
    Validate anatomical limb proportions to catch torso-occlusion collapse.
    Points are (px_x, px_y, confidence).
    Returns (upper_deg, forearm_deg, effective_conf, status).
    """
    pts = (shoulder, elbow, wrist)
    for x, y, conf in pts:
        if not (math.isfinite(x) and math.isfinite(y) and math.isfinite(conf)):
            return None, None, 0.0, "unavailable"
        if conf < min_conf or x < 0 or x > width or y < 0 or y > height:
            return None, None, 0.0, "unavailable"

    upper_len = _dist((shoulder[0], shoulder[1]), (elbow[0], elbow[1]))
    forearm_len = _dist((elbow[0], elbow[1]), (wrist[0], wrist[1]))
    min_seg_px = max(3.5, torso_len * 0.14 if torso_len > 0 else 4.0)

    if upper_len < min_seg_px or forearm_len < min_seg_px:
        return None, None, 0.0, "foreshortened"

    if torso_len >= 8.0:
        if not (0.14 * torso_len <= upper_len <= 1.25 * torso_len):
            return None, None, 0.0, "anatomical-collapse"
        if not (0.14 * torso_len <= forearm_len <= 1.25 * torso_len):
            return None, None, 0.0, "anatomical-collapse"

    upper_deg = math.degrees(math.atan2(shoulder[1] - elbow[1], elbow[0] - shoulder[0]))
    forearm_deg = math.degrees(math.atan2(elbow[1] - wrist[1], wrist[0] - elbow[0]))
    eff_conf = min(shoulder[2], elbow[2], wrist[2])
    return round(upper_deg, 1), round(forearm_deg, 1), round(eff_conf, 3), "observed"


def compute_box_iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter
    return inter / union if union > 1e-6 else 0.0


def flag_overlap_risk(
    boxes: list[tuple[float, float, float, float]],
    iou_threshold: float = 0.30,
) -> list[bool]:
    risks = [False] * len(boxes)
    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            if compute_box_iou(boxes[i], boxes[j]) >= iou_threshold:
                risks[i] = True
                risks[j] = True
    return risks


def filter_foreground_boxes(
    boxes: list[tuple[float, float, float, float]],
    frame_height: int,
    max_dancers: int = 8,
    min_height_ratio: float = 0.55,
) -> list[int]:
    """
    Keep foreground dancer bounding boxes by comparing box heights against the median
    of the tallest candidates, filtering out distant background band/audience silhouettes.
    """
    if not boxes or frame_height <= 0:
        return []
    heights = [max(0.0, b[3] - b[1]) for b in boxes]
    sorted_desc = sorted(heights, reverse=True)
    top_slice = sorted_desc[: max(1, min(len(sorted_desc), max_dancers))]
    ref_h = float(np.median(top_slice))
    min_px = max(frame_height * 0.08, ref_h * min_height_ratio)
    return [i for i, h in enumerate(heights) if h >= min_px]


def filter_angle_series(
    angles: list[float | None],
    confidences: list[float],
    max_interp_gap: int = 3,
    glitch_deg: float = 65.0,
) -> dict:
    """
    Repair 1-2 frame occlusion teleport glitches and short dropout gaps while:
    1) Preserving crisp cheerleading snaps (where the post-snap pose holds).
    2) Leaving longer occlusions (>= max_interp_gap + 1 frames) as abstained.
    """
    n = len(angles)
    if n == 0:
        return {
            "angles": [],
            "confidences": [],
            "statuses": [],
            "glitchesCaught": 0,
            "interpolatedFrames": 0,
            "abstainedFrames": 0,
        }

    cleaned = list(angles)
    confs = list(confidences)
    statuses = ["observed" if a is not None else "missing" for a in cleaned]
    glitches_caught = 0

    # 1. Impulse Glitch Gate: catches isolated 1-frame spikes where pre & post neighbors agree
    for t in range(1, n - 1):
        curr = angles[t]
        if curr is None:
            continue
        left_vals = [angles[k] for k in range(max(0, t - 2), t) if angles[k] is not None]
        right_vals = [angles[k] for k in range(t + 1, min(n, t + 3)) if angles[k] is not None]
        if not left_vals or not right_vals:
            continue
        left_ref = left_vals[-1]
        right_ref = right_vals[0]
        # Crucial: if left and right agree (<38 deg apart), curr deviating (>glitch_deg) is an impulse glitch, NOT a snap!
        if abs(angle_diff_deg(left_ref, right_ref)) <= 38.0:
            neighbor_mean = circular_mean_deg(left_vals + right_vals)
            if neighbor_mean is not None and abs(angle_diff_deg(curr, neighbor_mean)) > glitch_deg:
                cleaned[t] = None
                confs[t] = 0.0
                statuses[t] = "glitch-masked"
                glitches_caught += 1

    # 2. Short-Gap Circular Interpolation vs. Long-Gap Honest Abstention
    interpolated = 0
    abstained = 0
    final_angles = list(cleaned)
    final_confs = list(confs)
    final_statuses = list(statuses)

    i = 0
    while i < n:
        if cleaned[i] is not None:
            i += 1
            continue
        j = i
        while j < n and cleaned[j] is None:
            j += 1
        gap_len = j - i
        left_idx = i - 1 if i > 0 and cleaned[i - 1] is not None else None
        right_idx = j if j < n and cleaned[j] is not None else None

        if left_idx is not None and right_idx is not None and gap_len <= max_interp_gap:
            a_left = cleaned[left_idx]
            a_right = cleaned[right_idx]
            base_conf = min(confs[left_idx], confs[right_idx])
            assert a_left is not None and a_right is not None
            for k in range(i, j):
                frac = (k - left_idx) / (right_idx - left_idx)
                final_angles[k] = circular_interp_deg(a_left, a_right, frac)
                final_confs[k] = round(min(0.65, max(0.35, base_conf * 0.85)), 3)
                final_statuses[k] = "interpolated"
                interpolated += 1
        else:
            for k in range(i, j):
                final_angles[k] = None
                final_confs[k] = 0.0
                final_statuses[k] = "abstained"
                abstained += 1
        i = j

    # 3. Light edge-preserving circular smoothing (alpha=0.75) on observed contiguous frames
    smoothed = list(final_angles)
    for t in range(1, n - 1):
        curr = final_angles[t]
        prev = final_angles[t - 1]
        nxt = final_angles[t + 1]
        if curr is None or prev is None or nxt is None:
            continue
        # Only smooth small keypoint jitter (< 25 deg steps); preserve sharp >25 deg snap transitions!
        if abs(angle_diff_deg(curr, prev)) < 25.0 and abs(angle_diff_deg(nxt, curr)) < 25.0:
            avg_neighbors = circular_mean_deg([prev, nxt])
            if avg_neighbors is not None:
                smoothed[t] = circular_interp_deg(avg_neighbors, curr, 0.75)

    return {
        "angles": smoothed,
        "confidences": final_confs,
        "statuses": final_statuses,
        "glitchesCaught": glitches_caught,
        "interpolatedFrames": interpolated,
        "abstainedFrames": abstained,
    }


def classify_upper_pose(
    left_upper: float | None,
    left_forearm: float | None,
    right_upper: float | None,
    right_forearm: float | None,
    max_mean_err_deg: float = 40.0,
) -> tuple[str | None, float | None]:
    """Match observed 4-channel arm angles against canonical cheerleading poses."""
    channels = (left_upper, left_forearm, right_upper, right_forearm)
    available = [i for i, v in enumerate(channels) if v is not None and math.isfinite(v)]
    # Require at least both upper arms or 3 of 4 channels
    if len(available) < 2 or (left_upper is None and right_upper is None):
        return None, None

    best_pose: str | None = None
    best_err = float("inf")
    for pose_name, ref in CANONICAL_POSE_ARMS.items():
        errs = [abs(angle_diff_deg(channels[i], ref[i])) for i in available]  # type: ignore[arg-type]
        mean_err = sum(errs) / len(errs)
        if mean_err < best_err:
            best_err = mean_err
            best_pose = pose_name

    best_err_rounded = round(best_err, 1)
    if best_err <= max_mean_err_deg:
        return best_pose, best_err_rounded
    return None, best_err_rounded
