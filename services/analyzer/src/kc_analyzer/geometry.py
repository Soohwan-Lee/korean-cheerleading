"""Pure math helpers: circular angle statistics, segment angles, mirroring, grading."""

from __future__ import annotations

import numpy as np

from .config import GRADE_POINTS, LIMB_ORDER, LIMBS, THRESHOLDS, TOTAL_GRADE_CUTS

CONF = 0.3


def adiff(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Absolute circular difference in degrees, in [0, 180]."""
    return np.abs((np.asarray(a) - np.asarray(b) + 180.0) % 360.0 - 180.0)


def wrap180(a: np.ndarray) -> np.ndarray:
    return (np.asarray(a) + 180.0) % 360.0 - 180.0


def circ_mean(stack: np.ndarray, axis: int = 0) -> np.ndarray:
    """NaN-aware circular mean (degrees) along `axis`."""
    r = np.deg2rad(stack)
    s = np.nansum(np.sin(r), axis=axis)
    c = np.nansum(np.cos(r), axis=axis)
    n = np.sum(np.isfinite(stack), axis=axis)
    out = np.rad2deg(np.arctan2(s, c))
    return np.where(n > 0, out, np.nan)


def seg_angles(kp: np.ndarray, conf: float = CONF, xscale: np.ndarray | None = None) -> np.ndarray:
    """(n,17,3) pixel keypoints -> (n,8) image-plane segment angles in degrees.

    Column order: lArm(sho->elb, elb->wri), rArm, lLeg(hip->kne, kne->ank), rLeg. Angle = atan2(dy, dx)
    with y down, so straight up = -90, right = 0, down = +90. NaN where a keypoint is missing.
    """
    n = kp.shape[0]
    out = np.full((n, 8), np.nan)
    for li, limb in enumerate(LIMB_ORDER):
        a, b, c = LIMBS[limb]
        for si, (p, q) in enumerate(((a, b), (b, c))):
            ok = (kp[:, p, 2] >= conf) & (kp[:, q, 2] >= conf)
            d = kp[:, q, :2] - kp[:, p, :2]
            if xscale is not None:
                d = d * np.stack([xscale, np.ones_like(xscale)], axis=1)  # undo yaw foreshortening of x
            ang = np.degrees(np.arctan2(d[:, 1], d[:, 0]))
            out[ok, li * 2 + si] = ang[ok]
    return out


def seg_weights(kp: np.ndarray, conf: float = CONF) -> np.ndarray:
    """(n,17,3) -> (n,8) sample weights in [0.05, 1]: the weaker endpoint's confidence above `conf`."""
    n = kp.shape[0]
    out = np.zeros((n, 8))
    for li, limb in enumerate(LIMB_ORDER):
        a, b, c = LIMBS[limb]
        for si, (p, q) in enumerate(((a, b), (b, c))):
            cmin = np.fmin(kp[:, p, 2], kp[:, q, 2])
            out[:, li * 2 + si] = np.clip((cmin - conf) / (1.0 - conf), 0.05, 1.0)
    return out


def circ_mean_w(stack: np.ndarray, w: np.ndarray, axis: int = 0) -> np.ndarray:
    """Weighted NaN-aware circular mean (degrees) along `axis`; `w` has the shape of `stack`."""
    r = np.deg2rad(stack)
    ok = np.isfinite(stack)
    ww = np.where(ok, w, 0.0)
    s = np.sum(ww * np.sin(np.where(ok, r, 0.0)), axis=axis)
    c = np.sum(ww * np.cos(np.where(ok, r, 0.0)), axis=axis)
    out = np.rad2deg(np.arctan2(s, c))
    return np.where(ww.sum(axis=axis) > 0, out, np.nan)


# column permutation that swaps left/right limbs
_SWAP = [2, 3, 0, 1, 6, 7, 4, 5]
SWAP = _SWAP


def flip_angles(ang: np.ndarray) -> np.ndarray:
    """Left-right mirror: swap L/R limbs and reflect each direction about the vertical axis."""
    return wrap180(180.0 - ang[..., _SWAP])


def sample_circ(ang: np.ndarray, T: np.ndarray, times: np.ndarray) -> np.ndarray:
    """Circular linear interpolation of an (n,K) angle series at `times` (NaN if a neighbour is NaN)."""
    idx = np.searchsorted(T, times, side="right") - 1
    idx = np.clip(idx, 0, len(T) - 2)
    t0, t1 = T[idx], T[idx + 1]
    w = np.clip((times - t0) / np.maximum(t1 - t0, 1e-9), 0.0, 1.0)[:, None]
    a0, a1 = ang[idx], ang[idx + 1]
    r0, r1 = np.deg2rad(a0), np.deg2rad(a1)
    s = np.sin(r0) * (1 - w) + np.sin(r1) * w
    c = np.cos(r0) * (1 - w) + np.cos(r1) * w
    out = np.rad2deg(np.arctan2(s, c))
    bad = ~(np.isfinite(a0) & np.isfinite(a1))
    out[bad] = np.nan
    outside = (times < T[0] - 1e-9) | (times > T[-1] + 1e-9)
    out[outside] = np.nan
    return out


def elevation(ang: np.ndarray) -> np.ndarray:
    """Up-component angle of a segment direction: +90 pointing up, -90 pointing down."""
    return np.degrees(np.arcsin(np.clip(-np.sin(np.deg2rad(ang)), -1.0, 1.0)))


# ---------------------------------------------------------------- grading
def grade_of(value: float | None, kind: str) -> str | None:
    """PERFECT/GREAT/GOOD/MISS for an error `value` (abs deg / sec / m) using CONTRACT thresholds."""
    if value is None or not np.isfinite(value):
        return None
    p, g, o = THRESHOLDS[kind]
    v = abs(float(value))
    return "PERFECT" if v <= p else "GREAT" if v <= g else "GOOD" if v <= o else "MISS"


def points_of(grade: str | None) -> float | None:
    return None if grade is None else GRADE_POINTS[grade]


def grade_of_total(total: float | None) -> str | None:
    """Grade of an averaged 0-100 score: cuts at midpoints of the 100/80/50/0 point levels."""
    if total is None or not np.isfinite(total):
        return None
    a, b, c = TOTAL_GRADE_CUTS
    return "PERFECT" if total >= a else "GREAT" if total >= b else "GOOD" if total >= c else "MISS"


def mean_or_none(values) -> float | None:
    v = [x for x in values if x is not None and np.isfinite(x)]
    return float(np.mean(v)) if v else None


def spread_grade(spread: float | None) -> str | None:
    """Transition depart/arrive spread grade (0.12 / 0.25 / 0.37 s from the reference table)."""
    if spread is None or not np.isfinite(spread):
        return None
    return "PERFECT" if spread <= 0.12 else "GREAT" if spread <= 0.25 else "GOOD" if spread <= 0.37 else "MISS"
