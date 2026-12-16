"""Anatomical plausibility checks, short-glitch bridging, and snap hit timing.

Why this exists:
  Monocular 3D pose estimators occasionally stretch a bone or bend a knee forwards under wide
  costume sleeves or motion blur, and dancers snap onto each beat at slightly different times.
  Filtering out impossible frames and locating each wrist-speed stop point separates estimator
  noise from real dancer motion before any grading or vocabulary decoding happens.
"""

from __future__ import annotations

import numpy as np

from geom3d import L_ELB, L_SHO, L_WRI, R_ELB, R_SHO, R_WRI, body_frame

BONES = {"L upper arm": (5, 7), "R upper arm": (6, 8), "L forearm": (7, 9), "R forearm": (8, 10),
         "L thigh": (11, 13), "R thigh": (12, 14), "L shin": (13, 15), "R shin": (14, 16)}
BONE_TOL = 0.25  # a bone more than 25% longer / shorter than the person's own median length: bad estimate
KNEE_FORWARD_DEG = 25.0  # the shin bent this far to the FRONT of the thigh line: knees do not bend that way
FILL_MAX = 4  # frames (0.27 s at 15 fps): a shorter run of implausible frames between good ones is a glitch
ARM_TO_TORSO = 0.97  # median 3D (upper arm + forearm) / torso length on the four pilot clips


def plausibility(k3m: np.ndarray) -> dict:
    """Per frame: is this 3D estimate of one person anatomically possible? Two checks a body cannot fail:
    bone lengths stay the person's own (a limb does not stretch or shrink), and a knee bends only
    backwards. Frames that fail are estimation errors: they are not graded rather than called mistakes."""
    T_ = len(k3m)
    bad = np.zeros(T_, bool)
    why = np.full(T_, "", dtype=object)
    for name, (a, b) in BONES.items():
        L = np.linalg.norm(k3m[:, b] - k3m[:, a], axis=-1)
        med = np.nanmedian(L) if np.isfinite(L).any() else np.nan
        off = np.abs(L / med - 1) > BONE_TOL
        off &= np.isfinite(L)
        why[off & ~bad] = f"{name} length"
        bad |= off
    R = body_frame(k3m)
    for side, (h, kn, an) in {"L": (11, 13, 15), "R": (12, 14, 16)}.items():
        th = k3m[:, kn] - k3m[:, h]
        sh = k3m[:, an] - k3m[:, kn]
        thu = th / (np.linalg.norm(th, axis=-1, keepdims=True) + 1e-9)
        # the knee's own front: perpendicular to the thigh in the body's side-view plane (forward when
        # standing, up when the thigh is lifted forward)
        n = np.cross(thu, R[:, 0])
        n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9
        shu = sh / (np.linalg.norm(sh, axis=-1, keepdims=True) + 1e-9)
        front = np.degrees(np.arcsin(np.clip(np.sum(shu * n, -1), -1, 1)))
        off = (front > KNEE_FORWARD_DEG) & np.isfinite(front)
        why[off & ~bad] = f"{side} knee bends forward"
        bad |= off
    return {"ok": ~bad, "why": why}


def fill_short_glitches(k3m: np.ndarray, ok: np.ndarray, max_run: int = FILL_MAX) -> tuple[np.ndarray, np.ndarray]:
    """Bridge short runs of anatomically impossible frames with the good frames around them.

    Measured on clip-54 (stage costumes with wide sleeves): 81% of implausible frames are in runs of at most
    4 frames, and where a 3D arm bone is >25% short its image direction also disagrees with the
    independent 2D model (median 34 deg vs 7 deg when the length is normal), so these frames are wrong,
    not just short. Linear interpolation of each joint between the last good frame before and the first
    good frame after. Returns (filled copy, mask of filled frames). Filled frames are NOT graded; they
    only let the move dictionary and generation use a performance through a glitch."""
    out = k3m.copy()
    filled = np.zeros(len(k3m), bool)
    bad = ~np.asarray(ok, bool) & np.isfinite(k3m[:, :, 0]).all(axis=1)
    good = np.asarray(ok, bool) & np.isfinite(k3m[:, :, 0]).all(axis=1)
    f = 0
    while f < len(bad):
        if not bad[f]:
            f += 1
            continue
        g = f
        while g < len(bad) and bad[g]:
            g += 1
        if g - f <= max_run and f > 0 and g < len(bad) and good[f - 1] and good[g]:
            w = (np.arange(f, g) - (f - 1)) / (g - (f - 1))
            out[f:g] = k3m[f - 1][None] * (1 - w[:, None, None]) + k3m[g][None] * w[:, None, None]
            filled[f:g] = True
        f = g
    return out, filled


def wrist_speed(k3: np.ndarray, fps: float) -> np.ndarray:
    """Hand speed in arm-lengths per second (scaled to torso-equivalent units), both wrists,
    body frame. Normalising by each dancer's own 3D arm length (upper arm + forearm) makes hit
    detection and hold classification invariant to arm-to-torso body proportions."""
    R = body_frame(k3)
    v = 0.0
    for sh, el, wr in ((L_SHO, L_ELB, L_WRI), (R_SHO, R_ELB, R_WRI)):
        al = np.linalg.norm(k3[:, el] - k3[:, sh], axis=-1) + np.linalg.norm(k3[:, wr] - k3[:, el], axis=-1)
        arm_len = float(np.nanmedian(al)) if np.isfinite(al).any() else np.nan
        # Arm lengths are converted back to torso-equivalent units with the arm/torso ratio measured on
        # the pilot clips (0.95-0.99 per member), so the 1.5 snap threshold keeps its earlier meaning
        scale = arm_len / ARM_TO_TORSO if np.isfinite(arm_len) and arm_len > 1e-6 else np.nan
        rel = np.einsum("fij,fj->fi", R, k3[:, wr] - k3[:, sh]) / scale
        v = v + np.linalg.norm(np.gradient(rel, axis=0), axis=-1) * fps
    return v / 2


def hit_offsets(speed: np.ndarray, t: np.ndarray, beats: np.ndarray, beat_s: float) -> np.ndarray:
    """For each beat, offset (s) of the arrival: the speed minimum right after a fast phase,
    searched within +-0.5 beat; NaN when the arms were not moving into that beat (no hit)."""
    out = np.full(len(beats), np.nan)
    for i, b in enumerate(beats):
        win = np.where((t >= b - 0.5 * beat_s) & (t <= b + 0.5 * beat_s))[0]
        pre = np.where((t >= b - beat_s) & (t < b))[0]
        if len(win) < 3 or len(pre) < 2 or np.isnan(speed[win]).any():
            continue
        if np.nanmax(speed[pre]) < 1.5:  # torso lengths/s: no real snap into this beat
            continue
        j = win[np.argmin(speed[win])]
        if 0 < j < len(speed) - 1 and not np.isnan(speed[j - 1:j + 2]).any():
            a, b0, c = speed[j - 1], speed[j], speed[j + 1]
            den = a - 2 * b0 + c
            frac = 0.5 * (a - c) / den if den > 1e-9 else 0.0
            out[i] = t[j] + np.clip(frac, -0.5, 0.5) * (t[1] - t[0]) - b
    return out
