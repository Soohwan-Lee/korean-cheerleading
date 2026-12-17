"""Catalogue of real whole-body 4-count cheerleading phrases and shared kinematic metrics.

Extracts clean, tracked, unoccluded 4-count whole-body phrases (arms + legs + torso + pelvis + accent)
from the real squad base windows (`moves/sources.tsv`, style == "base") and the 30 fps practice-clothes
tutorial windows (`basics.py`), groups near-duplicates by (arm pairs, leg/step pattern), attaches a
left-right mirrored twin to each phrase, selects a curated core of 10-20 phrases covering the squad's
most common whole-body patterns (named with tutorial move names from `basics.dictionary()` where they
match), writes `<KC_MEDIA_ROOT>/library/phrases.json` (private), and renders per-phrase 4-frame real
video contact sheets for human review.

usage (from services/posebench with KC_MEDIA_ROOT set):
  uv run python phrases.py [--out <phrases.json>] [--contacts <dir>] [--core 16]
"""

from __future__ import annotations

import argparse
import json
import os
import re
from collections import Counter, defaultdict
from pathlib import Path

import cv2
import numpy as np
from scipy.spatial.transform import Rotation as Rot

from canon_eval import excluded_count_mask
from cheer_canon import KO, PAIRS, decode_member
from clips import load_role_exempt, media_root, work_root
from geom3d import L_ANK, L_HIP, L_KNE, L_SHO, R_ANK, R_HIP, R_KNE, R_SHO, angle, body_frame, segment_dirs, unit

CAM_UP = np.array([0.0, -1.0, 0.0], dtype=float)
MAX_PHRASE_YAW_DEG = 70.0  # keep frontal & diagonal turns; reject 180-deg back turns
STEP_LIFT_MIN_M = 0.045  # 3D floor-coord foot lift threshold for a step
STEP_STANCE_CHG_M = 0.12  # 3D ankle spacing change threshold for step out / close
STEP_STRIDE_MIN_M = 0.12  # 3D planted-foot odometry stride threshold
LAND_PELVIS_DROP_M = 0.05  # pelvis height drop threshold for landing / absorption
STEP_TOKENS = frozenset({"step out", "close", "step", "tap", "kick", "knee up"})

# Reusable 3D arm joint triplets (shoulder, elbow, wrist)
_ARM_IDX = {"L": (5, 7, 9), "R": (6, 8, 10)}


# ---------------------------------------------------------------- shared geometry & kinematics


def _align_vec_rotvec(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    a, b = unit(np.asarray(src, float)), unit(np.asarray(dst, float))
    v = np.cross(a, b)
    s = float(np.linalg.norm(v))
    c = float(np.clip(np.dot(a, b), -1.0, 1.0))
    if s < 1e-8:
        return np.zeros(3) if c > 0 else np.array([np.pi, 0.0, 0.0])
    return (v / s) * float(np.arctan2(s, c))


def level_session_rotations(S: dict) -> tuple[np.ndarray, Rot, Rot]:
    """Compute window standing vertical `up_w` and camera/model leveling rotations (`up_w -> CAM_UP`)."""
    from mhr_fit import CAM_TO_MODEL

    torso = []
    for m in range(S["M"]):
        k = S["k3"][:, m]
        v = (k[:, L_SHO] + k[:, R_SHO]) / 2 - (k[:, L_HIP] + k[:, R_HIP]) / 2
        ok = ~np.isnan(v).any(1)
        if ok.any():
            torso.append(v[ok])
    if not torso:
        return CAM_UP.copy(), Rot.identity(), Rot.identity()
    up_w = unit(np.median(np.concatenate(torso), axis=0))
    rv = _align_vec_rotvec(up_w, CAM_UP)
    return up_w, Rot.from_rotvec(rv), Rot.from_rotvec(rv * CAM_TO_MODEL)


def level_keypoints(k: np.ndarray, lvl_cam: Rot) -> np.ndarray:
    """Apply camera-frame leveling rotation `lvl_cam` to `(T, J, 3)` keypoints."""
    return lvl_cam.apply(k.reshape(-1, 3)).reshape(k.shape)


def pelvis_height_series(k_lvl: np.ndarray) -> np.ndarray:
    """Per-frame hip-midpoint height (m) above the lowest ankle in leveled cam coords (`CAM_UP = [0, -1, 0]`)."""
    hip_y = 0.5 * (k_lvl[:, L_HIP, 1] + k_lvl[:, R_HIP, 1])
    floor_y = np.maximum(k_lvl[:, L_ANK, 1], k_lvl[:, R_ANK, 1])
    return floor_y - hip_y


def standing_pelvis_height(k_lvl: np.ndarray, dirs: dict[str, np.ndarray] | None = None) -> float:
    """Dancer's median standing pelvis height (m) above the lowest ankle."""
    h = pelvis_height_series(k_lvl)
    ok = np.isfinite(h)
    if dirs is not None:
        from generate4 import _leg_state_sided

        stand_mask = np.zeros(len(k_lvl), bool)
        for fi in range(len(k_lvl)):
            if ok[fi]:
                lg, _, _, _ = _leg_state_sided(dirs, fi)
                stand_mask[fi] = lg == "stand"
        if stand_mask.sum() >= 5:
            return float(np.median(h[stand_mask]))
    if ok.any():
        # Upper 60% of finite heights approximates standing frames when leg labels aren't supplied
        vals = h[ok]
        return float(np.median(vals[vals >= np.percentile(vals, 40)]))
    return 0.85


def frame_body_metrics(k_lvl: np.ndarray, fi: int, stand_pelv_h: float | None = None) -> dict[str, float]:
    """Torso lean/pitch/roll/twist, pelvis height/turn, knee angles and foot spacing at frame `fi`.

    Expects `k_lvl` in leveled camera coords (`CAM_UP = [0, -1, 0]`, `+x` audience-right / dancer's left,
    `-z` toward camera / audience front).
    """
    kp = k_lvl[fi]
    l_sho, r_sho = kp[L_SHO], kp[R_SHO]
    l_hip, r_hip = kp[L_HIP], kp[R_HIP]
    l_kne, r_kne = kp[L_KNE], kp[R_KNE]
    l_ank, r_ank = kp[L_ANK], kp[R_ANK]

    hip_mid = 0.5 * (l_hip + r_hip)
    sho_mid = 0.5 * (l_sho + r_sho)
    t_vec = unit(sho_mid - hip_mid)

    # Torso lean from vertical (deg, >= 0)
    torso_lean = float(np.degrees(np.arccos(np.clip(float(np.dot(t_vec, CAM_UP)), -1.0, 1.0))))

    # Pelvis horizontal frame: px = horizontal L_HIP - R_HIP, pfwd = cross(px, CAM_UP)
    p_side = l_hip - r_hip
    p_side = p_side - float(np.dot(p_side, CAM_UP)) * CAM_UP
    p_norm = float(np.linalg.norm(p_side))
    px = p_side / p_norm if p_norm > 1e-6 else np.array([1.0, 0.0, 0.0])
    pfwd = unit(np.cross(px, CAM_UP))

    torso_pitch = float(np.degrees(np.arcsin(np.clip(float(np.dot(t_vec, pfwd)), -1.0, 1.0))))
    torso_roll = float(np.degrees(np.arcsin(np.clip(float(np.dot(t_vec, px)), -1.0, 1.0))))

    # Shoulder horizontal axis & axial twist (shoulder yaw relative to pelvis yaw)
    s_side = l_sho - r_sho
    s_side = s_side - float(np.dot(s_side, CAM_UP)) * CAM_UP
    s_norm = float(np.linalg.norm(s_side))
    sx = s_side / s_norm if s_norm > 1e-6 else px
    torso_twist = float(np.degrees(np.arctan2(float(np.dot(np.cross(px, sx), CAM_UP)), float(np.dot(px, sx)))))

    # Pelvis turn relative to audience front (+x horizontal axis)
    x_cam = np.array([1.0, 0.0, 0.0])
    pelvis_turn = float(np.degrees(np.arctan2(float(np.dot(np.cross(x_cam, px), CAM_UP)), float(np.dot(x_cam, px)))))

    # Pelvis height above lowest ankle (+y is down)
    floor_y = max(float(l_ank[1]), float(r_ank[1]))
    pelv_h = floor_y - float(hip_mid[1])
    pelv_rel = (pelv_h - float(stand_pelv_h)) if stand_pelv_h is not None else 0.0

    # Knee flexion angles (deg, 0 = straight)
    kL = float(angle(unit(l_kne - l_hip), unit(l_ank - l_kne)))
    kR = float(angle(unit(r_kne - r_hip), unit(r_ank - r_kne)))
    foot_sp = float(np.hypot(l_ank[0] - r_ank[0], l_ank[2] - r_ank[2]))

    return {
        "torso_lean_deg": round(torso_lean, 2),
        "torso_pitch_deg": round(torso_pitch, 2),
        "torso_roll_deg": round(torso_roll, 2),
        "torso_twist_deg": round(torso_twist, 2),
        "pelvis_turn_deg": round(pelvis_turn, 2),
        "pelvis_height_m": round(pelv_h, 4),
        "pelvis_height_rel_m": round(pelv_rel, 4),
        "knee_L_deg": round(kL, 2),
        "knee_R_deg": round(kR, 2),
        "knee_max_deg": round(max(kL, kR), 2),
        "knee_min_deg": round(min(kL, kR), 2),
        "foot_spacing_m": round(foot_sp, 4),
    }


def _arm_change_deg(k_seg: np.ndarray) -> float:
    """Combined 3D arm angular change / excursion (deg) from frame 0 to frame -1 in the dancer's body frame."""
    if len(k_seg) < 2:
        return 0.0
    R_b = body_frame(k_seg)
    mags = []
    for side in "LR":
        s_i, e_i, w_i = _ARM_IDX[side]
        sw = unit(np.einsum("fij,fj->fi", R_b, k_seg[:, w_i] - k_seg[:, s_i]))
        uu = unit(np.einsum("fij,fj->fi", R_b, k_seg[:, e_i] - k_seg[:, s_i]))
        ff = unit(np.einsum("fij,fj->fi", R_b, k_seg[:, w_i] - k_seg[:, e_i]))
        d_sw = float(angle(sw[0], sw[-1]))
        d_uf = 0.5 * (float(angle(uu[0], uu[-1])) + float(angle(ff[0], ff[-1])))
        exc = float(np.max(angle(sw, np.broadcast_to(sw[0], sw.shape)))) if len(sw) > 2 else d_sw
        mags.append(max(d_sw, d_uf, 0.7 * exc))
    return float(0.65 * max(mags) + 0.35 * min(mags))


def _wrist_peak_timing(k_seg: np.ndarray, arm_mag: float) -> tuple[float, float]:
    """Normalized wrist-speed peak position in [0, 1] and derived snap hold_frac in [0.48, 0.72].

    A minimum-jerk snap starting at `hold_frac` and landing at 1.0 reaches peak speed at
    `0.5 * (hold_frac + 1.0)`, so `hold_frac = clip(2 * peak_frac - 1.0, 0.48, 0.72)`.
    """
    if len(k_seg) < 3 or arm_mag < 10.0:
        return 0.825, 0.65
    R_b = body_frame(k_seg)
    spds = []
    for side in "LR":
        s_i, _, w_i = _ARM_IDX[side]
        w_rel = np.einsum("fij,fj->fi", R_b, k_seg[:, w_i] - k_seg[:, s_i])
        spds.append(np.linalg.norm(np.diff(w_rel, axis=0), axis=-1))
    comb = np.maximum(spds[0], spds[1])
    if float(np.max(comb)) < 1e-4:
        return 0.825, 0.65
    pk = int(np.argmax(comb))
    peak_frac = float((pk + 0.5) / max(len(comb), 1))
    snap_hold = float(np.clip(2.0 * peak_frac - 1.0, 0.48, 0.72))
    return round(peak_frac, 4), round(snap_hold, 4)


def circular_median_angle(angles_rad: np.ndarray | list[float]) -> float:
    """Robust circular median angle in (-pi, pi] via arctan2(median(sin), median(cos)), immune to unwrap drift."""
    a = np.asarray(angles_rad, dtype=float)
    a = a[np.isfinite(a)]
    if len(a) == 0:
        return 0.0
    ms, mc = float(np.median(np.sin(a))), float(np.median(np.cos(a)))
    if ms * ms + mc * mc < 1e-12:
        ms, mc = float(np.mean(np.sin(a))), float(np.mean(np.cos(a)))
    return float(np.arctan2(ms, mc))


def window_front_turn(
    k_lvl: np.ndarray,
    ok_mask: np.ndarray | None = None,
    up: np.ndarray = CAM_UP,
) -> float:
    """Member's window-wide frontal facing turn (rad) about `up` using circular median."""
    from generate4 import facing_turn

    if ok_mask is not None:
        idx = np.nonzero(np.asarray(ok_mask, dtype=bool))[0]
    else:
        idx = np.nonzero(~np.isnan(k_lvl[:, 5:17]).any((1, 2)))[0]
    if len(idx) < 5:
        return 0.0
    return circular_median_angle([facing_turn(k_lvl[int(fi)], up) for fi in idx])


def fill_k3_gaps(k3m: np.ndarray, good_mask: np.ndarray, max_gap: int = 1) -> np.ndarray:
    """Linearly interpolate interior contiguous bad runs of length `<= max_gap` in `(T, J, 3)` keypoints."""
    out = np.asarray(k3m, dtype=np.float32).copy()
    if max_gap <= 0:
        return out
    good = np.asarray(good_mask, dtype=bool)
    n = len(good)
    f = 0
    while f < n:
        if good[f]:
            f += 1
            continue
        g = f
        while g < n and not good[g]:
            g += 1
        run_len = g - f
        if 0 < run_len <= max_gap and f > 0 and g < n and good[f - 1] and good[g]:
            w = (np.arange(f, g, dtype=np.float32) - (f - 1)) / float(g - (f - 1))
            out[f:g] = out[f - 1][None] * (1.0 - w[:, None, None]) + out[g][None] * w[:, None, None]
        f = g
    return out


def _max_bad_run(bad: np.ndarray) -> int:
    """Maximum number of consecutive True entries in a 1-D boolean mask."""
    best = cur = 0
    for x in bad:
        if x:
            cur += 1
            best = max(best, cur)
        else:
            cur = 0
    return best


def count_kinematics_3d(
    k_lvl: np.ndarray,
    air: np.ndarray,
    f0: int,
    f1: int,
    fps: float,
    stand_pelv_h: float | None = None,
    lg0: str | None = None,
    lg1: str | None = None,
    s0: str | None = None,
    s1: str | None = None,
) -> dict:
    """Unified 3D per-count kinematics over `[f0..f1]` (apples-to-apples on real and generated skeletons)."""
    from generate4 import _kinematic_odometry_mhr, facing_turn

    seg = slice(f0, f1 + 1)
    k_seg = k_lvl[seg]
    air_seg = air[seg]
    has_flight = bool(air_seg[1:-1].any()) if len(air_seg) > 2 else bool(air_seg.any())

    # Align locally to circular median facing for hip-centred floor-coordinate foot lift and odometry
    th_med = circular_median_angle([facing_turn(k_seg[j], CAM_UP) for j in range(len(k_seg))])
    k_al = Rot.from_rotvec(CAM_UP * th_med).apply(k_seg.reshape(-1, 3)).reshape(k_seg.shape)
    k_al = k_al - 0.5 * (k_al[:, L_HIP : L_HIP + 1] + k_al[:, R_HIP : R_HIP + 1])

    la_y, ra_y = k_al[:, L_ANK, 1], k_al[:, R_ANK, 1]
    floor_y = np.maximum(la_y, ra_y)
    foot_lift = float(max(np.max(floor_y - la_y), np.max(floor_y - ra_y)))
    kx, kz = _kinematic_odometry_mhr(k_al, air_seg)
    stride_m = float(np.hypot(kx, kz))

    m0 = frame_body_metrics(k_lvl, f0, stand_pelv_h=stand_pelv_h)
    m1 = frame_body_metrics(k_lvl, f1, stand_pelv_h=stand_pelv_h)

    stance_chg = abs(m1["foot_spacing_m"] - m0["foot_spacing_m"])
    pelv_drop = m0["pelvis_height_m"] - m1["pelvis_height_m"]  # positive when pelvis lowers into landing/squat
    knee_chg = max(abs(m1["knee_L_deg"] - m0["knee_L_deg"]), abs(m1["knee_R_deg"] - m0["knee_R_deg"]))

    # Peak mid-count knee bend excursion
    kL_s = angle(unit(k_seg[:, L_KNE] - k_seg[:, L_HIP]), unit(k_seg[:, L_ANK] - k_seg[:, L_KNE]))
    kR_s = angle(unit(k_seg[:, R_KNE] - k_seg[:, R_HIP]), unit(k_seg[:, R_ANK] - k_seg[:, R_KNE]))
    knee_exc = float(max(np.max(kL_s) - m0["knee_L_deg"], np.max(kR_s) - m0["knee_R_deg"], 0.0))

    active_leg_step = (
        lg1 in ("heel kick", "lunge") and (lg1 != lg0 or (s1 is not None and s1 != s0))
    )
    is_step_3d = (not has_flight) and (
        foot_lift >= STEP_LIFT_MIN_M
        or stance_chg >= STEP_STANCE_CHG_M
        or stride_m >= STEP_STRIDE_MIN_M
        or active_leg_step
    )
    is_landing = has_flight or is_step_3d or (pelv_drop >= LAND_PELVIS_DROP_M)

    arm_mag = _arm_change_deg(k_seg)
    wrist_peak_frac, snap_hold_frac = _wrist_peak_timing(k_seg, arm_mag)
    leg_mag = (
        (60.0 if has_flight else 0.0)
        + max(knee_chg, 0.6 * knee_exc)
        + foot_lift * 300.0
        + abs(pelv_drop) * 200.0
        + max(stance_chg, stride_m) * 120.0
    )

    return {
        "has_flight": has_flight,
        "is_step_3d": bool(is_step_3d),
        "is_landing": bool(is_landing),
        "foot_lift_m": round(foot_lift, 4),
        "kin_xz": [round(float(kx), 4), round(float(kz), 4)],
        "stride_m": round(stride_m, 4),
        "stance_change_m": round(stance_chg, 4),
        "pelvis_drop_m": round(pelv_drop, 4),
        "arm_mag_deg": round(arm_mag, 2),
        "wrist_peak_frac": wrist_peak_frac,
        "snap_hold_frac": snap_hold_frac,
        "leg_mag": round(float(leg_mag), 2),
        "k_al": k_al,
        "th_med": th_med,
        "end_metrics": m1,
    }


def accent_summary(counts_4: list[dict]) -> dict:
    """Identify which count (1..4) carries the whole-body, arm, and leg accents."""
    arm_mags = [float(c["arm_mag_deg"]) for c in counts_4]
    leg_mags = [float(c["leg_mag"]) for c in counts_4]
    arm_acc = (int(np.argmax(arm_mags)) + 1) if max(arm_mags) >= 20.0 else None
    leg_acc = (int(np.argmax(leg_mags)) + 1) if max(leg_mags) >= 20.0 else None
    wb_scores = [a / 60.0 + lg / 60.0 for a, lg in zip(arm_mags, leg_mags)]
    acc = int(np.argmax(wb_scores)) + 1
    c_acc = counts_4[acc - 1]
    if c_acc.get("is_jump"):
        reason = "jump/landing"
    elif arm_acc == acc and leg_acc == acc:
        reason = "arm+leg snap"
    elif arm_mags[acc - 1] >= leg_mags[acc - 1]:
        reason = "arm snap"
    else:
        reason = "step/leg landing"
    return {
        "accent_count": acc,
        "arm_accent_count": arm_acc,
        "leg_accent_count": leg_acc,
        "accent_reason": reason,
    }


# ---------------------------------------------------------------- pose boundaries & mirroring


def _boundary_pose(
    k_lvl: np.ndarray,
    k_al_frame: np.ndarray,
    air_flag: bool,
    fi: int,
    arm_pair: tuple[str | None, str | None],
    leg: str,
    leg_side: str | None,
    stand_pelv_h: float,
) -> dict:
    """Compact start/end pose descriptor for phrase joins."""
    bm = frame_body_metrics(k_lvl, fi, stand_pelv_h=stand_pelv_h)
    la, ra = k_al_frame[L_ANK], k_al_frame[R_ANK]
    fy = max(float(la[1]), float(ra[1]))
    gL = (not air_flag) and ((fy - float(la[1])) <= 0.035)
    gR = (not air_flag) and ((fy - float(ra[1])) <= 0.035)
    sup = "both" if (gL and gR) else ("L" if gL else ("R" if gR else "air"))
    hip = 0.5 * (k_al_frame[L_HIP] + k_al_frame[R_HIP])
    lfeat = [round(float(x), 4) for x in (k_al_frame[11:17] - hip[None]).reshape(-1)]
    return {
        "arm_pair": [arm_pair[0], arm_pair[1]],
        "leg": leg,
        "leg_side": leg_side,
        "sup": sup,
        "fc": [bool(gL), bool(gR)],
        "pelvis_height_m": bm["pelvis_height_m"],
        "pelvis_height_rel_m": bm["pelvis_height_rel_m"],
        "pelvis_turn_deg": bm["pelvis_turn_deg"],
        "torso_lean_deg": bm["torso_lean_deg"],
        "torso_twist_deg": bm["torso_twist_deg"],
        "lower_feat": lfeat,
    }


def _flip_side(sd: str | None) -> str | None:
    if sd == "L":
        return "R"
    if sd == "R":
        return "L"
    return sd


def _mirror_lower_feat(feat: list[float]) -> list[float]:
    """Mirror 18-d pelvis-relative lower-body keypoints [L_HIP, R_HIP, L_KNE, R_KNE, L_ANK, R_ANK]."""
    arr = np.asarray(feat, float).reshape(6, 3)
    out = arr[[1, 0, 3, 2, 5, 4]].copy()
    out[:, 0] *= -1.0
    return [round(float(x), 4) for x in out.reshape(-1)]


def _mirror_boundary(bp: dict) -> dict:
    return {
        "arm_pair": [bp["arm_pair"][1], bp["arm_pair"][0]],
        "leg": bp["leg"],
        "leg_side": _flip_side(bp["leg_side"]),
        "sup": _flip_side(bp["sup"]),
        "fc": [bool(bp["fc"][1]), bool(bp["fc"][0])],
        "pelvis_height_m": bp["pelvis_height_m"],
        "pelvis_height_rel_m": bp["pelvis_height_rel_m"],
        "pelvis_turn_deg": round(-float(bp["pelvis_turn_deg"]), 2),
        "torso_lean_deg": bp["torso_lean_deg"],
        "torso_twist_deg": round(-float(bp["torso_twist_deg"]), 2),
        "lower_feat": _mirror_lower_feat(bp["lower_feat"]),
    }


def mirror_phrase(phrase: dict) -> dict:
    """Return the exact L <-> R mirrored twin of a 4-count whole-body phrase (lateral motion flipped)."""
    m_counts = []
    for c in phrase["counts"]:
        kx, kz = c["kin_xz"]
        m_counts.append({
            **c,
            "arm_pair": [c["arm_pair"][1], c["arm_pair"][0]],
            "leg_side": _flip_side(c["leg_side"]),
            "kin_xz": [round(-float(kx), 4), round(float(kz), 4)],
            "knee_L_deg": c["knee_R_deg"],
            "knee_R_deg": c["knee_L_deg"],
            "pelvis_turn_deg": round(-float(c["pelvis_turn_deg"]), 2),
            "pelvis_turn_rel_deg": round(-float(c["pelvis_turn_rel_deg"]), 2),
            "torso_roll_deg": round(-float(c["torso_roll_deg"]), 2),
            "torso_twist_deg": round(-float(c["torso_twist_deg"]), 2),
        })
    nkx, nkz = phrase["net_kin_xz"]
    out = {
        **phrase,
        "mirrored": not bool(phrase.get("mirrored", False)),
        "counts": m_counts,
        "arm_signature": [[c["arm_pair"][0], c["arm_pair"][1]] for c in m_counts],
        "start_pose": _mirror_boundary(phrase["start_pose"]),
        "end_pose": _mirror_boundary(phrase["end_pose"]),
        "net_kin_xz": [round(-float(nkx), 4), round(float(nkz), 4)],
    }
    return out


# ---------------------------------------------------------------- extraction & grouping


def _coarse_leg_token(c: dict) -> str:
    lg = c["leg"]
    if c["is_jump"]:
        return f"{lg}+jump"
    if lg != "stand":
        return lg
    if c["is_step_3d"] or c["step"] in ("step out", "close", "step"):
        return "stand+step"
    return "stand"


def _alias_by_vid() -> dict[str, str]:
    import basics

    p = media_root() / "corpus" / "private" / "aliases.tsv"
    if not p.exists():
        return {}
    return {vid: alias for alias, vid in basics.aliases().items()}


def _video_id_from_wid(wid: str) -> str:
    return re.sub(r"_\d+-\d+(?:_f\d+(?:\.\d+)?)?$", "", wid)


def _load_member_canon_counts(S: dict, wid: str, m: int, cdoc: dict | None) -> list[dict]:
    mkey = str(m + 1)
    if cdoc and mkey in cdoc.get("members", {}):
        return cdoc["members"][mkey]
    return decode_member(S, m)["counts"]


def _phrase_sources(windows: list[str] | None = None, include_tutorials: bool = True) -> list[tuple[str, str, str, int | None, str, str | None]]:
    """Return list of `(wid, model_name, audio_path, n_members, src_kind, alias)`."""
    import basics
    from generate4 import base_windows
    from notation import source_row

    vid2alias = _alias_by_vid()
    win_list = list(windows) if windows is not None else base_windows()
    sources: list[tuple[str, str, str, int | None, str, str | None]] = []
    seen = set()
    for wid in win_list:
        row = source_row(wid)
        vid = _video_id_from_wid(wid)
        sources.append((
            wid,
            row["model"],
            str(media_root() / row["audio"].replace("\\", os.sep)),
            row["members"],
            "base",
            vid2alias.get(vid, wid),
        ))
        seen.add(wid)

    if include_tutorials and (media_root() / "corpus" / "private" / "aliases.tsv").exists():
        al = basics.aliases()
        for alias in sorted(al):
            doc, twid = basics.analysis(alias), basics.window_of(alias)
            if doc is None or twid is None or twid in seen:
                continue
            vid = al[alias]
            aud_p = work_root() / "audio" / f"{vid}.json"
            if not aud_p.exists():
                continue
            n_d = doc.get("dancers") if isinstance(doc.get("dancers"), int) else None
            sources.append((twid, "sam3d-body-fast+stab", str(aud_p), n_d, "tutorial", alias))
            seen.add(twid)
    return sources


def extract_phrases(
    windows: list[str] | None = None,
    include_tutorials: bool = True,
    max_gap: int = 1,
) -> tuple[list[dict], dict]:
    """Extract clean whole-body 4-count phrase instances across base squad windows and tutorials.

    When `max_gap >= 1`, isolated interior frame gaps of up to `max_gap` consecutive frames in
    `valid & _lower_plausible(k3) & ~isnan(k3)` are filled via `k3_fill` + MHR parameter interpolation
    (occluded/hidden frames remain excluded and endpoints must be valid).
    """
    import basics
    from generate2 import flight_frames
    from generate4 import _leg_state_sided, _lower_plausible, check_real_stand, facing_turn
    from mhr_fit import member_params
    from motion_units import foot_tracks, step_in_count
    from notation import smooth_track
    from pilot_eval import load_session
    from sheet_export import stitch_2d_keypoints

    sources = _phrase_sources(windows=windows, include_tutorials=include_tutorials)
    instances: list[dict] = []
    drops: Counter = Counter()
    tot_candidates = 0

    for wid, model_name, audio_path, n_members, src_kind, alias in sources:
        S = load_session(wid, model_name, audio_path, n_members)
        fps = float(S["fps"])
        _, lvl_cam, _ = level_session_rotations(S)
        exempt = load_role_exempt(wid)
        a0, a1 = S["active_range"]

        cp = work_root() / "notation" / f"{wid}_canon.json"
        cdoc = json.loads(cp.read_text(encoding="utf-8")) if (src_kind == "base" and cp.exists()) else None
        excl_mask = excluded_count_mask(cdoc["members"])[0] if cdoc else []

        tut_moves = []
        if src_kind == "tutorial" and alias:
            tdoc = basics.analysis(alias)
            tut_moves = tdoc.get("moves", []) if tdoc else []

        k2 = stitch_2d_keypoints(S, model_name)
        feet_all = [foot_tracks(k2[:, m], S["k3"][:, m], fps) for m in range(S["M"])]
        air_all = [flight_frames(f, fps) for f in feet_all]

        for m in range(S["M"]):
            if str(m + 1) in exempt:
                drops["role_exempt_member"] += 1
                continue
            g, b, valid = member_params(S, m, model_name)
            k_raw = S["k3"][:, m]
            plaus_leg = _lower_plausible(k_raw)
            good_all = valid & plaus_leg & (~np.isnan(k_raw[:, 5:17]).any((1, 2)))
            k_use = fill_k3_gaps(k_raw, good_all, max_gap=max_gap)
            plaus_use = _lower_plausible(k_use)
            k_sm = smooth_track(k_use)
            k_lvl_raw = level_keypoints(k_sm, lvl_cam)
            # Align to this member's window-wide circular-median front so pelvis_turn_deg matches playback
            th_win = window_front_turn(k_lvl_raw, good_all, up=CAM_UP)
            k_lvl = level_keypoints(k_lvl_raw, Rot.from_rotvec(CAM_UP * th_win))
            dirs_use = segment_dirs(k_use)
            stand_h = standing_pelvis_height(k_lvl, dirs_use)
            occ = S["occluded"][:, m]
            hid_core = S["hidden"][:, m, 5:17].any(-1)

            # Track piece map per frame so phrases never span a member_pieces split/handover
            piece_id: np.ndarray | None = None
            pieces = S.get("member_pieces")
            if pieces is not None and m < len(pieces):
                piece_id = np.full(len(k_raw), -1, dtype=int)
                for p_i, (_, fr) in enumerate(pieces[m]):
                    if not fr:
                        continue
                    idx_p = np.fromiter(fr, dtype=np.intp, count=len(fr))
                    idx_p = idx_p[(idx_p >= 0) & (idx_p < len(k_raw))]
                    piece_id[idx_p] = p_i

            crecs = _load_member_canon_counts(S, wid, m, cdoc)
            if len(crecs) < 5:
                continue

            # Candidate 4-count start indices:
            # - Squad base windows: musical 4-count halves (counts 1..4 and 5..8)
            # - Tutorials: non-overlapping 4-count blocks inside each normal-speed taught move,
            #   aligned with basics.LAND_AFTER_S (+0.15 s) and requiring f_prev >= t0_m (never across a cut)
            cand_starts: list[tuple[int, str | None]] = []
            if src_kind == "tutorial" and tut_moves:
                used_i = set()
                for mv in tut_moves:
                    if mv.get("speed") and mv.get("speed") != "normal":
                        continue
                    t0_m, t1_m = float(mv["start"]), float(mv["end"])
                    names = basics.move_names(mv.get("name_ko"))
                    tname = names[0] if names else None
                    in_mv = [idx for idx, r in enumerate(crecs) if t0_m + basics.LAND_AFTER_S <= float(r["t"]) < t1_m + 0.1]
                    for pos in range(0, len(in_mv) - 3, 4):
                        i0 = in_mv[pos]
                        if (
                            i0 >= 1
                            and i0 not in used_i
                            and i0 + 3 < len(crecs)
                            and in_mv[pos : pos + 4] == [i0, i0 + 1, i0 + 2, i0 + 3]
                            and float(crecs[i0 - 1]["t"]) >= t0_m
                        ):
                            cand_starts.append((i0, tname))
                            used_i.add(i0)
            else:
                for i0 in range(1, len(crecs) - 3):
                    chunk = crecs[i0 : i0 + 4]
                    cnts = [int(x["count"]) for x in chunk]
                    if cnts in ([1, 2, 3, 4], [5, 6, 7, 8]) and len({int(x["bar"]) for x in chunk}) == 1:
                        cand_starts.append((i0, None))

            for i0, tut_name in cand_starts:
                tot_candidates += 1
                chunk = crecs[i0 : i0 + 4]
                if excl_mask and any(excl_mask[j] for j in range(i0, i0 + 4) if j < len(excl_mask)):
                    drops["entrance_exit"] += 1
                    continue
                if any(x.get("phase") in ("entrance", "exit") for x in chunk):
                    drops["entrance_exit"] += 1
                    continue
                f_prev = int(crecs[i0 - 1].get("fi", -1))
                fs = [int(x.get("fi", -1)) for x in chunk]
                if f_prev < a0 or fs[-1] >= a1 or any(f < 0 for f in [f_prev] + fs):
                    drops["range_or_order"] += 1
                    continue
                if any(fs[k] <= (f_prev if k == 0 else fs[k - 1]) + 1 for k in range(4)):
                    drops["range_or_order"] += 1
                    continue

                seg = slice(f_prev, fs[-1] + 1)
                if piece_id is not None:
                    p_span = piece_id[seg]
                    p_valid = p_span[p_span >= 0]
                    if len(p_valid) == 0 or len(set(p_valid.tolist())) > 1:
                        drops["piece_split"] += 1
                        continue
                if occ[seg].any() or hid_core[seg].any():
                    drops["occluded"] += 1
                    continue
                good_raw = good_all[seg]
                n_filled = int((~good_raw).sum())
                if max_gap <= 0:
                    if n_filled > 0:
                        drops["invalid_or_implaus"] += 1
                        continue
                    if np.isnan(g[seg]).any() or np.isnan(b[seg]).any():
                        drops["nan"] += 1
                        continue
                else:
                    if n_filled > 0:
                        if not (good_raw[0] and good_raw[-1]) or _max_bad_run(~good_raw) > max_gap:
                            drops["invalid_or_implaus"] += 1
                            continue
                        if np.isnan(k_use[seg, 5:17]).any():
                            drops["nan"] += 1
                            continue
                        if not plaus_use[seg].all():
                            drops["invalid_or_implaus"] += 1
                            continue
                    # Endpoints (and all good frames) must have finite MHR params for slerp/linear gap interpolation
                    if np.isnan(g[seg][good_raw]).any() or np.isnan(b[seg][good_raw]).any():
                        drops["nan"] += 1
                        continue

                arms = [(x.get("L"), x.get("R")) for x in chunk]
                if any(L in (None, "moving") or R in (None, "moving") for L, R in arms):
                    drops["arm_moving"] += 1
                    continue

                # Check frontal yaw (relative to window front) and valid leg states across all 5 boundary frames
                all_f = [f_prev] + fs
                yaws = [abs(float(np.degrees(facing_turn(k_lvl[f], CAM_UP)))) for f in all_f]
                max_yaw = max(yaws)
                if max_yaw > MAX_PHRASE_YAW_DEG:
                    drops["yaw_back_turn"] += 1
                    continue

                leg_info = [_leg_state_sided(dirs_use, f) for f in all_f]
                if any(x[0] in ("unknown", "leg lift") for x in leg_info):
                    drops["leg_unknown_or_lift"] += 1
                    continue

                # Build per-count whole-body descriptors
                counts_4 = []
                k_al_list = []
                p_turn_start = frame_body_metrics(k_lvl, f_prev, stand_pelv_h=stand_h)["pelvis_turn_deg"]
                for k_i in range(4):
                    fa, fb = all_f[k_i], all_f[k_i + 1]
                    lg0, s0, _, _ = leg_info[k_i]
                    lg1, s1, _, _ = leg_info[k_i + 1]
                    ck = count_kinematics_3d(
                        k_lvl, air_all[m], fa, fb, fps,
                        stand_pelv_h=stand_h, lg0=lg0, lg1=lg1, s0=s0, s1=s1,
                    )
                    step_tok = step_in_count(feet_all[m], fa, fb)["step"]
                    if lg1 in ("kneel", "squat", "lunge") and step_tok != "jump":
                        step_tok = lg1
                    stand_ok = True
                    if lg1 == "stand":
                        stand_ok, _, _ = check_real_stand(
                            ck["k_al"], lg0, ck["has_flight"], None, ck["foot_lift_m"], fps=fps,
                        )
                    em = ck["end_metrics"]
                    is_step = bool(ck["is_step_3d"] or (step_tok in STEP_TOKENS and not ck["has_flight"]))
                    counts_4.append({
                        "count_in_phrase": k_i + 1,
                        "bar": int(chunk[k_i]["bar"]),
                        "count": int(chunk[k_i]["count"]),
                        "fi": fb,
                        "arm_pair": [arms[k_i][0], arms[k_i][1]],
                        "leg": lg1,
                        "leg_side": s1,
                        "step": step_tok,
                        "is_step": is_step,
                        "is_step_3d": ck["is_step_3d"],
                        "is_jump": ck["has_flight"],
                        "is_landing": ck["is_landing"],
                        "foot_lift_m": ck["foot_lift_m"],
                        "kin_xz": ck["kin_xz"],
                        "stand_ok": bool(stand_ok),
                        "knee_L_deg": em["knee_L_deg"],
                        "knee_R_deg": em["knee_R_deg"],
                        "knee_max_deg": em["knee_max_deg"],
                        "knee_min_deg": em["knee_min_deg"],
                        "foot_spacing_m": em["foot_spacing_m"],
                        "pelvis_height_m": em["pelvis_height_m"],
                        "pelvis_height_rel_m": em["pelvis_height_rel_m"],
                        "pelvis_turn_deg": em["pelvis_turn_deg"],
                        "pelvis_turn_rel_deg": round(em["pelvis_turn_deg"] - p_turn_start, 2),
                        "torso_lean_deg": em["torso_lean_deg"],
                        "torso_pitch_deg": em["torso_pitch_deg"],
                        "torso_roll_deg": em["torso_roll_deg"],
                        "torso_twist_deg": em["torso_twist_deg"],
                        "arm_mag_deg": ck["arm_mag_deg"],
                        "wrist_peak_frac": ck["wrist_peak_frac"],
                        "snap_hold_frac": ck["snap_hold_frac"],
                        "leg_mag": ck["leg_mag"],
                    })
                    k_al_list.append(ck["k_al"])

                acc = accent_summary(counts_4)
                prev_pair = (crecs[i0 - 1].get("L"), crecs[i0 - 1].get("R"))
                start_pose = _boundary_pose(
                    k_lvl, k_al_list[0][0], bool(air_all[m][f_prev]), f_prev,
                    prev_pair, leg_info[0][0], leg_info[0][1], stand_h,
                )
                end_pose = _boundary_pose(
                    k_lvl, k_al_list[-1][-1], bool(air_all[m][fs[-1]]), fs[-1],
                    arms[-1], leg_info[-1][0], leg_info[-1][1], stand_h,
                )
                net_kx = sum(c["kin_xz"][0] for c in counts_4)
                net_kz = sum(c["kin_xz"][1] for c in counts_4)
                n_arm_chg = sum(
                    counts_4[k]["arm_pair"] != counts_4[k - 1]["arm_pair"] for k in range(1, 4)
                )
                # Representative quality score: prefer 30 fps, cleaner yaw, fewer filled frames, higher 2D visibility
                kp_ok_share = float(np.isfinite(k2[fs, m, :17, 0]).mean())
                rep_score = (1.0 if fps >= 25.0 else 0.7) + 0.5 * kp_ok_share - 0.005 * max_yaw - 0.05 * n_filled

                instances.append({
                    "wid": wid,
                    "alias": alias,
                    "source": src_kind,
                    "fps": fps,
                    "member": m + 1,
                    "bar": int(chunk[0]["bar"]),
                    "count_start": int(chunk[0]["count"]),
                    "frames": all_f,
                    "n_filled_frames": n_filled,
                    "max_gap": int(max_gap),
                    "mirrored": False,
                    "max_abs_yaw_deg": round(max_yaw, 1),
                    "tutorial_name": tut_name,
                    "counts": counts_4,
                    "arm_signature": [[c["arm_pair"][0], c["arm_pair"][1]] for c in counts_4],
                    "leg_pattern": [_coarse_leg_token(c) for c in counts_4],
                    **acc,
                    "start_pose": start_pose,
                    "end_pose": end_pose,
                    "has_step": any(c["is_step"] for c in counts_4),
                    "has_step_3d": any(c["is_step_3d"] for c in counts_4),
                    "has_jump": any(c["is_jump"] for c in counts_4),
                    "has_non_stand": any(c["leg"] != "stand" for c in counts_4),
                    "all_stand_ok": all(c["stand_ok"] for c in counts_4),
                    "n_arm_changes": n_arm_chg,
                    "net_kin_xz": [round(float(net_kx), 4), round(float(net_kz), 4)],
                    "is_travel_like": bool(np.hypot(net_kx, net_kz) >= 0.45),
                    "rep_score": round(rep_score, 4),
                })

    stats = {
        "n_sources": len(sources),
        "n_base_sources": sum(s[4] == "base" for s in sources),
        "n_tutorial_sources": sum(s[4] == "tutorial" for s in sources),
        "max_gap": max_gap,
        "total_candidates": tot_candidates,
        "clean_instances": len(instances),
        "clean_base_instances": sum(x["source"] == "base" for x in instances),
        "clean_base_gap_filled": sum(x["source"] == "base" and x.get("n_filled_frames", 0) > 0 for x in instances),
        "clean_tutorial_instances": sum(x["source"] == "tutorial" for x in instances),
        "drops": dict(drops),
    }
    return instances, stats


def _load_tutorial_dictionary_profiles() -> dict[str, dict]:
    """Load `<work_root>/basics/dictionary.json` (if present) for matching squad phrases to tutorial names."""
    p = work_root() / "basics" / "dictionary.json"
    if not p.exists():
        return {}
    doc = json.loads(p.read_text(encoding="utf-8"))
    profiles = {}
    for name, e in doc.get("names", {}).items():
        top_pairs = {tuple(x[0].split(" / ")) for x in e.get("pairs", [])[:5] if " / " in x[0]}
        top_legs = {x[0] for x in e.get("legs", [])[:2] if x[0]}
        top_steps = {x[0] for x in e.get("steps", [])[:3] if x[0]}
        profiles[name] = {"pairs": top_pairs, "legs": top_legs, "steps": top_steps, "moves": int(e.get("moves", 0))}
    return profiles


def _match_dictionary_name(rep: dict, profiles: dict[str, dict]) -> str | None:
    """Match a phrase to a Korean tutorial move name from `basics.dictionary()` by arm+leg signature overlap."""
    if not profiles:
        return None
    arm_pairs = [tuple(c["arm_pair"]) for c in rep["counts"]]
    legs = {c["leg"] for c in rep["counts"]}
    steps = {c["step"] for c in rep["counts"]}
    if rep["has_jump"]:
        steps.add("jump")
    has_leg_motion = bool(rep["has_step"] or rep["has_jump"] or rep["has_non_stand"])
    n_arm_chg = int(rep.get("n_arm_changes", 0))
    step_move_keys = ("스텝", "차기", "턴", "앉기")
    arm_move_keys = ("박수", "스윙", "찌르기", "윙", "팔돌리기", "망치", "손치기", "머리 감기")

    best_name, best_score = None, 0.0
    for name, prof in profiles.items():
        if any(k in name for k in step_move_keys) and not has_leg_motion:
            continue
        if any(k in name for k in arm_move_keys) and n_arm_chg == 0:
            continue
        arm_hits = sum(p in prof["pairs"] for p in arm_pairs)
        if arm_hits < 3:
            continue
        leg_hit = bool(legs & prof["legs"])
        step_hit = bool(steps & prof["steps"])
        if not (leg_hit or step_hit):
            continue
        non_hip = sum(p != ("hand on hip", "hand on hip") for p in arm_pairs)
        hip_only_prof = prof["pairs"] <= {("hand on hip", "hand on hip")}
        if non_hip >= 2 and hip_only_prof:
            continue
        score = arm_hits * 2.0 + (1.5 if leg_hit else 0.0) + (1.0 if step_hit else 0.0) + 0.02 * prof["moves"]
        if score > best_score:
            best_score, best_name = score, name
    return best_name


def group_phrases(instances: list[dict]) -> list[dict]:
    """Group near-duplicate 4-count phrases by (arm pairs, coarse leg pattern) and attach mirror twins."""
    profiles = _load_tutorial_dictionary_profiles()
    groups: dict[tuple, list[dict]] = defaultdict(list)
    for inst in instances:
        key = (
            tuple(tuple(p) for p in inst["arm_signature"]),
            tuple(inst["leg_pattern"]),
        )
        groups[key].append(inst)

    catalogue: list[dict] = []
    for key, members in groups.items():
        # Pick cleanest representative (prefer squad base if available and clean, else highest rep_score)
        members_sorted = sorted(
            members,
            key=lambda x: (1 if x["source"] == "base" else 0, x["rep_score"], 1 if x["all_stand_ok"] else 0),
            reverse=True,
        )
        rep = members_sorted[0]
        tut_ctr = Counter(x["tutorial_name"] for x in members if x.get("tutorial_name"))
        if tut_ctr:
            tname = tut_ctr.most_common(1)[0][0]
            tmatch = "direct_tutorial"
        else:
            tname = _match_dictionary_name(rep, profiles)
            tmatch = "dictionary_match" if tname else None

        aliases_used = sorted({x["alias"] for x in members if x.get("alias")})
        n_sq = sum(x["source"] == "base" for x in members)
        n_tut = sum(x["source"] == "tutorial" for x in members)

        # Clean representative copy (drop internal scoring key)
        rep_clean = {k: v for k, v in rep.items() if k != "rep_score"}
        rep_clean["tutorial_name"] = tname
        rep_clean["tutorial_match_kind"] = tmatch

        catalogue.append({
            "arm_signature": [list(p) for p in key[0]],
            "leg_pattern": list(key[1]),
            "tutorial_name": tname,
            "tutorial_match_kind": tmatch,
            "tutorial_names_seen": dict(tut_ctr),
            "count_total": len(members),
            "count_squad": n_sq,
            "count_tutorial": n_tut,
            "n_windows": len({x["wid"] for x in members}),
            "aliases": aliases_used,
            "representative": rep_clean,
            "mirror": mirror_phrase(rep_clean),
        })

    catalogue.sort(
        key=lambda g: (1 if g["count_squad"] > 0 else 0, g["count_squad"], g["count_total"], g["n_windows"]),
        reverse=True,
    )
    for idx, g in enumerate(catalogue, start=1):
        g["id"] = f"P{idx:03d}"
    return catalogue


def _short_arm_label(pair: list[str]) -> str:
    t = (pair[0], pair[1])
    if t in PAIRS:
        return PAIRS[t]
    if pair[0] == pair[1]:
        return KO.get(pair[0], pair[0])
    return f"{KO.get(pair[0], pair[0])}/{KO.get(pair[1], pair[1])}"


def _phrase_archetype(g: dict) -> str:
    lp = g["leg_pattern"]
    arm_sig = [tuple(p) for p in g["arm_signature"]]
    all_hip = all(p == ("hand on hip", "hand on hip") for p in arm_sig)
    if any("kneel" in x for x in lp):
        return "kneel"
    if any("squat" in x for x in lp):
        return "squat"
    if any("lunge" in x for x in lp):
        return "lunge"
    if any("jump" in x for x in lp):
        return "jump_hip" if all_hip else "jump_arms"
    if any("heel kick" in x for x in lp):
        return "kick_hip" if all_hip else "kick_arms"
    if any("step" in x for x in lp):
        return "step_hip" if all_hip else "step_arms"
    return "static_hip" if all_hip else "static_arms"


def select_curated_core(catalogue: list[dict], target: int = 16) -> list[dict]:
    """Select 10-20 curated core phrases covering the squad's most common whole-body patterns.

    Balances squad + tutorial usage frequency, cross-window spread, tutorial move coverage, and
    whole-body diversity (capping pure static hands-on-hips so stepping, jumping, kicking,
    squatting/lunging/kneeling, and active arm choreography are all represented).
    """
    target = max(10, min(20, int(target)))
    selected: list[dict] = []
    used_ids: set[str] = set()
    used_sig_or_mirror: set[tuple] = set()
    used_arm_sigs: Counter = Counter()
    used_arch: Counter = Counter()
    used_tut: Counter = Counter()

    def _sig_pair(g: dict) -> tuple[tuple, tuple]:
        a_sig = tuple(tuple(p) for p in g["arm_signature"])
        a_mir = tuple((p[1], p[0]) for p in g["arm_signature"])
        lp = tuple(g["leg_pattern"])
        return (a_sig, lp), (a_mir, lp)

    def _can_pick(g: dict, strict_caps: bool = True) -> bool:
        if g["id"] in used_ids:
            return False
        s_orig, s_mir = _sig_pair(g)
        if s_orig in used_sig_or_mirror or s_mir in used_sig_or_mirror:
            return False
        arch = _phrase_archetype(g)
        arm_k = tuple(tuple(p) for p in g["arm_signature"])
        if strict_caps:
            if arch == "static_hip" and used_arch["static_hip"] >= 1:
                return False
            if arch in ("step_hip", "kick_hip", "jump_hip") and used_arch[arch] >= 2:
                return False
            if arch == "kneel" and used_arch["kneel"] >= 2:
                return False
            if used_arm_sigs[arm_k] >= 2:
                return False
            if g["tutorial_name"] and used_tut[g["tutorial_name"]] >= 2:
                return False
        return True

    def _add(g: dict) -> None:
        selected.append(g)
        used_ids.add(g["id"])
        s_orig, s_mir = _sig_pair(g)
        used_sig_or_mirror.add(s_orig)
        used_sig_or_mirror.add(s_mir)
        used_arm_sigs[tuple(tuple(p) for p in g["arm_signature"])] += 1
        used_arch[_phrase_archetype(g)] += 1
        if g["tutorial_name"]:
            used_tut[g["tutorial_name"]] += 1

    # Pass 1: ensure top representative of each major whole-body archetype (prefer frequency & tutorial breadth)
    priority_arches = (
        "kick_hip", "jump_hip", "step_hip",
        "kick_arms", "jump_arms", "step_arms",
        "squat", "lunge", "kneel", "static_arms",
    )
    for arch in priority_arches:
        if len(selected) >= target:
            break
        cands = [
            g for g in catalogue
            if _phrase_archetype(g) == arch and _can_pick(g) and (g["count_total"] >= 2 or g["count_squad"] >= 1)
        ]
        if cands:
            cands.sort(
                key=lambda g: (
                    1 if g["count_squad"] > 0 else 0,
                    g["count_squad"],
                    g["count_total"] >= 3,
                    g["n_windows"],
                    g["count_total"],
                ),
                reverse=True,
            )
            _add(cands[0])

    # Pass 2: add highest-frequency squad/tutorial whole-body phrases (real squad wins ties, no tutorial bonus)
    def _rank_key(g: dict) -> tuple:
        rep = g["representative"]
        active_score = int(rep["has_step"] or rep["has_jump"] or rep["has_non_stand"]) + int(rep["n_arm_changes"] >= 1)
        return (
            active_score >= 1,
            1 if g["count_squad"] > 0 else 0,
            g["count_total"] + 2 * g["n_windows"],
            g["count_squad"],
            rep["n_arm_changes"],
        )

    for g in sorted(catalogue, key=_rank_key, reverse=True):
        if len(selected) >= target:
            break
        if _can_pick(g, strict_caps=True):
            _add(g)

    # Pass 3: relax caps if fewer than target
    for g in catalogue:
        if len(selected) >= target:
            break
        if _can_pick(g, strict_caps=False):
            _add(g)

    # Final ordering: sort curated core by total sightings descending and assign core_id C01..C16
    selected.sort(key=lambda g: (g["count_total"], g["n_windows"], g["count_squad"]), reverse=True)
    core: list[dict] = []
    for rank, g in enumerate(selected, start=1):
        arm_brief = " -> ".join(_short_arm_label(p) for p in g["arm_signature"])
        leg_brief = " / ".join(g["leg_pattern"])
        label = f"{g['tutorial_name']} ({leg_brief})" if g["tutorial_name"] else f"{arm_brief} ({leg_brief})"
        core.append({
            **g,
            "core_id": f"C{rank:02d}",
            "archetype": _phrase_archetype(g),
            "display_name": label,
            "contact_sheet": f"phrase_{rank:02d}_{g['id'].lower()}.png",
        })
    return core


# ---------------------------------------------------------------- contact sheet rendering


def _load_korean_font(size: int):
    from PIL import ImageFont

    candidates = [
        Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts" / "malgun.ttf",
        Path("/System/Library/Fonts/AppleSDGothicNeo.ttc"),
        Path("/usr/share/fonts/truetype/nanum/NanumGothic.ttf"),
    ]
    for p in candidates:
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def render_phrase_contact_sheets(core: list[dict], out_dir: Path) -> list[str]:
    """Render 4-frame side-by-side real video crops for each curated core phrase into `out_dir`."""
    from PIL import Image, ImageDraw

    import basics
    from notation import source_row
    from pilot_eval import load_session
    from sheet_export import keypoint_box, stitch_2d_keypoints

    out_dir.mkdir(parents=True, exist_ok=True)
    for old_png in out_dir.glob("phrase_*.png"):
        old_png.unlink()
    # Cache sessions & 2D keypoints per wid so each video loads once
    sess_cache: dict[str, tuple[dict, np.ndarray]] = {}
    vid2alias = _alias_by_vid()
    al_map = basics.aliases() if (media_root() / "corpus" / "private" / "aliases.tsv").exists() else {}

    def _get_k2(wid: str, src_kind: str) -> tuple[dict, np.ndarray]:
        if wid not in sess_cache:
            if src_kind == "base":
                row = source_row(wid)
                S = load_session(wid, row["model"], str(media_root() / row["audio"].replace("\\", os.sep)), row["members"])
                k2 = stitch_2d_keypoints(S, row["model"])
            else:
                vid = _video_id_from_wid(wid)
                al = vid2alias.get(vid)
                doc = basics.analysis(al) if al else None
                n_d = doc.get("dancers") if (doc and isinstance(doc.get("dancers"), int)) else None
                model = "sam3d-body-fast+stab"
                S = load_session(wid, model, str(work_root() / "audio" / f"{vid}.json"), n_d)
                k2 = stitch_2d_keypoints(S, model)
            sess_cache[wid] = (S, k2)
        return sess_cache[wid]

    _ = al_map
    font_hdr = _load_korean_font(20)
    font_sub = _load_korean_font(15)
    font_cap = _load_korean_font(14)
    tile_w, tile_h = 260, 360
    hdr_h, cap_h = 68, 72
    written: list[str] = []

    for item in core:
        rep = item["representative"]
        wid = rep["wid"]
        m = int(rep["member"]) - 1
        S, k2 = _get_k2(wid, rep["source"])
        frames_dir = S["d"] / "frames"

        tiles = []
        for c in rep["counts"]:
            fi = int(c["fi"])
            fp = frames_dir / f"{fi:06d}.jpg"
            im = cv2.imread(str(fp)) if fp.exists() else None
            if im is None:
                crop = np.full((tile_h, tile_w, 3), 30, np.uint8)
            else:
                h_im, w_im = im.shape[:2]
                box = keypoint_box(k2[fi, m], float(w_im), float(h_im), pad=0.28)
                if box is None:
                    crop_raw = im
                else:
                    x0, y0, x1, y1 = [
                        round(box[0] * w_im),
                        round(box[1] * h_im),
                        round(box[2] * w_im),
                        round(box[3] * h_im),
                    ]
                    # Expand slightly to target aspect ratio without clipping body
                    bw, bh = max(x1 - x0, 16), max(y1 - y0, 16)
                    cx, cy = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
                    tgt_ar = tile_w / float(tile_h)
                    if bw / float(bh) < tgt_ar:
                        bw = round(bh * tgt_ar)
                    else:
                        bh = round(bw / tgt_ar)
                    nx0 = max(0, round(cx - bw / 2))
                    ny0 = max(0, round(cy - bh / 2))
                    nx1 = min(w_im, round(cx + bw / 2))
                    ny1 = min(h_im, round(cy + bh / 2))
                    crop_raw = im[ny0:ny1, nx0:nx1]
                # Letterbox-fit into (tile_w, tile_h)
                ch, cw = crop_raw.shape[:2]
                sc = min(tile_w / max(cw, 1), tile_h / max(ch, 1))
                nw, nh = max(1, round(cw * sc)), max(1, round(ch * sc))
                res = cv2.resize(crop_raw, (nw, nh), interpolation=cv2.INTER_AREA)
                crop = np.full((tile_h, tile_w, 3), (24, 24, 28), np.uint8)
                ox, oy = (tile_w - nw) // 2, (tile_h - nh) // 2
                crop[oy : oy + nh, ox : ox + nw] = res
            tiles.append((crop, c))

        canvas_w = tile_w * 4
        canvas_h = hdr_h + tile_h + cap_h
        img = Image.new("RGB", (canvas_w, canvas_h), (22, 24, 28))
        draw = ImageDraw.Draw(img)

        tname = item["tutorial_name"] or "응원단 실전 패턴"
        title = f"{item['core_id']} [{item['id']}] {tname}  |  n={item['count_total']} (squad {item['count_squad']}, tut {item['count_tutorial']}, {item['n_windows']} win)"
        arm_acc_s = f"c{rep['arm_accent_count']}" if rep["arm_accent_count"] is not None else "-"
        leg_acc_s = f"c{rep['leg_accent_count']}" if rep["leg_accent_count"] is not None else "-"
        cnt_span = f"c{rep['counts'][0]['count']}..{rep['counts'][-1]['count']}"
        sub = (
            f"src: {rep['alias']} m{rep['member']} bar {rep['bar']} {cnt_span}  |  "
            f"accent: c{rep['accent_count']} ({rep['accent_reason']})  |  "
            f"arm_acc={arm_acc_s} leg_acc={leg_acc_s}"
        )
        draw.text((12, 8), title, fill=(245, 245, 245), font=font_hdr)
        draw.text((12, 38), sub, fill=(185, 195, 210), font=font_sub)

        for idx, (crop_bgr, c) in enumerate(tiles):
            x_off = idx * tile_w
            crop_rgb = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2RGB)
            img.paste(Image.fromarray(crop_rgb), (x_off, hdr_h))
            # Accent badge on accent count
            is_acc = c["count_in_phrase"] == rep["accent_count"]
            badge_col = (225, 120, 40) if is_acc else (45, 50, 60)
            draw.rectangle([x_off + 6, hdr_h + 6, x_off + 96, hdr_h + 30], fill=badge_col)
            draw.text(
                (x_off + 12, hdr_h + 9),
                f"c{c['count_in_phrase']}" + (" ACC" if is_acc else ""),
                fill=(255, 255, 255),
                font=font_cap,
            )
            # Caption under tile
            arm_str = _short_arm_label(c["arm_pair"])
            sd = f"({c['leg_side']})" if c["leg_side"] in ("L", "R") else ""
            jp = "+jump" if c["is_jump"] else ("+step" if c["is_step_3d"] and c["leg"] == "stand" else "")
            leg_str = f"{c['leg']}{sd}{jp}"
            kin_str = f"lean {c['torso_lean_deg']:.0f}° tw {c['torso_twist_deg']:+.0f}° kn {c['knee_max_deg']:.0f}°"
            draw.text((x_off + 8, hdr_h + tile_h + 6), arm_str[:28], fill=(240, 240, 240), font=font_cap)
            draw.text((x_off + 8, hdr_h + tile_h + 26), leg_str[:28], fill=(160, 215, 255), font=font_cap)
            draw.text((x_off + 8, hdr_h + tile_h + 46), kin_str[:30], fill=(180, 185, 195), font=font_cap)

        out_p = out_dir / item["contact_sheet"]
        img.save(out_p)
        written.append(str(out_p))
    return written


def load_phrase_catalogue(path: Path | str | None = None) -> dict:
    """Load the pre-built whole-body 4-count phrase catalogue JSON (`kc-wholebody-phrases-v1`)."""
    p = Path(path) if path is not None else (media_root() / "library" / "phrases.json")
    if not p.exists():
        raise FileNotFoundError(f"Phrase catalogue not found at {p}; run `uv run python phrases.py` first.")
    return json.loads(p.read_text(encoding="utf-8"))


def build_catalogue(
    out_json: Path | None = None,
    contact_dir: Path | None = None,
    core_n: int = 16,
    include_tutorials: bool = True,
    max_gap: int = 1,
) -> dict:
    """Build the full whole-body 4-count phrase catalogue, write JSON, and render curated contact sheets."""
    instances, stats = extract_phrases(include_tutorials=include_tutorials, max_gap=max_gap)
    catalogue = group_phrases(instances)
    core = select_curated_core(catalogue, target=core_n)

    doc = {
        "schema": "kc-wholebody-phrases-v1",
        "summary": {
            **stats,
            "distinct_phrases": len(catalogue),
            "curated_core_count": len(core),
            "mirror_twins": len(catalogue),
            "phrases_with_step_or_jump_share": round(
                float(np.mean([x["has_step"] or x["has_jump"] for x in instances])) if instances else 0.0, 4,
            ),
            "phrases_passing_stand_rule_all4": sum(x["all_stand_ok"] for x in instances),
        },
        "core": core,
        "catalogue": catalogue,
    }

    target_json = out_json or (media_root() / "library" / "phrases.json")
    target_json.parent.mkdir(parents=True, exist_ok=True)
    target_json.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")

    if contact_dir is not None:
        render_phrase_contact_sheets(core, contact_dir)
    return doc


def main() -> None:
    ap = argparse.ArgumentParser(description="Build whole-body 4-count cheer phrase catalogue.")
    ap.add_argument("--out", default=None, help="Output JSON path (default: <KC_MEDIA_ROOT>/library/phrases.json)")
    ap.add_argument("--contacts", default=None, help="Directory for per-phrase contact sheet PNGs")
    ap.add_argument("--core", type=int, default=16, help="Number of curated core phrases (10..20)")
    ap.add_argument("--no-tutorials", action="store_true", help="Exclude tutorial windows")
    ap.add_argument("--max-gap", type=int, default=1, help="Max consecutive interior gap frames to fill (default: 1)")
    args = ap.parse_args()

    out_json = Path(args.out) if args.out else (media_root() / "library" / "phrases.json")
    contact_dir = Path(args.contacts) if args.contacts else (media_root() / "agy-tasks" / "gen-wholebody" / "phrases")
    doc = build_catalogue(
        out_json=out_json,
        contact_dir=contact_dir,
        core_n=args.core,
        include_tutorials=not args.no_tutorials,
        max_gap=args.max_gap,
    )
    print("=== WHOLE-BODY PHRASE CATALOGUE SUMMARY ===")
    print(json.dumps(doc["summary"], ensure_ascii=False, indent=2))
    print("\n=== CURATED CORE PHRASES ===")
    for c in doc["core"]:
        rep = c["representative"]
        print(
            f"  {c['core_id']} [{c['id']}] n={c['count_total']:3d} (sq={c['count_squad']:2d}, tut={c['count_tutorial']:2d}, w={c['n_windows']:2d}) "
            f"| {c['archetype']:11s} | acc=c{rep['accent_count']}({rep['accent_reason']}) | {c['display_name']}"
        )
    print(f"\nWrote {out_json} and {len(doc['core'])} contact sheets -> {contact_dir}")


if __name__ == "__main__":
    main()
