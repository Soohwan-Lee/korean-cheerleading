"""Conservative coarse leg classification and part-majority grading for cheerleading count sheets.

Rules (squad wisdom — a false "you did it wrong" is worse than a missed slip):
  - Coarse classes only: stand, kneel, squat, lunge, heel kick L, heel kick R, jump.
    Never judge heel or foot angle, toe direction, or exact knee angle.
  - Tuck jump vs kneel: a kneel requires a knee near the 2D floor line and a low hip held over
    several frames; knees folded in the air with both feet and pelvis lifted is a jump.
  - Conservative jump detection: requires BOTH feet off their own local floor lines, a genuine
    parabolic 2D pelvis rise & return above the member's own standing hip height, clean tracking
    across the count span, and a peak belonging to the current count (not spilling from prev count).
  - Weak lower-body evidence: low RTMW-x leg keypoint confidence (< 0.75), weak 3D/2D spatial
    agreement, or 2D vertical leg span contradicting 3D standing/kneeling -> unjudged ("none").
  - Lenient grading: upright stand vs heel kick is "match"; shallow crouch/bend differences
    (stand/heel kick vs squat/lunge, kneel vs squat, squat vs lunge) are "none"; opposite-foot
    heel kick L vs R in a unison part is "off". Mirror parts flip L/R.
  - Intentional level parts: a structural level part (same leg-level difference held for 2+
    consecutive counts while arms match their part, by the centre member or by both members of a
    mirror pair 1/N, 2/N-1 ...) is graded as "level" (not a slip) instead of "off". Members listed
    in `roleExempt` (posebench `roles.json`) are never graded at all (`refLeg=None`, `legGrade="none"`).
  - Proportion- and camera-distance-invariant: 3D features use body-frame unit thigh/shin vectors;
    all 2D heights, lifts, and 3D/2D discrepancies are normalised by standing body height (`bh`).
"""

from __future__ import annotations

import json
from collections import Counter

import numpy as np

from clips import line_symmetry_slots, load_role_exempt  # noqa: F401
from geom3d import L_ANK, L_HIP, L_KNE, R_ANK, R_HIP, R_KNE, angle
from motion_units import foot_tracks
from moves import _elev

LEG_VERSION = 2
LEG_CLASSES = ("stand", "kneel", "squat", "lunge", "heel kick L", "heel kick R", "jump")
LEG_UNKNOWN = "unknown"
LEG_MOVING = "moving"
LEG_JOINTS = (L_HIP, R_HIP, L_KNE, R_KNE, L_ANK, R_ANK)
LOWER_LEG_JOINTS = (L_KNE, R_KNE, L_ANK, R_ANK)
HIP_KNEE_JOINTS = (L_HIP, R_HIP, L_KNE, R_KNE)

LEG_CONF_MIN = 0.60
LEG_MIN_VOTERS = 3
LEG_MAJ_SHARE = 0.60

# 2D / 3D conservative verification thresholds (all normalised by standing body height `bh`)
RTMW_LEG_CONF_MIN = 0.75       # RTMW-x SimCC scores saturate at 1.0 on visible joints; <0.75 = occluded/weak
KNEEL_KNEE_FLOOR_MAX = 0.16    # lower knee height above local floor line must be <= 0.16 bh to be a kneel
KNEEL_LEG_H_MAX = 0.46         # 2D hip-to-lowest-leg vertical span <= 0.46 bh (standing median ~0.60)
KNEEL_RT_LEG_H_MAX = 0.48      # RTMW-x 2D hip-to-lowest-leg span for kneel
STAND_LEG_H_MIN = 0.52         # 2D hip-to-lowest-leg span >= 0.52 bh for stand (blocks dark-stage kneels)
HEEL_KICK_LEG_H_MIN = 0.48     # upright 2D vertical leg span for heel kick
ERR_UPRIGHT_MEAN_MAX = 0.09    # SAM-2D vs RTMW-2D mean lower-leg error for stand/heel kick
ERR_UPRIGHT_MAX_MAX = 0.16     # SAM-2D vs RTMW-2D max lower-leg error for stand/heel kick
ERR_CROUCH_MEAN_MAX = 0.10     # SAM-2D vs RTMW-2D mean lower-leg error for squat/lunge
ERR_CROUCH_MAX_MAX = 0.18      # SAM-2D vs RTMW-2D max lower-leg error for squat/lunge
ERR_KNEEL_HK_MEAN_MAX = 0.12   # SAM-2D vs RTMW-2D mean hip+knee error for kneel (tucked ankles may occlude)
ERR_KNEEL_KNEE_MAX = 0.16      # SAM-2D vs RTMW-2D max knee error for kneel

# Conservative jump thresholds (normalised by standing body height `bh`)
JUMP_LOW_PEAK_MIN = 0.24       # peak lowest-contact lift over the count span
JUMP_LOW_FRAME_MIN = 0.16      # per-frame lowest-contact lift on airborne frames
JUMP_BOTH_ANK_MIN = 0.14       # per-frame min(L_lift, R_lift) so BOTH feet must leave their own floor line
JUMP_HIP_STAND_MIN = 0.12      # per-frame 2D pelvis height above member's own standing hip height
JUMP_HIP_PARABOLA_MIN = 0.12   # required pelvis rise from pre-peak AND return to post-peak (blocks walks/pans)
JUMP_PEAK_PHASE_MIN = 0.35     # peak must occur past 35% of (prev_fi..fi) so prev count's jump doesn't spill over


def mirror_leg(leg: str | None) -> str | None:
    """Swap left/right heel kick for mirrored parts; symmetric leg classes stay unchanged."""
    if leg == "heel kick L":
        return "heel kick R"
    if leg == "heel kick R":
        return "heel kick L"
    return leg


def _level_bucket(leg: str | None) -> str | None:
    """Coarse vertical-level bucket used to recognise deliberate level parts (`stand`/`heel kick` = upright)."""
    if leg in ("stand", "heel kick L", "heel kick R"):
        return "upright"
    return leg if leg in LEG_CLASSES else None


def _session_2d_and_size(S: dict) -> tuple[np.ndarray | None, float | None, float | None]:
    """Load and cache member-stitched SAM 2D keypoints `(F, M, K, 3)` and image `(width, height)` on `S`."""
    if "_leg_k2" not in S:
        k2 = None
        d = S.get("d")
        if d is not None:
            model = S.get("model")
            p = (d / f"pose_{model}.npz") if model else None
            if p is None or not p.exists():
                cands = sorted(d.glob("pose_*+stab.npz"))
                p = cands[0] if cands else None
            if p is not None and p.exists():
                kp_raw = np.load(p)["kp"]
                pieces = S.get("member_pieces")
                if pieces is not None:
                    from track_split import stitch_member_array

                    k2 = stitch_member_array(kp_raw, pieces)
                elif "member_cols" in S:
                    k2 = np.full((kp_raw.shape[0], S["M"], kp_raw.shape[2], 3), np.nan, np.float32)
                    for mi, cols in enumerate(S["member_cols"]):
                        for c in cols:
                            has = ~np.isnan(kp_raw[:, c, 0, 0])
                            k2[has, mi] = kp_raw[has, c]
        S["_leg_k2"] = k2

    if "_leg_img_size" not in S:
        w = h = None
        d = S.get("d")
        if d is not None and (d / "tracks.json").exists():
            tr = json.loads((d / "tracks.json").read_text(encoding="utf-8"))
            if "size" in tr and len(tr["size"]) >= 2:
                w, h = float(tr["size"][0]), float(tr["size"][1])
        S["_leg_img_size"] = (w, h)

    return S["_leg_k2"], S["_leg_img_size"][0], S["_leg_img_size"][1]


def _session_rtmw(S: dict) -> np.ndarray | None:
    """Load and cache member-stitched RTMW-x 2D keypoints `(F, M, 25, 3)` on `S` when present."""
    if "_leg_rtmw" not in S:
        rt = None
        d = S.get("d")
        if d is not None:
            p = d / "pose_rtmw-x.npz"
            if p.exists():
                z = np.load(p)
                tids_ok = "tids" not in z.files or "tids" not in S or [int(x) for x in z["tids"]] == [int(x) for x in S["tids"]]
                if tids_ok:
                    kp_raw = z["kp"][..., :25, :]
                    pieces = S.get("member_pieces")
                    if pieces is not None:
                        from track_split import stitch_member_array

                        rt = stitch_member_array(kp_raw, pieces)
                    elif "member_cols" in S:
                        rt = np.full((kp_raw.shape[0], S["M"], 25, 3), np.nan, np.float32)
                        for mi, cols in enumerate(S["member_cols"]):
                            for c in cols:
                                has = ~np.isnan(kp_raw[:, c, 0, 0])
                                rt[has, mi] = kp_raw[has, c]
        S["_leg_rtmw"] = rt
    return S["_leg_rtmw"]


def leg_signals(
    k2m: np.ndarray,
    k3m: np.ndarray,
    fps: float,
    k2m_rtmw: np.ndarray | None = None,
) -> dict:
    """Compute scale-invariant per-frame 2D/3D leg signals for one member.

    All vertical spans, floor clearances, hip lifts, and 3D/2D discrepancies are normalised by
    the dancer's posture-invariant standing body height `bh` so 2D scale changes cancel out.
    """
    ft = foot_tracks(k2m, k3m, fps)
    bh = ft["bh"]
    T = len(k2m)
    w = int(0.6 * fps)

    y_ank_low = np.fmax(k2m[:, L_ANK, 1], k2m[:, R_ANK, 1])
    y_kne_low = np.fmax(k2m[:, L_KNE, 1], k2m[:, R_KNE, 1])
    y_con = np.fmax(y_ank_low, y_kne_low)
    y_hip = 0.5 * (k2m[:, L_HIP, 1] + k2m[:, R_HIP, 1])

    floor_y = np.array([
        np.nanpercentile(y_con[max(0, f - w) : f + w + 1], 90)
        if np.isfinite(y_con[max(0, f - w) : f + w + 1]).any()
        else np.nan
        for f in range(T)
    ])

    with np.errstate(all="ignore"):
        leg_h = (y_con - y_hip) / bh
        ok_lh = np.isfinite(leg_h) & (leg_h > 0.35) & (leg_h < 0.85)
        stand_hip_h = float(np.nanpercentile(leg_h[ok_lh], 60)) if ok_lh.sum() > 10 else 0.60
        kne_above_fl = (floor_y - y_kne_low) / bh
        hip_above_stand = (floor_y - y_hip) / bh - stand_hip_h
        both_ank_lift = np.fmin(ft["L"]["lift"], ft["R"]["lift"])

    has_rt = k2m_rtmw is not None and len(k2m_rtmw) == T
    rt_sc = np.ones(T, dtype=np.float32)
    rt_leg_h = np.full(T, np.nan, dtype=np.float32)
    rt_rel_lift = {"L": np.full(T, np.nan, dtype=np.float32), "R": np.full(T, np.nan, dtype=np.float32)}
    err_all_mean = np.zeros(T, dtype=np.float32)
    err_all_max = np.zeros(T, dtype=np.float32)
    err_hk_mean = np.zeros(T, dtype=np.float32)
    err_kne_max = np.zeros(T, dtype=np.float32)

    if has_rt:
        assert k2m_rtmw is not None
        with np.errstate(all="ignore"):
            sc_leg = k2m_rtmw[:, list(LEG_JOINTS), 2]
            all_sc_ok = np.isfinite(sc_leg).all(axis=-1)
            rt_sc = np.where(all_sc_ok, np.min(np.where(np.isfinite(sc_leg), sc_leg, 0.0), axis=-1), np.nan)

            r_hip = 0.5 * (k2m_rtmw[:, L_HIP, 1] + k2m_rtmw[:, R_HIP, 1])
            r_con = np.fmax(
                np.fmax(k2m_rtmw[:, L_ANK, 1], k2m_rtmw[:, R_ANK, 1]),
                np.fmax(k2m_rtmw[:, L_KNE, 1], k2m_rtmw[:, R_KNE, 1]),
            )
            rt_leg_h = (r_con - r_hip) / bh
            rt_rel_lift["L"] = (k2m_rtmw[:, R_ANK, 1] - k2m_rtmw[:, L_ANK, 1]) / bh
            rt_rel_lift["R"] = (k2m_rtmw[:, L_ANK, 1] - k2m_rtmw[:, R_ANK, 1]) / bh

            d_low = np.linalg.norm(
                k2m[:, list(LOWER_LEG_JOINTS), :2] - k2m_rtmw[:, list(LOWER_LEG_JOINTS), :2], axis=-1
            ) / bh[:, None]
            d_hk = np.linalg.norm(
                k2m[:, list(HIP_KNEE_JOINTS), :2] - k2m_rtmw[:, list(HIP_KNEE_JOINTS), :2], axis=-1
            ) / bh[:, None]
            d_kn = np.linalg.norm(
                k2m[:, [L_KNE, R_KNE], :2] - k2m_rtmw[:, [L_KNE, R_KNE], :2], axis=-1
            ) / bh[:, None]

            ok_low = np.isfinite(d_low).all(axis=-1)
            ok_hk = np.isfinite(d_hk).all(axis=-1)
            ok_kn = np.isfinite(d_kn).all(axis=-1)
            err_all_mean = np.where(ok_low, np.mean(np.where(ok_low[:, None], d_low, 0.0), axis=-1), np.nan)
            err_all_max = np.where(ok_low, np.max(np.where(ok_low[:, None], d_low, 0.0), axis=-1), np.nan)
            err_hk_mean = np.where(ok_hk, np.mean(np.where(ok_hk[:, None], d_hk, 0.0), axis=-1), np.nan)
            err_kne_max = np.where(ok_kn, np.max(np.where(ok_kn[:, None], d_kn, 0.0), axis=-1), np.nan)

    return {
        "ft": ft,
        "bh": bh,
        "floor_y": floor_y,
        "y_hip": y_hip,
        "leg_h": leg_h,
        "stand_hip_h": stand_hip_h,
        "kne_above_fl": kne_above_fl,
        "hip_above_stand": hip_above_stand,
        "both_ank_lift": both_ank_lift,
        "has_rt": has_rt,
        "rt_sc": rt_sc,
        "rt_leg_h": rt_leg_h,
        "rt_rel_lift": rt_rel_lift,
        "err_all_mean": err_all_mean,
        "err_all_max": err_all_max,
        "err_hk_mean": err_hk_mean,
        "err_kne_max": err_kne_max,
    }


def frame_leg_state(
    dirs_m: dict[str, np.ndarray],
    k2m: np.ndarray | None,
    bh: np.ndarray | None,
    f: int,
    *,
    signals: dict | None = None,
) -> tuple[str, float]:
    """Classify one frame's leg pose into a coarse class plus confidence in `[0, 1]`."""
    th = {s: dirs_m[f"{s} thigh"][f] for s in "LR"}
    sh = {s: dirs_m[f"{s} shin"][f] for s in "LR"}
    if any(np.isnan(v).any() for v in (*th.values(), *sh.values())):
        return LEG_UNKNOWN, 0.0

    has_rt = bool(signals is not None and signals.get("has_rt"))
    if has_rt:
        assert signals is not None
        sc_f = float(signals["rt_sc"][f])
        if not np.isfinite(sc_f) or sc_f < RTMW_LEG_CONF_MIN:
            return LEG_UNKNOWN, 0.0

    knee = {s: float(angle(th[s], sh[s])) for s in "LR"}
    sh_elev = {s: _elev(sh[s]) for s in "LR"}
    # Downward vertical reach of the supporting leg in body frame (~1.0 standing, ~0.5 kneeling)
    drop = max(-0.5 * (float(th["L"][1]) + float(sh["L"][1])), -0.5 * (float(th["R"][1]) + float(sh["R"][1])))
    min_k, max_k = min(knee["L"], knee["R"]), max(knee["L"], knee["R"])
    other = {"L": "R", "R": "L"}

    # Normalised 2D ankle height difference (> 0 means side s ankle is higher on screen than the supporting ankle)
    rel_lift: dict[str, float] = {"L": np.nan, "R": np.nan}
    bh_arr = signals["bh"] if (signals is not None and bh is None) else bh
    if k2m is not None and bh_arr is not None and 0 <= f < len(bh_arr):
        bh_f = float(bh_arr[f])
        if np.isfinite(bh_f) and bh_f > 1.0:
            ay_l, ay_r = float(k2m[f, L_ANK, 1]), float(k2m[f, R_ANK, 1])
            if np.isfinite(ay_l) and np.isfinite(ay_r):
                rel_lift["L"] = (ay_r - ay_l) / bh_f
                rel_lift["R"] = (ay_l - ay_r) / bh_f

    lh = float(signals["leg_h"][f]) if signals is not None else np.nan
    kaf = float(signals["kne_above_fl"][f]) if signals is not None else np.nan
    rlh = float(signals["rt_leg_h"][f]) if has_rt and signals is not None else np.nan
    e_mean = float(signals["err_all_mean"][f]) if has_rt and signals is not None else 0.0
    e_max = float(signals["err_all_max"][f]) if has_rt and signals is not None else 0.0
    e_hk = float(signals["err_hk_mean"][f]) if has_rt and signals is not None else 0.0
    e_kn = float(signals["err_kne_max"][f]) if has_rt and signals is not None else 0.0

    # 1. Shin folded back horizontally -> kneel or heel kick
    folded = [s for s in "LR" if abs(sh_elev[s]) < 40.0 and float(sh[s][2]) < -0.30 and knee[s] > 60.0]
    if folded:
        s = max(folded, key=lambda q: knee[q])
        if knee[other[s]] > 55.0 or drop < 0.68:
            # A kneel requires a knee near the floor line and a low hip; folded knees in mid-air are a tuck jump.
            if np.isfinite(kaf) and kaf > KNEEL_KNEE_FLOOR_MAX:
                return LEG_MOVING, 0.25
            if np.isfinite(lh) and lh > KNEEL_LEG_H_MAX:
                return LEG_MOVING, 0.25
            if has_rt:
                if (np.isfinite(rlh) and rlh > KNEEL_RT_LEG_H_MAX) or not np.isfinite(e_hk) or not np.isfinite(e_kn):
                    return LEG_UNKNOWN, 0.0
                if e_hk > ERR_KNEEL_HK_MEAN_MAX or e_kn > ERR_KNEEL_KNEE_MAX:
                    return LEG_UNKNOWN, 0.0
            c_k = float(np.clip((min_k - 50.0) / 30.0, 0.0, 1.0))
            c_d = float(np.clip((0.75 - drop) / 0.20, 0.0, 1.0))
            return "kneel", round(0.5 * c_k + 0.5 * c_d, 3)

        # Heel kick: require folded back shin + straighter supporting leg + kicking ankle visibly lifted in 2D
        rl = rel_lift[s]
        lifted_2d = (not np.isfinite(rl)) or (rl >= 0.07)
        if knee[other[s]] <= 45.0 and knee[s] >= 75.0 and float(sh[s][2]) < -0.35 and lifted_2d:
            if (np.isfinite(lh) and lh < HEEL_KICK_LEG_H_MIN) or (np.isfinite(rlh) and rlh < HEEL_KICK_LEG_H_MIN):
                return LEG_UNKNOWN, 0.0
            if has_rt:
                assert signals is not None
                rt_rl = float(signals["rt_rel_lift"][s][f])
                if not np.isfinite(e_mean) or not np.isfinite(e_max):
                    return LEG_UNKNOWN, 0.0
                if e_mean > ERR_UPRIGHT_MEAN_MAX or e_max > ERR_UPRIGHT_MAX_MAX:
                    return LEG_UNKNOWN, 0.0
                if np.isfinite(rt_rl) and rt_rl < 0.05:
                    return LEG_UNKNOWN, 0.0
            c_s = float(np.clip((knee[s] - 70.0) / 25.0, 0.0, 1.0))
            c_o = float(np.clip((50.0 - knee[other[s]]) / 20.0, 0.0, 1.0))
            c_l = float(np.clip((rl - 0.05) / 0.10, 0.5, 1.0)) if np.isfinite(rl) else 0.7
            return f"heel kick {s}", round(0.45 * c_s + 0.25 * c_o + 0.30 * c_l, 3)
        return LEG_MOVING, 0.25

    # Weak 3D/2D lower-body agreement -> unjudged
    if has_rt and (not np.isfinite(e_mean) or not np.isfinite(e_max) or e_mean > ERR_CROUCH_MEAN_MAX or e_max > ERR_CROUCH_MAX_MAX):
        return LEG_UNKNOWN, 0.0

    # 2. Deep squat: both knees clearly bent with noticeable drop
    if min_k >= 55.0 and drop <= 0.78:
        c_k = float(np.clip((min_k - 50.0) / 20.0, 0.0, 1.0))
        c_d = float(np.clip((0.82 - drop) / 0.15, 0.0, 1.0))
        return "squat", round(0.5 * c_k + 0.5 * c_d, 3)

    # 3. Deep lunge: one knee clearly bent, other straight, clear asymmetry
    if max_k >= 58.0 and min_k <= 28.0 and (max_k - min_k) >= 35.0 and drop <= 0.85:
        c_k = float(np.clip((max_k - 50.0) / 20.0, 0.0, 1.0))
        c_diff = float(np.clip((max_k - min_k - 30.0) / 20.0, 0.0, 1.0))
        return "lunge", round(0.5 * c_k + 0.5 * c_diff, 3)

    # 4. Upright standing: require 2D hip-to-floor span & 3D/2D agreement (blocks dark-stage kneels read as stand)
    if min_k <= 42.0 and max_k <= 52.0 and drop >= 0.84:
        if (np.isfinite(lh) and lh < STAND_LEG_H_MIN) or (np.isfinite(rlh) and rlh < STAND_LEG_H_MIN):
            return LEG_UNKNOWN, 0.0
        if has_rt and (e_mean > ERR_UPRIGHT_MEAN_MAX or e_max > ERR_UPRIGHT_MAX_MAX):
            return LEG_UNKNOWN, 0.0
        c_k = float(np.clip((48.0 - min_k) / 20.0, 0.0, 1.0))
        c_d = float(np.clip((drop - 0.80) / 0.12, 0.0, 1.0))
        return "stand", round(0.5 * c_k + 0.5 * c_d, 3)

    # Borderline bend / leg lift / transition
    return LEG_MOVING, 0.30


def _detect_count_jump(
    S: dict,
    sig: dict,
    m: int,
    prev_fi: int,
    fi: int,
    fps: float,
) -> tuple[bool, float]:
    """Conservative jump detector over `(prev_fi .. fi]`.

    Requires:
      1. Not a floor-verified kneeling span (mid-air tuck jumps do NOT count as kneeling).
      2. Clean leg visibility across the span (no occlusion/cart/tracklet-gap at boundaries or inside).
      3. Both feet lifted off their own floor lines (`both_ank_lift`) AND 2D pelvis lifted above the
         member's own standing hip height (`hip_above_stand`) for `>= 0.10 s`.
      4. Peak occurs past 35% of `(prev_fi .. fi]` (prevents previous count's jump spilling over).
      5. Parabolic pelvis rise from pre-peak AND return to post-peak (blocks walking/camera tilt).
    """
    n_frames = len(S["t"])
    occ = S["occluded"]
    hid = S["hidden"]
    ft = sig["ft"]
    low = ft["low_foot_lift"][prev_fi : fi + 1]
    low_peak = float(np.nanmax(low)) if np.isfinite(low).any() else 0.0

    # 1. Floor-verified kneeling span check
    kneel_mask = ft.get("kneeling")
    kaf = sig["kne_above_fl"][prev_fi : fi + 1]
    if kneel_mask is not None:
        floor_kneel = kneel_mask[prev_fi : fi + 1] & np.isfinite(kaf) & (kaf <= KNEEL_KNEE_FLOOR_MAX)
        if float(floor_kneel.mean()) >= 0.30:
            return False, low_peak

    # 2. Clean tracking across the span (reject occlusion/missing gaps)
    vis_seg = (~occ[prev_fi : fi + 1, m]) & (~hid[prev_fi : fi + 1, m, list(LEG_JOINTS)].any(axis=-1))
    vis_seg &= np.isfinite(sig["y_hip"][prev_fi : fi + 1]) & np.isfinite(low)
    if sig["has_rt"]:
        vis_seg &= np.isfinite(sig["rt_sc"][prev_fi : fi + 1]) & (sig["rt_sc"][prev_fi : fi + 1] >= RTMW_LEG_CONF_MIN)
    if not vis_seg[0] or not vis_seg[-1] or float(vis_seg.mean()) < 0.85:
        return False, low_peak

    # 3. Simultaneous both-feet lift + pelvis lift above standing hip height
    ba = sig["both_ank_lift"][prev_fi : fi + 1]
    hl = sig["hip_above_stand"][prev_fi : fi + 1]
    min_air = max(2, round(0.10 * fps))
    air_mask = vis_seg & (low > JUMP_LOW_FRAME_MIN) & (ba > JUMP_BOTH_ANK_MIN) & (hl > JUMP_HIP_STAND_MIN)
    if low_peak < JUMP_LOW_PEAK_MIN or int(air_mask.sum()) < min_air:
        return False, low_peak

    # 4. Peak must belong to the current count (not spilling over from `prev_fi`)
    air_idxs = np.where(air_mask)[0]
    pk_rel = int(air_idxs[int(np.nanargmax(hl[air_idxs]))])
    span = fi - prev_fi
    if pk_rel < max(1, int(np.floor(JUMP_PEAK_PHASE_MIN * span))):
        return False, low_peak

    # 5. Parabolic pelvis rise & return relative to standing-capped grounded hip heights
    pk_fi = prev_fi + pk_rel
    bh_pk = float(sig["bh"][pk_fi])
    fl_pk = float(sig["floor_y"][pk_fi])
    if not (np.isfinite(bh_pk) and bh_pk > 1.0 and np.isfinite(fl_pk)):
        return False, low_peak

    y_hip = sig["y_hip"]
    pad = max(2, round(0.25 * fps))
    pre_lo = max(0, prev_fi - pad)
    post_hi = min(n_frames, fi + pad + 1)
    # Use grounded frames before and after the peak (inside the visible neighborhood)
    pre_slice = y_hip[pre_lo:pk_fi]
    pre_ok = (~occ[pre_lo:pk_fi, m]) & np.isfinite(pre_slice)
    post_slice = y_hip[pk_fi + 1 : post_hi]
    post_ok = (~occ[pk_fi + 1 : post_hi, m]) & np.isfinite(post_slice)
    if not pre_ok.any() or not post_ok.any():
        return False, low_peak

    yh_pre = float(np.nanpercentile(pre_slice[pre_ok], 75))
    yh_post = float(np.nanpercentile(post_slice[post_ok], 75))
    y_stand_pk = fl_pk - float(sig["stand_hip_h"]) * bh_pk
    # Cap baseline at standing hip height (smaller y = higher on screen) so standing up from kneel/squat never triggers
    up_pre = (min(yh_pre, y_stand_pk) - float(y_hip[pk_fi])) / bh_pk
    up_post = (min(yh_post, y_stand_pk) - float(y_hip[pk_fi])) / bh_pk
    if up_pre < JUMP_HIP_PARABOLA_MIN or up_post < JUMP_HIP_PARABOLA_MIN:
        return False, low_peak

    return True, low_peak


def classify_count_leg(
    S: dict,
    k2m: np.ndarray | None,
    ft: dict | None,
    m: int,
    fi: int,
    prev_fi: int | None,
    height: float | None,
    *,
    signals: dict | None = None,
) -> dict:
    """Classify member `m`'s coarse leg class at count landing frame `fi`."""
    n_frames = len(S["t"])
    occluded = S["occluded"]
    hidden = S["hidden"]
    if fi < 0 or fi >= n_frames or occluded[fi, m] or hidden[fi, m, list(LEG_JOINTS)].any():
        return {"leg": LEG_UNKNOWN, "leg_conf": 0.0, "leg_low_peak": 0.0}
    if k2m is not None:
        kp = k2m[fi]
        if np.isnan(kp[list(LEG_JOINTS), :2]).any():
            return {"leg": LEG_UNKNOWN, "leg_conf": 0.0, "leg_low_peak": 0.0}
        if height is not None and (kp[[L_ANK, R_ANK], 1] >= height * 0.995).any():
            return {"leg": LEG_UNKNOWN, "leg_conf": 0.0, "leg_low_peak": 0.0}
    if signals is not None and signals.get("has_rt"):
        sc_fi = float(signals["rt_sc"][fi])
        if not np.isfinite(sc_fi) or sc_fi < RTMW_LEG_CONF_MIN:
            return {"leg": LEG_UNKNOWN, "leg_conf": 0.0, "leg_low_peak": 0.0}

    fps = float(S["fps"])
    reach = max(1, round(0.14 * fps))
    lo, hi = max(0, fi - reach), min(n_frames, fi + reach + 1)
    bh = signals["bh"] if signals is not None else (ft["bh"] if ft is not None else None)
    dirs_m = S["dirs"][m]

    labs: list[str] = []
    confs: list[float] = []
    for f in range(lo, hi):
        if occluded[f, m] or hidden[f, m, list(LEG_JOINTS)].any():
            continue
        lb, cf = frame_leg_state(dirs_m, k2m, bh, f, signals=signals)
        if lb != LEG_UNKNOWN:
            labs.append(lb)
            confs.append(cf)

    # Check jump before requiring landing-frame static labels (in a tuck jump, mid-air frames are LEG_MOVING)
    low_peak = 0.0
    is_jump = False
    if signals is not None and prev_fi is not None and fi - prev_fi >= 2:
        is_jump, low_peak = _detect_count_jump(S, signals, m, prev_fi, fi, fps)
    elif ft is not None and prev_fi is not None and fi - prev_fi >= 2:
        low = ft["low_foot_lift"][prev_fi : fi + 1]
        if np.isfinite(low).any():
            low_peak = float(np.nanmax(low))
    low_peak_r = round(low_peak, 3)

    if not labs:
        if is_jump:
            cf = float(np.clip((low_peak - 0.18) / 0.12, LEG_CONF_MIN, 1.0))
            return {"leg": "jump", "leg_conf": round(cf, 3), "leg_low_peak": low_peak_r}
        return {"leg": LEG_UNKNOWN, "leg_conf": 0.0, "leg_low_peak": low_peak_r}

    # 1. Clear heel kick around landing (only if not jumping and not kneeling)
    hk_votes = [(lb, cf) for lb, cf in zip(labs, confs, strict=True) if lb.startswith("heel kick") and cf >= LEG_CONF_MIN]
    if not is_jump and hk_votes and not any(lb == "kneel" and cf >= LEG_CONF_MIN for lb, cf in zip(labs, confs, strict=True)):
        side_cnt = Counter(lb for lb, _ in hk_votes)
        best_hk, n_hk = side_cnt.most_common(1)[0]
        if n_hk >= max(1, round(0.05 * fps)) and (
            len(side_cnt) == 1 or side_cnt.most_common(2)[0][1] >= 2 * side_cnt.most_common(2)[1][1]
        ):
            best_cf = max(cf for lb, cf in hk_votes if lb == best_hk)
            return {"leg": best_hk, "leg_conf": round(float(best_cf), 3), "leg_low_peak": low_peak_r}

    # 2. Clear jump (if already settled in a sustained kneel at landing, keep kneel rather than jump)
    cnt = Counter(labs)
    top_lab, top_n = cnt.most_common(1)[0]
    share = top_n / len(labs)
    min_kneel_frames = max(2, round(0.10 * fps))
    if is_jump and not (top_lab == "kneel" and share >= 0.6 and top_n >= min_kneel_frames):
        cf = float(np.clip((low_peak - 0.18) / 0.12, LEG_CONF_MIN, 1.0))
        return {"leg": "jump", "leg_conf": round(cf, 3), "leg_low_peak": low_peak_r}

    # 3. Static leg pose: require >= 60% frame agreement in landing window (and >= 0.10 s for kneel)
    if top_lab == LEG_MOVING or share < 0.6:
        return {"leg": LEG_MOVING, "leg_conf": 0.3, "leg_low_peak": low_peak_r}
    if top_lab == "kneel" and top_n < min_kneel_frames:
        return {"leg": LEG_MOVING, "leg_conf": 0.3, "leg_low_peak": low_peak_r}
    mean_cf = float(np.mean([cf for lb, cf in zip(labs, confs, strict=True) if lb == top_lab]))
    return {"leg": top_lab, "leg_conf": round(mean_cf * min(1.0, share / 0.75), 3), "leg_low_peak": low_peak_r}


def resolve_count_fi(S: dict, rec: dict, *, t_arr: np.ndarray | None = None) -> int | None:
    """Resolve frame index `fi` from `rec['fi']`, else from the nearest frame in `S['t']` to `rec['t']`."""
    fi_raw = rec.get("fi")
    if fi_raw is not None:
        return int(fi_raw)
    t_raw = rec.get("t")
    ts = t_arr if t_arr is not None else (np.asarray(S["t"], dtype=float) if S.get("t") is not None else np.empty(0, dtype=float))
    if t_raw is None or len(ts) == 0:
        return None
    t_val = float(t_raw)
    if not np.isfinite(t_val):
        return None
    return int(np.argmin(np.abs(ts - t_val)))


def decode_member_legs(
    S: dict,
    m: int,
    counts: list[dict],
    k2: np.ndarray | None = None,
    height: float | None = None,
    k2_rtmw: np.ndarray | None = None,
) -> list[dict]:
    """Compute per-count leg class, confidence, and low-foot lift for member `m`."""
    if k2 is None or height is None:
        k2_s, _, h_s = _session_2d_and_size(S)
        if k2 is None:
            k2 = k2_s
        if height is None:
            height = h_s
    if k2_rtmw is None:
        k2_rtmw = _session_rtmw(S)

    k2m = k2[:, m] if k2 is not None and m < k2.shape[1] else None
    rtm = k2_rtmw[:, m] if k2_rtmw is not None and m < k2_rtmw.shape[1] else None
    sig = leg_signals(k2m, S["k3"][:, m], S["fps"], k2m_rtmw=rtm) if k2m is not None else None
    ft = sig["ft"] if sig is not None else None

    t_arr = np.asarray(S["t"], dtype=float) if S.get("t") is not None else np.empty(0, dtype=float)
    out: list[dict] = []
    prev_fi: int | None = None
    for rec in counts:
        fi = resolve_count_fi(S, rec, t_arr=t_arr)
        if rec.get("phase") in ("entrance", "exit"):
            out.append({"leg": None, "leg_conf": 0.0, "leg_low_peak": 0.0, "leg_v": LEG_VERSION})
        elif fi is None:
            out.append({"leg": LEG_UNKNOWN, "leg_conf": 0.0, "leg_low_peak": 0.0, "leg_v": LEG_VERSION})
        else:
            res = classify_count_leg(S, k2m, ft, m, fi, prev_fi, height, signals=sig)
            res["leg_v"] = LEG_VERSION
            out.append(res)
        prev_fi = fi
    return out


def _part_leg_vote(
    members: dict[str, list[dict]],
    group: list[str],
    i: int,
    min_voters: int,
) -> str | None:
    """Majority confident leg class among `group` at count `i`, or `None` if unclear/tied."""
    valid = [
        members[m][i].get("leg")
        for m in group
        if members[m][i].get("leg") in LEG_CLASSES and float(members[m][i].get("leg_conf") or 0.0) >= LEG_CONF_MIN
    ]
    if len(valid) < min_voters:
        return None
    top = Counter(valid).most_common()
    if len(top) > 1 and top[0][1] == top[1][1]:
        return None
    if top[0][1] / len(valid) < LEG_MAJ_SHARE:
        return None
    return str(top[0][0])


def leg_references(
    members: dict[str, list[dict]],
    found_parts: dict[int, dict],
    excluded_mask: list[bool],
    outside_part: dict[tuple[int, str], int] | None = None,
    role_exempt: set[str] | None = None,
) -> dict[str, list[str | None]]:
    """Per member, expected leg class per count from the member's own part majority.

    In mirror parts, each part votes on its own members first (preserving its own L/R orientation)
    and falls back to the mirrored Part 0 majority when the second part lacks enough confident voters.
    Role-exempt members never vote in team/part majorities and always receive `None`.
    """
    if not members:
        return {}
    exempt = set(role_exempt or ())
    mids = list(members.keys())
    active_mids = [m for m in mids if m not in exempt]
    n = min(len(v) for v in members.values())
    first = next(iter(members.values()))

    team_ref: list[str | None] = [
        None
        if (excluded_mask[i] or not active_mids)
        else _part_leg_vote(members, active_mids, i, min(LEG_MIN_VOTERS, len(active_mids)))
        for i in range(n)
    ]
    refs: dict[str, list[str | None]] = {
        m: ([None] * n if m in exempt else list(team_ref))
        for m in mids
    }

    bars: dict[int, list[int]] = {}
    for i in range(n):
        bars.setdefault(int(first[i]["bar"]), []).append(i)

    for bar, idx in bars.items():
        if bar not in found_parts:
            continue
        pinfo = found_parts[bar]
        parts: list[list[str]] = [[m for m in p if m not in exempt] for p in pinfo["parts"]]
        rels: list[dict] = pinfo.get("relations", [])
        inside = {m for p in parts for m in p}
        part_refs: list[list[str | None]] = []
        for p in parts:
            if not p:
                part_refs.append([None] * len(idx))
                continue
            min_v = min(LEG_MIN_VOTERS, len(p))
            part_refs.append([None if excluded_mask[i] else _part_leg_vote(members, p, i, min_v) for i in idx])
        # Mirror part fallback: when a mirror part lacks a majority on a count, flip Part 0's expected leg
        for k in range(1, len(parts)):
            if k - 1 < len(rels) and rels[k - 1].get("kind") == "mirror":
                for pos in range(len(idx)):
                    if part_refs[k][pos] is None and part_refs[0][pos] is not None:
                        part_refs[k][pos] = mirror_leg(part_refs[0][pos])
        for p, sub in zip(parts, part_refs, strict=True):
            for m in p:
                for pos, i in enumerate(idx):
                    refs[m][i] = sub[pos]
        if outside_part:
            for m in active_mids:
                if m in inside:
                    continue
                k = outside_part.get((bar, m))
                if k is not None and 0 <= k < len(part_refs):
                    for pos, i in enumerate(idx):
                        refs[m][i] = part_refs[k][pos]
    return refs


def grade_leg(
    mine: str | None,
    conf: float | None,
    ref: str | None,
    low_peak: float | None = None,
) -> str:
    """Conservative coarse leg grading: `'match'`, `'off'`, or `'none'`."""
    if ref is None or ref not in LEG_CLASSES:
        return "none"
    if mine not in LEG_CLASSES or float(conf or 0.0) < LEG_CONF_MIN:
        return "none"
    if mine == ref:
        return "match"
    # Heels are lenient: upright standing vs a heel kick is never a slip (only L vs R opposite foot is).
    if (mine == "stand" and ref.startswith("heel kick")) or (ref == "stand" and mine.startswith("heel kick")):
        return "match"
    # Hop-kick vs jump: not a slip
    if (mine == "jump" and ref.startswith("heel kick")) or (ref == "jump" and mine.startswith("heel kick")):
        return "none"
    # Jump vs stand: only a slip when the standing member stayed planted or the jumper jumped unmistakably high
    lp = float(low_peak or 0.0)
    if ref == "jump" and mine == "stand":
        return "off" if lp < 0.05 else "none"
    if ref == "stand" and mine == "jump":
        return "off" if lp >= JUMP_LOW_PEAK_MIN else "none"
    # Shallow crouch / wide stance / bounce ambiguity: never call a slip between squat/lunge and upright/kneel
    if ("squat" in (mine, ref) or "lunge" in (mine, ref)) and {mine, ref} <= {
        "stand",
        "heel kick L",
        "heel kick R",
        "squat",
        "lunge",
        "kneel",
    }:
        return "none"
    return "off"


def apply_level_parts(
    member_ids: list[str],
    grades: dict[str, list[str]],
    legs: dict[str, list[str | None]],
    ref_legs: dict[str, list[str | None]],
    arm_matches: dict[str, list[bool]],
    role_exempt: set[str] | None = None,
    bar_slots: dict[int, tuple[set[str], list[tuple[str, str]]]] | None = None,
    count_bars: list[int] | None = None,
) -> dict[str, list[str]]:
    """Reclassify intentional structural level differences from `'off'` to `'level'` (shown as no slip).

    Rules:
      1. Members listed in `role_exempt` (from posebench `roles.json`) are never graded: every count
         becomes `'none'`, and they are excluded BEFORE computing centre / mirror-pair slots so an
         exempt member at the line edge never shifts the other dancers' pairs.
      2. Structural level part: the same vertical leg-level difference (`(ref_bucket, mine_bucket)`
         where `stand`/`heel kick` share `'upright'`, so opposite-foot heel kicks never qualify)
         held for 2+ consecutive counts while arms match their part (`arm_matches[m][i]` is True),
         either by a centre member or simultaneously by both members of a mirror pair, -> `'level'`.
         When `bar_slots` (from `formation_check.bar_symmetry_slots`) and `count_bars` are supplied,
         per-bar formation centres and pairs are used; bars without formation data fall back to the
         shared `clips.line_symmetry_slots` over graded members only.
    """
    ordered = sorted(member_ids, key=lambda x: (0, int(x)) if x.isdigit() else (1, x))
    out: dict[str, list[str]] = {m: list(grades[m]) for m in ordered}
    if not ordered:
        return out
    n = min(len(out[m]) for m in ordered)
    exempt = set(role_exempt or ())

    # 1. Explicit role-exempt members are never graded at all
    for m in ordered:
        if m in exempt:
            out[m] = ["none"] * len(out[m])

    # Build per-count level-difference signatures (only when grade == 'off', distinct level bucket, and arms match part)
    sigs: dict[str, list[tuple[str, str] | None]] = {}
    for m in ordered:
        if m in exempt:
            sigs[m] = [None] * n
            continue
        s_row: list[tuple[str, str] | None] = []
        for i in range(n):
            if out[m][i] == "off" and arm_matches[m][i]:
                rb = _level_bucket(ref_legs[m][i])
                mb = _level_bucket(legs[m][i])
                s_row.append((rb, mb) if (rb is not None and mb is not None and rb != mb) else None)
            else:
                s_row.append(None)
        sigs[m] = s_row

    # Resolve per-count centre members and mirror pairs (shared with formation_check when available,
    # else canonical non-exempt line symmetry via `clips.line_symmetry_slots`).
    default_centre, default_pairs = line_symmetry_slots(ordered, role_exempt=exempt)
    default_centers_set = {default_centre} if default_centre is not None else set()
    default_pairs_set = {tuple(sorted((a, b))) for a, b in default_pairs}
    valid_graded = set(ordered) - exempt

    centers_at: list[set[str]] = []
    pairs_at: list[set[tuple[str, str]]] = []
    all_centers: set[str] = set()
    all_pairs: set[tuple[str, str]] = set()
    for i in range(n):
        if bar_slots is not None and count_bars is not None and i < len(count_bars) and count_bars[i] in bar_slots:
            raw_c, raw_p = bar_slots[count_bars[i]]
            c_i = {m for m in raw_c if m in valid_graded}
            p_i = {tuple(sorted((a, b))) for a, b in raw_p if a in valid_graded and b in valid_graded and a != b}
        else:
            c_i = default_centers_set
            p_i = default_pairs_set
        centers_at.append(c_i)
        pairs_at.append(p_i)
        all_centers.update(c_i)
        all_pairs.update(p_i)

    # 2a. Centre member runs (2+ consecutive counts holding the same level-difference signature)
    for cm in sorted(all_centers):
        i = 0
        while i < n:
            sd = sigs[cm][i] if cm in centers_at[i] else None
            if sd is not None:
                j = i + 1
                while j < n and cm in centers_at[j] and sigs[cm][j] == sd:
                    j += 1
                if j - i >= 2:
                    for k in range(i, j):
                        out[cm][k] = "level"
                i = j
            else:
                i += 1

    # 2b. Mirror pair runs (both partners simultaneously holding the same level-difference signature for 2+ counts)
    for pair in sorted(all_pairs):
        ma, mb = pair
        i = 0
        while i < n:
            sd = sigs[ma][i] if pair in pairs_at[i] else None
            if sd is not None and sigs[mb][i] == sd:
                j = i + 1
                while j < n and pair in pairs_at[j] and sigs[ma][j] == sd and sigs[mb][j] == sd:
                    j += 1
                if j - i >= 2:
                    for k in range(i, j):
                        out[ma][k] = "level"
                        out[mb][k] = "level"
                i = j
            else:
                i += 1

    return out
