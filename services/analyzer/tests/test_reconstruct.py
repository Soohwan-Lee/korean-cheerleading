"""Unit tests for 8-count standalone 2D silhouette reconstruction."""

from __future__ import annotations

import numpy as np

from kc_analyzer.config import L_ANK, L_ELB, L_HIP, L_KNE, L_SHO, L_WRI, NOSE, R_ANK, R_ELB, R_HIP, R_KNE, R_SHO, R_WRI
from kc_analyzer.reconstruct import _BG_COLOR, bar_counts_of, draw_silhouette_stage


def _pose(cx: float = 0.5) -> np.ndarray:
    kp = np.zeros((17, 3), dtype=np.float32)
    kp[:, 2] = 0.92
    kp[NOSE, :2] = [cx, 0.25]
    kp[L_SHO, :2], kp[R_SHO, :2] = [cx + 0.04, 0.35], [cx - 0.04, 0.35]
    kp[L_ELB, :2], kp[R_ELB, :2] = [cx + 0.09, 0.35], [cx - 0.09, 0.35]
    kp[L_WRI, :2], kp[R_WRI, :2] = [cx + 0.13, 0.30], [cx - 0.13, 0.30]
    kp[L_HIP, :2], kp[R_HIP, :2] = [cx + 0.03, 0.55], [cx - 0.03, 0.55]
    kp[L_KNE, :2], kp[R_KNE, :2] = [cx + 0.03, 0.72], [cx - 0.03, 0.72]
    kp[L_ANK, :2], kp[R_ANK, :2] = [cx + 0.03, 0.88], [cx - 0.03, 0.88]
    return kp


def test_draw_silhouette_stage_and_bar_counts():
    canvas = draw_silhouette_stage(
        [{"id": "m1", "kp": _pose(0.4).tolist(), "box": [0.3, 0.2, 0.5, 0.9]},
         {"id": "m2", "kp": _pose(0.7).tolist(), "box": [0.6, 0.2, 0.8, 0.9]}],
        width=640, height=360, t=2.5, bar=4, count=3,
    )
    assert canvas.shape == (360, 640, 3)
    # Background pixel stays off-white while dancer torso pixels turn dark navy slate
    assert tuple(int(v) for v in canvas[100, 10]) == _BG_COLOR
    assert canvas[int(0.45 * 360), int(0.4 * 640)].mean() < 120

    an = {"audio": {"counts": [{"bar": 0, "count": i + 1, "t": 0.4 * i} for i in range(8)] +
                              [{"bar": 1, "count": i + 1, "t": 3.2 + 0.4 * i} for i in range(8)]}}
    sel = bar_counts_of(an, 1)
    assert len(sel) == 8 and sel[0]["count"] == 1 and abs(sel[-1]["t"] - 6.0) < 1e-6
