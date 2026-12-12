"""Shared constants: paths, thresholds (from docs/rebuild/CONTRACT.md), COCO-17 layout."""

from __future__ import annotations

import os
from pathlib import Path

SCHEMA = "kc-analysis-v3"
IDS_SCHEMA = "kc-ids-v1"


def media_root() -> Path:
    """Local media root (`KC_MEDIA_ROOT` env var, else ~/Desktop/KC-local)."""
    env = os.environ.get("KC_MEDIA_ROOT")
    return Path(env).expanduser() if env else Path.home() / "Desktop" / "KC-local"


def library_dir(clip_id: str) -> Path:
    return media_root() / "library" / clip_id


# COCO-17 keypoint indices
NOSE, L_EYE, R_EYE, L_EAR, R_EAR = 0, 1, 2, 3, 4
L_SHO, R_SHO, L_ELB, R_ELB, L_WRI, R_WRI = 5, 6, 7, 8, 9, 10
L_HIP, R_HIP, L_KNE, R_KNE, L_ANK, R_ANK = 11, 12, 13, 14, 15, 16

# Limb = ((proximal, joint, distal)) ; image-plane segment angles are taken for
# proximal->joint and joint->distal.
LIMBS: dict[str, tuple[int, int, int]] = {
    "lArm": (L_SHO, L_ELB, L_WRI),
    "rArm": (R_SHO, R_ELB, R_WRI),
    "lLeg": (L_HIP, L_KNE, L_ANK),
    "rLeg": (R_HIP, R_KNE, R_ANK),
}
LIMB_ORDER = ("lArm", "rArm", "lLeg", "rLeg")
ARM_LIMBS = ("lArm", "rArm")
LEG_LIMBS = ("lLeg", "rLeg")
# Mirror (left-right flip) swaps these limbs
MIRROR_SWAP = {"lArm": "rArm", "rArm": "lArm", "lLeg": "rLeg", "rLeg": "lLeg"}

# Judgement thresholds (degrees / seconds / metres) for PERFECT, GREAT, GOOD
THRESHOLDS = {
    # arm/leg: calibrated on the noise floor of skilled-unison clips (2yP0YdrRn5w + -a1BDL2Jjsw, hold-only
    # leave-one-out errors, 997 arm / 4481 leg member-windows): arm p35/p65/p85 = 10/19/35 deg, leg p35/p65/p85 =
    # 7/12/21 deg, so a skilled group lands near 35 % PERFECT / 30 % GREAT / 20 % GOOD / 15 % MISS (see LOG A3).
    "arm": [10, 20, 35],
    "leg": [7, 12, 20],
    "timing": [0.03, 0.06, 0.10],  # s from the nearest beat; random phases score ~40 (GOOD), see timing.py
    "position": [0.15, 0.30, 0.45],
}
GRADE_POINTS = {"PERFECT": 100.0, "GREAT": 80.0, "GOOD": 50.0, "MISS": 0.0}
GRADES = ("PERFECT", "GREAT", "GOOD", "MISS")
# Grade of an averaged score: midpoints between the discrete point levels.
TOTAL_GRADE_CUTS = (90.0, 65.0, 25.0)

MEMBER_COLORS = [
    "#4F8CFF", "#FF5C8A", "#35D0A0", "#FFB020", "#A66BFF", "#2EC4F1",
    "#FF7A45", "#8BD450", "#F25FD0", "#E6D22E", "#6C7BFF", "#19C3B1",
    "#FF6B6B", "#7DD3FC", "#C084FC", "#FDBA74",
]

DEFAULT_STAGE_W = 10.0
DEFAULT_STAGE_D = 6.0
REF_PERSON_HEIGHT_M = 1.65
