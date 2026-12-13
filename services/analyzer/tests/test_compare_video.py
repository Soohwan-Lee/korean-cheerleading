"""Unit tests for side-by-side L/R overlay rendering."""

from __future__ import annotations

import numpy as np

from kc_analyzer.compare_video import LEFT_COLOR, RIGHT_COLOR, compose_side_by_side, draw_lr_people, orientation_tag
from kc_analyzer.config import L_ELB, L_SHO, L_WRI, R_ELB, R_SHO, R_WRI


def _norm_kp(front: bool = True) -> np.ndarray:
    kp = np.zeros((17, 3), dtype=np.float32)
    kp[:, 2] = 0.9
    sign = 1.0 if front else -1.0
    kp[L_SHO, :2] = [0.5 + sign * 0.05, 0.35]
    kp[R_SHO, :2] = [0.5 - sign * 0.05, 0.35]
    kp[L_ELB, :2] = [0.5 + sign * 0.12, 0.35]
    kp[R_ELB, :2] = [0.5 - sign * 0.12, 0.35]
    kp[L_WRI, :2] = [0.5 + sign * 0.18, 0.30]
    kp[R_WRI, :2] = [0.5 - sign * 0.18, 0.40]
    return kp


def test_orientation_tag_and_lr_colors():
    assert orientation_tag(_norm_kp(True)) == "F"
    assert orientation_tag(_norm_kp(False)) == "B"

    canvas = np.zeros((360, 640, 3), dtype=np.uint8)
    out = draw_lr_people(
        canvas,
        [{"id": "m1", "kp": _norm_kp(True), "box": [0.3, 0.2, 0.7, 0.9]}],
        t=1.25,
        label="Test",
    )
    # Left wrist (viewer-right x=0.68 -> 435 px) gets cyan LEFT_COLOR; Right wrist (viewer-left x=0.32 -> 205 px) gets orange
    patch_l = out[int(0.30 * 360) - 3 : int(0.30 * 360) + 4, int(0.68 * 640) - 3 : int(0.68 * 640) + 4]
    patch_r = out[int(0.40 * 360) - 3 : int(0.40 * 360) + 4, int(0.32 * 640) - 3 : int(0.32 * 640) + 4]
    assert np.any((patch_l[:, :, 0] >= 200) & (patch_l[:, :, 2] <= 80))  # Cyan in BGR
    assert np.any((patch_r[:, :, 2] >= 200) & (patch_r[:, :, 0] <= 80))  # Orange in BGR

    side = compose_side_by_side(out, out, panel_width=480)
    assert side.shape[1] == 480 * 2 + 4
    assert side.shape[0] % 2 == 0 and side.shape[1] % 2 == 0
