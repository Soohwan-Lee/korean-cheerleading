"""Keypoint smoothing and yaw (foreshortening) normalisation used before segment angles are taken."""
from __future__ import annotations

import numpy as np
from scipy.signal import savgol_filter

from .config import L_SHO, R_SHO
from .geometry import CONF

SG_WINDOW = 5   # samples (0.33 s at 15 fps)
SG_POLY = 2


def savgol_nan(x: np.ndarray, win: int = SG_WINDOW, poly: int = SG_POLY) -> np.ndarray:
    """Savitzky-Golay over each maximal finite run of at least `win` samples; shorter runs are kept raw."""
    out = x.copy()
    fin = np.isfinite(x)
    n = len(x)
    i = 0
    while i < n:
        if not fin[i]:
            i += 1
            continue
        j = i
        while j < n and fin[j]:
            j += 1
        if j - i >= win:
            out[i:j] = savgol_filter(x[i:j], win, poly, mode="interp")
        i = j
    return out


def smooth_keypoints(kp: np.ndarray, win: int = SG_WINDOW, poly: int = SG_POLY, conf: float = CONF) -> np.ndarray:
    """(n,17,3) -> same shape with x/y smoothed per joint across time; low-confidence samples are gaps
    (kept raw with their low confidence so seg_angles still ignores them)."""
    out = kp.copy()
    for j in range(kp.shape[1]):
        good = np.isfinite(kp[:, j, 2]) & (kp[:, j, 2] >= conf)
        for c in (0, 1):
            v = np.where(good, kp[:, j, c], np.nan)
            sm = savgol_nan(v, win, poly)
            out[:, j, c] = np.where(good, sm, kp[:, j, c])
    return out


def yaw_xscale(kp: np.ndarray, torso: float, lo: float = 0.6) -> np.ndarray:
    """Per-frame factor 1/cos(yaw) that stretches x so limbs in the body plane keep their true angle.

    cos(yaw) ~ shoulder width / (frontal shoulder width); the frontal width is the member's own 90th
    percentile of shoulder-width/torso over the clip (dancers mostly face the camera). Clipped to
    cos >= `lo` so a noisy near-profile frame cannot blow angles up; 1.0 when unknown.
    """
    n = kp.shape[0]
    out = np.ones(n)
    if not np.isfinite(torso) or torso <= 1:
        return out
    ok = (kp[:, L_SHO, 2] >= CONF) & (kp[:, R_SHO, 2] >= CONF)
    if ok.sum() < 8:
        return out
    sw = np.where(ok, np.linalg.norm(kp[:, L_SHO, :2] - kp[:, R_SHO, :2], axis=1) / torso, np.nan)
    sw = savgol_nan(sw, 7, 1)
    f = float(np.nanpercentile(sw, 90))
    if not np.isfinite(f) or f <= 0:
        return out
    cos = np.clip(sw / f, lo, 1.0)
    return np.where(np.isfinite(cos), 1.0 / cos, 1.0)
