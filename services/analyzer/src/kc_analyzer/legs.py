"""Lower-body attribute of a normalised snippet frame (A8b).

Classes (`L` / `R` = viewer-left / viewer-right, the same audience-view convention as the arm poses):
  stand, step-L/R (feet shifted sideways), wide (feet far apart), crouch (hips low, knees bent), kneel (a knee on the
  floor level with its ankle), lift-L/R (one ankle clearly above the other). `None` = unknown (leg joints too uncertain).
Everything is in torso units (hip root, y up) and relative to the member's own standing leg length, so it does not
depend on how far the dancer is from the camera. Thresholds were set by looking at synthetic stick-figure sheets, not
against labelled data: treat the classes as a coarse filter, not a measurement.
"""

from __future__ import annotations

import numpy as np

LEG_CLASSES = ("stand", "step-L", "step-R", "wide", "kneel", "crouch", "lift-L", "lift-R")
# hold moves keep stand / step / wide; these are moved out into their own moves
GATED = ("kneel", "crouch", "lift-L", "lift-R")
DEFAULT_LEG_REF = 1.62  # median hip-to-ankle drop of a standing dancer in torso units (5-95 %: 1.43-1.76 over the corpus)

MIN_LEG_CONF = 0.6  # mean (over the hold) of the weakest of knees/ankles
KNEEL_SHANK = 0.15  # knee at most this far above its ankle (torso units) ...
KNEEL_RATIO = 0.8  # ... and the ankles this low relative to a standing leg
CROUCH_RATIO = 0.78
CROUCH_KNEE = 0.85
LIFT = 0.3
WIDE_SEP = 1.35
STEP_MID = 0.3
STAND_MIN_DROP = 1.33  # absolute: a stand/step/wide stance needs the mean hip-to-ankle drop >= this many torsos, else it is a low (crouch) stance


def leg_reference(kp: np.ndarray, width: int, height: int, min_torso_px: float = 40.0) -> float | None:
    """Standing hip-to-ankle vertical drop (torso units) of one member: 80th percentile over frames whose hips/ankles are
    confident. `kp` is the member's (n,17,3) normalised-image track. None when there is too little evidence."""
    px = kp * np.array([width, height, 1.0])
    hip = (px[:, 11, :2] + px[:, 12, :2]) / 2
    sho = (px[:, 5, :2] + px[:, 6, :2]) / 2
    ank = (px[:, 15, :2] + px[:, 16, :2]) / 2
    tor = np.linalg.norm(sho - hip, axis=1)
    ok = (tor > min_torso_px) & (px[:, [11, 12, 15, 16], 2].min(axis=1) > 0.5)
    if ok.sum() < 30:
        return None
    return float(np.percentile((ank[ok, 1] - hip[ok, 1]) / tor[ok], 80))


def classify(hold: np.ndarray, ref: float = DEFAULT_LEG_REF) -> str | None:
    """`hold`: (F,17,3) normalised frames of the held part of a beat."""
    lc = float(np.mean(hold[:, 13:17, 2].min(axis=1)))
    if lc < MIN_LEG_CONF:
        return None
    h = np.median(hold, axis=0)
    left_first = h[15, 0] <= h[16, 0]  # viewer-left ankle = smaller x
    a_l, a_r = (h[15], h[16]) if left_first else (h[16], h[15])
    k_l, k_r = (h[13], h[14]) if left_first else (h[14], h[13])
    ratio = -(a_l[1] + a_r[1]) / 2 / ref
    knee = -(k_l[1] + k_r[1]) / 2 / (ref * 0.5)
    shank = min(k_l[1] - a_l[1], k_r[1] - a_r[1])
    lift = float(a_l[1] - a_r[1])
    sep = float(a_r[0] - a_l[0])
    mid = float((a_l[0] + a_r[0]) / 2)
    if shank < KNEEL_SHANK and ratio < KNEEL_RATIO:
        return "kneel"
    if ratio < CROUCH_RATIO and knee < CROUCH_KNEE:
        return "crouch"
    if lift > LIFT:
        return "lift-L"
    if lift < -LIFT:
        return "lift-R"
    if -(a_l[1] + a_r[1]) / 2 < STAND_MIN_DROP:  # j6ErVC36jiM crouched members read as `stand` against a clip-level ref (web W5 measured crouch 1.15, stand 1.57)
        return "crouch"
    if sep > WIDE_SEP:
        return "wide"
    if abs(mid) > STEP_MID:
        return "step-L" if mid < 0 else "step-R"
    return "stand"


_MIRROR = {"step-L": "step-R", "step-R": "step-L", "lift-L": "lift-R", "lift-R": "lift-L"}


def mirror_leg(c: str | None) -> str | None:
    return _MIRROR.get(c, c) if c is not None else None


def dominant(per_beat: list[str | None]) -> str | None:
    known = [c for c in per_beat if c is not None]
    if not known:
        return None
    return known[0] if len(set(known)) == 1 else "mixed"
