"""Synthetic skeleton helpers shared by the tests."""

from __future__ import annotations

import numpy as np
import pytest

from kc_analyzer.motion import Series


def make_pose(cx: float, cy: float, arm=(0.0, 0.0, 180.0, 180.0), leg=(90.0, 90.0, 90.0, 90.0), scale: float = 1.0):
    """(17,3) pose with hips centred at (cx, cy) pixels.

    arm = (L upper, L fore, R upper, R fore) segment angles (deg, y-down image convention).
    Person's left side is on image-right (facing the camera), so lArm "0 deg" points image-right.
    """
    kp = np.zeros((17, 3))
    kp[:, 2] = 0.9
    torso = 60 * scale
    kp[11] = (cx + 10 * scale, cy, 0.9)   # L hip (image right)
    kp[12] = (cx - 10 * scale, cy, 0.9)   # R hip
    kp[5] = (cx + 18 * scale, cy - torso, 0.9)
    kp[6] = (cx - 18 * scale, cy - torso, 0.9)
    kp[0] = (cx, cy - torso - 25 * scale, 0.9)

    def chain(start, a1, a2, i1, i2, length=30 * scale):
        p1 = start + length * np.array([np.cos(np.radians(a1)), np.sin(np.radians(a1))])
        p2 = p1 + length * np.array([np.cos(np.radians(a2)), np.sin(np.radians(a2))])
        kp[i1, :2], kp[i2, :2] = p1, p2

    chain(kp[5, :2], arm[0], arm[1], 7, 9)
    chain(kp[6, :2], arm[2], arm[3], 8, 10)
    chain(kp[11, :2], leg[0], leg[1], 13, 15, length=45 * scale)
    chain(kp[12, :2], leg[2], leg[3], 14, 16, length=45 * scale)
    return kp


def make_series(n_members: int, n: int, fps: float, pose_fn, xs=None, W=1280, H=720) -> Series:
    """pose_fn(member_index, frame_index) -> dict(arm=..., leg=..., dx=..., dy=...)"""
    T = np.arange(n) / fps
    kp = {}
    for m in range(n_members):
        arr = np.zeros((n, 17, 3))
        for i in range(n):
            kw = dict(pose_fn(m, i))
            dx, dy = kw.pop("dx", 0.0), kw.pop("dy", 0.0)
            x0 = (xs[m] if xs is not None else 200 + 150 * m)
            arr[i] = make_pose(x0 + dx, 400 + dy, **kw)
        kp[f"m{m + 1}"] = arr
    occ = {k: np.zeros(n, dtype=bool) for k in kp}
    return Series(T=T, fps=fps, W=W, H=H, kp=kp, occluded=occ)


@pytest.fixture
def mk():
    return make_series
