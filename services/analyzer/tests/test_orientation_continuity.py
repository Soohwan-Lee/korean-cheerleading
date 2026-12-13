"""Tests for global Viterbi body-orientation continuity resolver."""

from __future__ import annotations

import numpy as np

from kc_analyzer.config import (L_ANK, L_ELB, L_EYE, L_HIP, L_KNE, L_SHO, L_WRI, NOSE,
                               R_ANK, R_ELB, R_EYE, R_HIP, R_KNE, R_SHO, R_WRI)
from kc_analyzer.identity import Person, resolve_orientation_continuity


def _person_pose(front: bool = True, width: float = 0.05, wrist_dx: float = 0.09, face_conf: float = 0.9) -> np.ndarray:
    kp = np.zeros((17, 3), dtype=np.float32)
    kp[:, 2] = 0.92
    sign = 1.0 if front else -1.0
    cx = 0.5
    kp[NOSE, :2] = [cx, 0.25]
    kp[NOSE, 2] = face_conf
    kp[L_EYE, :3] = [cx + sign * width * 0.2, 0.23, face_conf]
    kp[R_EYE, :3] = [cx - sign * width * 0.2, 0.23, face_conf]
    kp[L_SHO, :2] = [cx + sign * width * 0.5, 0.35]
    kp[R_SHO, :2] = [cx - sign * width * 0.5, 0.35]
    kp[L_ELB, :2] = [cx + sign * (width * 0.5 + wrist_dx * 0.5), 0.35]
    kp[R_ELB, :2] = [cx - sign * (width * 0.5 + wrist_dx * 0.5), 0.35]
    kp[L_WRI, :2] = [cx + sign * (width * 0.5 + wrist_dx), 0.35]
    kp[R_WRI, :2] = [cx - sign * (width * 0.5 + wrist_dx), 0.35]
    kp[L_HIP, :2] = [cx + sign * width * 0.32, 0.55]
    kp[R_HIP, :2] = [cx - sign * width * 0.32, 0.55]
    kp[L_KNE, :2] = [cx + sign * width * 0.32, 0.72]
    kp[R_KNE, :2] = [cx - sign * width * 0.32, 0.72]
    kp[L_ANK, :2] = [cx + sign * width * 0.32, 0.88]
    kp[R_ANK, :2] = [cx - sign * width * 0.32, 0.88]
    return kp


def _wrap_frames(kps: list[np.ndarray]) -> list[dict[str, Person]]:
    return [{"m1": Person(id="m1", src="t1", kp=kp, box=np.array([0.35, 0.20, 0.65, 0.90]))} for kp in kps]


def test_bowed_head_10_of_13_flipped_beats_majority_vote():
    # Frames 0..3 and 17..20 are clear frontal T-pose anchors; inside 4..16 (13 frames), 10 are erroneously L/R flipped.
    kps = []
    for i in range(21):
        if i < 4 or i >= 17:
            kps.append(_person_pose(front=True, face_conf=0.9))
        else:
            # 10 flipped vs 3 correct inside the 13-frame bowed-head window (would lose to naive majority vote)
            m_idx = i - 4
            correct = m_idx in (5, 6, 11)
            kps.append(_person_pose(front=correct, face_conf=0.8 if correct else 0.08))
    frames = _wrap_frames(kps)
    fixed = resolve_orientation_continuity(frames, fps=15.0)
    assert fixed == 10
    for fr in frames:
        kp = fr["m1"].kp
        assert kp[L_SHO, 0] > kp[R_SHO, 0]
        assert kp[L_WRI, 0] > kp[R_WRI, 0]


def test_genuine_smooth_turn_to_back_facing_is_preserved():
    # Front -> narrow profile -> sustained 25-frame back-facing -> narrow profile -> front
    widths = (
        [0.05, 0.05, 0.05, 0.03, 0.01]
        + [-0.01, -0.03]
        + [-0.05] * 25
        + [-0.03, -0.01, 0.01, 0.03, 0.05, 0.05, 0.05]
    )
    kps = [_person_pose(front=True, width=w, wrist_dx=0.07 if w >= 0 else -0.07, face_conf=0.85 if w > 0 else 0.5) for w in widths]
    frames = _wrap_frames(kps)
    fixed = resolve_orientation_continuity(frames, fps=15.0)
    assert fixed == 0


def test_genuine_arm_crossing_does_not_flip():
    # Shoulders stay steadily front-facing while wrists cross in front of chest and back out
    kps = []
    for i in range(15):
        wx = 0.08 if (i < 4 or i >= 11) else -0.04  # wrists cross across center in frames 4..10
        kps.append(_person_pose(front=True, width=0.05, wrist_dx=wx, face_conf=0.9))
    frames = _wrap_frames(kps)
    fixed = resolve_orientation_continuity(frames, fps=15.0)
    assert fixed == 0


def test_unanchored_back_segment_at_edge_not_blindly_flipped():
    # Segment opens with 12 back-facing low-face frames -> transitions smoothly -> never swapped
    kps = [_person_pose(front=False, face_conf=0.1) for _ in range(12)] + [_person_pose(front=True, face_conf=0.9) for _ in range(12)]
    # Smoothly narrow shoulders on boundary frame 11->12 to mimic a genuine turn
    kps[11][L_SHO, 0], kps[11][R_SHO, 0] = 0.495, 0.505
    kps[12][L_SHO, 0], kps[12][R_SHO, 0] = 0.505, 0.495
    frames = _wrap_frames(kps)
    fixed = resolve_orientation_continuity(frames, fps=15.0)
    assert fixed == 0
