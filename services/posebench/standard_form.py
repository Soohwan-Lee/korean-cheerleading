"""Absolute standard-form ("정석") grading layer, independent of team agreement.

Why this exists:
  `pilot_eval.py` compares each member against the team consensus ("team sync"). If an entire team
  holds a T-pose 30 deg too low or swings arm circles with bent elbows like windshield wipers, team
  sync reads "ok". This module evaluates basic cheerleading shapes, arm circles and steps against
  explicit, club-configurable biomechanical rules so team sync and standard form never hide each other.

Design principles:
  1. Proportion- and distance-invariant: every hold and circle feature is computed from 3D unit
     segment directions in the dancer's own body frame (or normalised by the dancer's own 3D arm
     length), so taller/shorter dancers and camera-distance / row changes do not shift scores.
  2. Configurable per club: thresholds live in `StandardProfile` with presets (`strict`, `default`,
     `relaxed`) and a JSON loader/saver plus a calibration interface for tutorial videos
     (`clip-01`, `clip-02`, `clip-03`, `clip-09` once downloaded).
  3. Threshold rationales (default preset):
     - straight_elbow_ok = 20 deg, off = 35 deg: SAM 3D Body straight-arm estimates have ~6-10 deg
       residual bend; >20 deg looks visibly soft, >35 deg is an unmistakable bent elbow.
     - plane_ok = 18 deg, off = 30 deg: monocular 3D depth noise is larger than in-plane noise
       (consistent with pilot_eval FLOOR_DEG["arm plane"] = 15 deg + 3 deg margin).
     - elev_ok = 15-18 deg, off = 25-28 deg: matches the 45 deg / 90 deg cheerleading angular grid
       (halfway between T=0 and High V=45 is 22.5 deg; >25 deg crosses into another shape).
     - circle_size_ok = 0.45, off = 0.30 (of pi * L_arm^2 in the 3D frontal plane): a clean full
       straight-arm circle traces ~0.60-0.95; <0.30 is severely shrunk or incomplete.
     - wiper detector: elbow bend > 35 deg AND (upper-arm frontal sweep < 110 deg OR
       upper_sweep / forearm_sweep < 0.55), catching forearm-only "wiper" waving directly.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np

from motion_units import arm_dirs, front_sweep
from moves import CHEER_SHAPES, name_arm
from pilot_eval import L_ELB, L_SHO, L_WRI, R_ELB, R_SHO, R_WRI, angle, body_frame, unit

FLIP = np.array([-1.0, 1.0, 1.0])
ELBOW_IDX = {"L": (L_SHO, L_ELB, L_WRI), "R": (R_SHO, R_ELB, R_WRI)}


@dataclass
class StandardProfile:
    """Adjustable standard-form thresholds (degrees unless noted)."""

    name: str = "default"
    # Straight-arm hold rules (T, High V, Low V, Touchdown, Diagonal, Punch front, single straight arms)
    straight_elbow_ok: float = 20.0
    straight_elbow_off: float = 35.0
    t_elev_ok: float = 15.0
    t_elev_off: float = 25.0
    diag_elev_ok: float = 18.0
    diag_elev_off: float = 28.0
    up_elev_min_ok: float = 70.0   # Touchdown: >= 70 deg ok, < 58 deg off
    up_elev_min_off: float = 58.0
    down_elev_max_ok: float = -65.0
    down_elev_max_off: float = -52.0
    plane_ok: float = 18.0
    plane_off: float = 30.0
    front_depth_min_ok: float = 60.0   # Punch front: >= 60 deg forward ok, < 45 deg off
    front_depth_min_off: float = 45.0
    symmetry_ok: float = 15.0
    symmetry_off: float = 25.0
    # Dagger / goal-post rules
    dagger_elbow_min: float = 65.0
    dagger_elbow_max: float = 130.0
    dagger_forearm_elev_min: float = 55.0
    # Arm-circle rules (3D body-frame frontal plane, normalised by dancer's own 3D arm length)
    circle_size_ok: float = 0.45
    circle_size_off: float = 0.30
    circle_elbow_ok: float = 22.0
    circle_elbow_off: float = 35.0
    circle_plane_ok: float = 25.0
    circle_plane_off: float = 40.0
    wiper_elbow_deg: float = 35.0
    wiper_upper_sweep_max: float = 110.0
    wiper_ratio_max: float = 0.55
    # Step rules
    kick_knee_ok: float = 30.0
    kick_knee_off: float = 45.0
    kick_lift_min: float = 0.16
    torso_pitch_ok: float = 25.0
    torso_pitch_off: float = 40.0

    def to_json(self, path: str | Path) -> None:
        Path(path).write_text(json.dumps(asdict(self), indent=2), encoding="utf-8")

    @classmethod
    def from_json(cls, path: str | Path) -> "StandardProfile":
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return cls(**data)


PROFILES: dict[str, StandardProfile] = {
    "default": StandardProfile(name="default"),
    "strict": StandardProfile(
        name="strict",
        straight_elbow_ok=15.0, straight_elbow_off=28.0,
        t_elev_ok=12.0, t_elev_off=20.0,
        diag_elev_ok=14.0, diag_elev_off=22.0,
        plane_ok=14.0, plane_off=24.0,
        symmetry_ok=12.0, symmetry_off=20.0,
        circle_size_ok=0.52, circle_size_off=0.38,
        circle_elbow_ok=18.0, circle_elbow_off=28.0,
        circle_plane_ok=20.0, circle_plane_off=32.0,
    ),
    "relaxed": StandardProfile(
        name="relaxed",
        straight_elbow_ok=25.0, straight_elbow_off=42.0,
        t_elev_ok=18.0, t_elev_off=30.0,
        diag_elev_ok=22.0, diag_elev_off=33.0,
        plane_ok=22.0, plane_off=36.0,
        symmetry_ok=18.0, symmetry_off=30.0,
        circle_size_ok=0.38, circle_size_off=0.25,
        circle_elbow_ok=26.0, circle_elbow_off=42.0,
        circle_plane_ok=30.0, circle_plane_off=46.0,
    ),
}


def get_profile(profile: str | StandardProfile | Path | None = None) -> StandardProfile:
    if profile is None:
        return PROFILES["default"]
    if isinstance(profile, StandardProfile):
        return profile
    if isinstance(profile, Path) or (isinstance(profile, str) and profile.endswith(".json")):
        return StandardProfile.from_json(profile)
    return PROFILES[profile]


def _canon_arm(u: np.ndarray, f: np.ndarray, side: str) -> tuple[np.ndarray, np.ndarray]:
    """Canonical right-arm coordinates (+out = -x, +up = +y, +forward = +z)."""
    if side == "L":
        return u * FLIP, f * FLIP
    return u, f


def _arm_geom(u: np.ndarray, f: np.ndarray, side: str) -> dict:
    """Length-free arm geometry in body frame (all angles in degrees)."""
    uc, fc = _canon_arm(u, f, side)
    elbow = float(angle(uc, fc))
    # Overall shoulder->hand direction assuming equal unit segment weights (length-free)
    h = unit(uc + fc)
    elev = float(np.degrees(np.arcsin(np.clip(h[1], -1.0, 1.0))))
    depth = float(np.degrees(np.arcsin(np.clip(h[2], -1.0, 1.0))))
    out_comp = float(-h[0])
    upper_elev = float(np.degrees(np.arcsin(np.clip(uc[1], -1.0, 1.0))))
    forearm_elev = float(np.degrees(np.arcsin(np.clip(fc[1], -1.0, 1.0))))
    en, _ = name_arm(uc, fc)
    return {
        "u": uc, "f": fc, "h": h, "elbow": elbow, "elev": elev, "depth": depth,
        "out": out_comp, "upper_elev": upper_elev, "forearm_elev": forearm_elev, "arm_name": en,
    }


def _base_family(arm_name: str) -> str:
    """Collapse '<dir> bent' and '<dir> straight' into the underlying directional family so a badly
    bent T / High V / Low V / Touchdown is still recognised and penalised for its bent elbow."""
    if arm_name.endswith(" bent"):
        return arm_name[:-5] + " straight"
    return arm_name


def infer_cheer_shape(gl: dict, gr: dict, collapse: bool = True) -> str | None:
    """Infer a canonical cheer shape name from canonical L/R arm geometry. With collapse=False a bent
    arm stays bent, so a group that holds an intentionally bent shape is not read as a straight one."""
    fl, fr = (_base_family(gl["arm_name"]), _base_family(gr["arm_name"])) if collapse else (gl["arm_name"], gr["arm_name"])
    pair = (fl, fr)
    if pair in CHEER_SHAPES:
        return CHEER_SHAPES[pair]
    if pair[::-1] in CHEER_SHAPES:
        return CHEER_SHAPES[pair[::-1]]
    return None


def _grade_value(val: float, ok: float, off: float) -> int:
    return 0 if val <= ok else (1 if val <= off else 2)


# Per-arm rule targets for canonical straight-arm families: (target_elev, elev_ok_attr, elev_off_attr, in_plane)
_SINGLE_ARM_TARGETS = {
    "side straight": (0.0, "t_elev_ok", "t_elev_off", True),
    "high diagonal straight": (45.0, "diag_elev_ok", "diag_elev_off", True),
    "low diagonal straight": (-45.0, "diag_elev_ok", "diag_elev_off", True),
    "up straight": (85.0, None, None, True),
    "down straight": (-85.0, None, None, False),
    "front straight": (0.0, "t_elev_ok", "t_elev_off", False),
}

_SHAPE_TARGETS = {
    "T": ("side straight", "side straight", True),
    "High V": ("high diagonal straight", "high diagonal straight", True),
    "Low V": ("low diagonal straight", "low diagonal straight", True),
    "Touchdown": ("up straight", "up straight", True),
    "Arms down": ("down straight", "down straight", False),
    "Punch front (both)": ("front straight", "front straight", True),
    "Daggers / goal post": ("bent up (dagger)", "bent up (dagger)", True),
    "Hands on hips": ("hand on hip", "hand on hip", False),
}


def _check_single_arm(side: str, g: dict, target_family: str, prof: StandardProfile) -> list[tuple[int, float, str]]:
    """Return list of (status 0/1/2, excess_deg, reason) for one arm against a canonical target."""
    checks: list[tuple[int, float, str]] = []
    if target_family in _SINGLE_ARM_TARGETS:
        t_elev, ok_a, off_a, in_plane = _SINGLE_ARM_TARGETS[target_family]
        # 1. Elbow straightness
        es = _grade_value(g["elbow"], prof.straight_elbow_ok, prof.straight_elbow_off)
        checks.append((es, g["elbow"], f"{side} elbow bent {g['elbow']:.0f}deg"))
        # 2. Elevation target
        if target_family == "up straight":
            # Touchdown: arm must be near vertical
            short = max(0.0, 90.0 - g["elev"])
            s = 0 if g["elev"] >= prof.up_elev_min_ok else (1 if g["elev"] >= prof.up_elev_min_off else 2)
            checks.append((s, short, f"{side} arm low {g['elev']:.0f}deg (up >= {prof.up_elev_min_ok:.0f}deg)"))
        elif target_family == "down straight":
            s = 0 if g["elev"] <= prof.down_elev_max_ok else (1 if g["elev"] <= prof.down_elev_max_off else 2)
            checks.append((s, max(0.0, g["elev"] - prof.down_elev_max_ok), f"{side} arm not down {g['elev']:.0f}deg"))
        else:
            err = abs(g["elev"] - t_elev)
            ok_v, off_v = getattr(prof, ok_a), getattr(prof, off_a)
            s = _grade_value(err, ok_v, off_v)
            tag = "high" if g["elev"] > t_elev else "low"
            checks.append((s, err, f"{side} arm {tag} {err:.0f}deg (elev {g['elev']:+.0f} vs {t_elev:+.0f})"))
        # 3. Body plane or forward alignment
        if in_plane:
            pd = abs(g["depth"])
            ps = _grade_value(pd, prof.plane_ok, prof.plane_off)
            dtag = "forward" if g["depth"] > 0 else "back"
            checks.append((ps, pd, f"{side} arm {dtag} {pd:.0f}deg out of plane"))
        elif target_family == "front straight":
            s = 0 if g["depth"] >= prof.front_depth_min_ok else (1 if g["depth"] >= prof.front_depth_min_off else 2)
            checks.append((s, max(0.0, 90.0 - g["depth"]), f"{side} punch not forward ({g['depth']:.0f}deg)"))
    elif target_family == "bent up (dagger)":
        eb = g["elbow"]
        if prof.dagger_elbow_min <= eb <= prof.dagger_elbow_max:
            checks.append((0, 0.0, f"{side} dagger elbow ok"))
        else:
            err = min(abs(eb - prof.dagger_elbow_min), abs(eb - prof.dagger_elbow_max))
            checks.append((1 if err <= 15.0 else 2, err, f"{side} dagger elbow {eb:.0f}deg"))
        if g["forearm_elev"] < prof.dagger_forearm_elev_min:
            err = prof.dagger_forearm_elev_min - g["forearm_elev"]
            checks.append((1 if err <= 15.0 else 2, err, f"{side} dagger forearm tilt {g['forearm_elev']:.0f}deg"))
    elif target_family == "hand on hip":
        if g["elbow"] < 45.0:
            checks.append((2, 45.0 - g["elbow"], f"{side} hand-on-hip arm too straight ({g['elbow']:.0f}deg)"))
        else:
            checks.append((0, 0.0, f"{side} hand on hip ok"))
    return checks


def grade_hold_standard(
    dirs_m: dict[str, np.ndarray],
    f: int,
    profile: StandardProfile | str | None = None,
    expected_shape: str | None = None,
    group_ref_f: dict[str, np.ndarray] | None = None,
) -> dict:
    """Grade one member's landing pose against absolute cheerleading standard-form rules.

    Parameters
    ----------
    dirs_m : dict[str, ndarray]
        Member's body-frame unit segment directions (from `pilot_eval.segment_dirs`).
    f : int
        Frame index of the landing.
    profile : StandardProfile or preset name
        Adjustable thresholds.
    expected_shape : str, optional
        If known (e.g. from routine plan, tutorial reference, or self-test), grade against this
        canonical shape directly (so a 30 deg low T is graded as T, not misread as Low V).
    group_ref_f : dict[str, ndarray], optional
        If provided (and `expected_shape` is None), infer the intended canonical shape from the
        group reference pose rather than the member's potentially mistaken pose.
    """
    prof = get_profile(profile)
    req = ("L upper arm", "L forearm", "R upper arm", "R forearm")
    if any(np.isnan(dirs_m[k][f]).any() for k in req):
        return {"shape": None, "status": None, "worst": None, "checks": []}

    gl = _arm_geom(dirs_m["L upper arm"][f], dirs_m["L forearm"][f], "L")
    gr = _arm_geom(dirs_m["R upper arm"][f], dirs_m["R forearm"][f], "R")

    shape = expected_shape
    ref_gl, ref_gr = gl, gr
    have_ref = False
    if shape is None and group_ref_f is not None and not any(np.isnan(group_ref_f[k]).any() for k in req):
        ref_gl = _arm_geom(group_ref_f["L upper arm"], group_ref_f["L forearm"], "L")
        ref_gr = _arm_geom(group_ref_f["R upper arm"], group_ref_f["R forearm"], "R")
        shape = infer_cheer_shape(ref_gl, ref_gr, collapse=False)
        have_ref = True
    if shape is None and not have_ref:
        return {"shape": None, "status": None, "worst": None, "checks": []}
    # no named shape for the group (or no group reference): no standard-form verdict. Guessing the shape
    # from the member's own pose would grade a member against what they did, not what was asked.

    checks: list[tuple[int, float, str]] = []
    if shape in _SHAPE_TARGETS:
        tl, tr, check_sym = _SHAPE_TARGETS[shape]
        checks += _check_single_arm("L", gl, tl, prof)
        checks += _check_single_arm("R", gr, tr, prof)
        if check_sym:
            de = abs(gl["elev"] - gr["elev"])
            dd = abs(gl["depth"] - gr["depth"])
            se = _grade_value(de, prof.symmetry_ok, prof.symmetry_off)
            sd = _grade_value(dd, prof.symmetry_ok, prof.symmetry_off)
            checks.append((se, de, f"asymmetric height {de:.0f}deg"))
            checks.append((sd, dd, f"asymmetric depth {dd:.0f}deg"))
    elif shape == "Diagonal":
        # Pick which side is high diagonal vs low diagonal from reference (or member)
        l_high = ref_gl["elev"] >= ref_gr["elev"]
        tl = "high diagonal straight" if l_high else "low diagonal straight"
        tr = "low diagonal straight" if l_high else "high diagonal straight"
        checks += _check_single_arm("L", gl, tl, prof)
        checks += _check_single_arm("R", gr, tr, prof)
    else:
        # Mixed / non-canonical whole pose: still check each arm the group holds straight (an arm the
        # group holds bent is meant to be bent and is not graded as a bent straight arm)
        fl, fr = ref_gl["arm_name"], ref_gr["arm_name"]
        if fl in _SINGLE_ARM_TARGETS:
            checks += _check_single_arm("L", gl, fl, prof)
        if fr in _SINGLE_ARM_TARGETS:
            checks += _check_single_arm("R", gr, fr, prof)
        if not checks:
            return {"shape": shape, "status": None, "worst": None, "checks": []}

    checks_sorted = sorted(checks, key=lambda x: (x[0], x[1]), reverse=True)
    worst_s, _, worst_msg = checks_sorted[0]
    flagged = [msg for s, _, msg in checks_sorted if s >= 1]
    return {
        "shape": shape or f"L:{_base_family(ref_gl['arm_name'])} / R:{_base_family(ref_gr['arm_name'])}",
        "status": int(worst_s),
        "worst": worst_msg if worst_s >= 1 else None,
        "flags": flagged,
        "L_elbow_deg": round(gl["elbow"], 1),
        "R_elbow_deg": round(gr["elbow"], 1),
        "L_elev_deg": round(gl["elev"], 1),
        "R_elev_deg": round(gr["elev"], 1),
        "L_depth_deg": round(gl["depth"], 1),
        "R_depth_deg": round(gr["depth"], 1),
    }


def _hull_area_2d(p: np.ndarray) -> float:
    p = p[np.isfinite(p).all(1)]
    if len(p) < 3:
        return 0.0
    pts = sorted(map(tuple, p))

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower, upper = [], []
    for q in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], q) <= 0:
            lower.pop()
        lower.append(q)
    for q in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], q) <= 0:
            upper.pop()
        upper.append(q)
    h = np.array(lower[:-1] + upper[:-1])
    x, y = h[:, 0], h[:, 1]
    return float(0.5 * abs(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1))))


def grade_circle_standard(
    k3_seg: np.ndarray,
    side: str,
    profile: StandardProfile | str | None = None,
) -> dict | None:
    """Absolute standard-form evaluation of one member's arm circle over a frame slice (F, 25, 3).

    100% invariant to arm length and camera distance:
      - `size_3d`: convex hull area of the 3D wrist trajectory projected onto the dancer's body
        frontal plane (x, y), normalised by pi * (L_upper + L_forearm)^2 where bone lengths are
        measured from this same dancer's 3D segment lengths.
      - `wiper_circle`: explicitly catches forearm-only waving from a bent elbow by comparing
        upper-arm frontal sweep against forearm frontal sweep alongside elbow bend.
    """
    prof = get_profile(profile)
    sh, el, wr = ELBOW_IDX[side]
    ok = (~np.isnan(k3_seg[:, [sh, el, wr, 11, 12, 5, 6]]).any(axis=(1, 2)))
    if ok.sum() < 4 or ok.mean() < 0.7:
        return None
    k = k3_seg[ok]
    R = body_frame(k)
    u_vec = k[:, el] - k[:, sh]
    f_vec = k[:, wr] - k[:, el]
    w_vec = k[:, wr] - k[:, sh]

    lu = np.linalg.norm(u_vec, axis=-1)
    lf = np.linalg.norm(f_vec, axis=-1)
    arm_len = float(np.nanmedian(lu + lf))
    if not np.isfinite(arm_len) or arm_len < 1e-6:
        return None

    # Wrist path in the dancer's body frame, normalised by own straight-arm length
    w_body = np.einsum("fij,fj->fi", R, w_vec) / arm_len
    size_3d = _hull_area_2d(w_body[:, :2]) / np.pi

    # Segment directions in canonical right-arm frame for sweep & depth
    u_body = unit(np.einsum("fij,fj->fi", R, u_vec))
    f_body = unit(np.einsum("fij,fj->fi", R, f_vec))
    w_dir = unit(w_body)
    if side == "R":
        u_body = u_body * FLIP
        f_body = f_body * FLIP
        w_dir = w_dir * FLIP

    bend = angle(u_body, f_body)
    elbow_bend_med = float(np.nanmedian(bend))
    depth = np.abs(np.degrees(np.arcsin(np.clip(w_dir[:, 2], -1.0, 1.0))))
    out_of_plane_p90 = float(np.nanpercentile(depth, 90))
    sweep_wrist = float(front_sweep(w_dir))
    upper_sweep = float(front_sweep(u_body))
    forearm_sweep = float(front_sweep(f_body))
    wiper_ratio = float(upper_sweep / max(forearm_sweep, 1.0))

    flags = []
    status = 0
    # Wiper check: bent elbow + upper arm barely sweeps compared to forearm
    is_wiper = (
        elbow_bend_med > prof.wiper_elbow_deg
        and (upper_sweep < prof.wiper_upper_sweep_max or wiper_ratio < prof.wiper_ratio_max)
    )
    if is_wiper:
        flags.append("wiper_circle")
        status = 2
    if elbow_bend_med > prof.circle_elbow_off:
        flags.append("bent_elbow_std")
        status = max(status, 2)
    elif elbow_bend_med > prof.circle_elbow_ok:
        flags.append("soft_elbow_std")
        status = max(status, 1)
    if size_3d < prof.circle_size_off:
        flags.append("small_circle_std")
        status = max(status, 2)
    elif size_3d < prof.circle_size_ok:
        flags.append("medium_circle_std")
        status = max(status, 1)
    if out_of_plane_p90 > prof.circle_plane_off:
        flags.append("out_of_plane_std")
        status = max(status, 2)
    elif out_of_plane_p90 > prof.circle_plane_ok:
        flags.append("slight_plane_std")
        status = max(status, 1)

    return {
        "status": int(status),
        "flags": flags,
        "size_3d": round(float(size_3d), 3),
        "sweep_deg": round(sweep_wrist, 0),
        "upper_sweep_deg": round(upper_sweep, 0),
        "forearm_sweep_deg": round(forearm_sweep, 0),
        "wiper_ratio": round(wiper_ratio, 2),
        "elbow_bend_deg": round(elbow_bend_med, 1),
        "out_of_plane_deg": round(out_of_plane_p90, 1),
    }


def grade_step_standard(
    step_info: dict,
    k3_seg: np.ndarray | None = None,
    profile: StandardProfile | str | None = None,
) -> dict:
    """Absolute standard-form evaluation for a single count's step."""
    prof = get_profile(profile)
    kind = step_info.get("step", "unknown")
    if kind in ("unknown", "plant"):
        return {"step": kind, "status": 0 if kind == "plant" else None, "flags": []}

    flags = []
    status = 0
    if kind == "kick":
        foot = step_info.get("foot")
        if foot and foot in step_info:
            kb = step_info[foot].get("knee_bend_min", 0.0)
            ml = step_info[foot].get("max_lift", 0.0)
            if kb > prof.kick_knee_off:
                flags.append(f"bent_kick_knee ({kb:.0f}deg)")
                status = max(status, 2)
            elif kb > prof.kick_knee_ok:
                flags.append(f"soft_kick_knee ({kb:.0f}deg)")
                status = max(status, 1)
            if ml < prof.kick_lift_min:
                flags.append(f"low_kick ({ml:.2f})")
                status = max(status, 1)
    elif kind == "jump":
        l_lift = step_info.get("L", {}).get("max_lift", 0.0)
        r_lift = step_info.get("R", {}).get("max_lift", 0.0)
        if abs(l_lift - r_lift) > 0.14:
            flags.append(f"asymmetric_jump (L {l_lift:.2f} vs R {r_lift:.2f})")
            status = max(status, 1)

    # Torso uprightness check for floor work / kicks when 3D segment is provided
    if k3_seg is not None and kind in ("kneel", "squat", "lunge", "kick"):
        ok = ~np.isnan(k3_seg[:, [L_SHO, R_SHO, 11, 12]]).any(axis=(1, 2))
        if ok.sum() >= 2:
            k = k3_seg[ok]
            torso = (k[:, L_SHO] + k[:, R_SHO]) / 2 - (k[:, 11] + k[:, 12]) / 2
            tu = unit(torso)
            # In camera-space SAM3D, vertical up is close to the clip's median torso; here we measure
            # forward pitch via torso vs leg-hip plane only when standing, skipped if world up unavailable.
            R = body_frame(k)
            # Head-over-hips alignment in body frame: nose forward offset relative to shoulder midpoint
            if not np.isnan(k[:, 0]).any():
                head = unit(np.einsum("fij,fj->fi", R, k[:, 0] - (k[:, L_SHO] + k[:, R_SHO]) / 2))
                fwd = float(np.nanmedian(np.degrees(np.arcsin(np.clip(head[:, 2], -1.0, 1.0)))))
                if fwd > prof.torso_pitch_off + 20.0:
                    flags.append(f"head_dropped ({fwd:.0f}deg)")
                    status = max(status, 1)

    return {"step": kind, "status": int(status), "flags": flags}


def calibrate_profile_from_clips(
    sessions: list[dict],
    base_profile: StandardProfile | None = None,
) -> StandardProfile:
    """Placeholder interface for future tutorial-video calibration (e.g. clip-01/02/03/09 once
    downloaded): measures p75 / p95 of elbow bend, elevation error and plane depth on verified
    tutorial holds and returns a club-calibrated `StandardProfile`.
    """
    prof = StandardProfile(**asdict(base_profile or PROFILES["default"]))
    if not sessions:
        return prof
    elbows, planes = [], []
    for S in sessions:
        bi = S["beat_idx"]
        for i in np.where(S["beats_in"] & S["is_hold"])[0]:
            f = int(bi[i])
            for m in range(S["M"]):
                res = grade_hold_standard(S["dirs"][m], f, prof)
                if res["status"] is not None and res["shape"] in ("T", "High V", "Low V", "Touchdown", "Diagonal"):
                    elbows.extend([res["L_elbow_deg"], res["R_elbow_deg"]])
                    planes.extend([abs(res["L_depth_deg"]), abs(res["R_depth_deg"])])
    if len(elbows) >= 10:
        prof.name = "calibrated"
        prof.straight_elbow_ok = float(max(12.0, np.percentile(elbows, 75)))
        prof.straight_elbow_off = float(max(prof.straight_elbow_ok * 1.5, np.percentile(elbows, 95)))
        prof.plane_ok = float(max(12.0, np.percentile(planes, 75)))
        prof.plane_off = float(max(prof.plane_ok * 1.5, np.percentile(planes, 95)))
    return prof
