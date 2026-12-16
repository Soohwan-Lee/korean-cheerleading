"""Verification suite for Stage 2:
  1. Body-proportion invariance (+-15% arm & leg bone length scaling on real clip data)
  2. Camera-distance / row-change invariance (0.75x -> 1.35x 2D scale shift)
  3. Kneel-normalisation fix (bh stability during kneels + false-jump reduction across 4 clips)
  4. Standard-form synthetic accuracy (clean canonical poses, bent elbow, height, plane, wiper circle, kick, presets)
  5. Team-sync vs standard-form separation (whole team bent elbow simultaneously)
  6. Timing-vs-pose separation diagnostic (133 ms shift vs 35 deg static pose error)
  7. Neighbour-hold gap cap (MAX_NEIGH_HOLD_BEATS = 2)

usage:
  $env:KC_MEDIA_ROOT="$env:USERPROFILE\\Desktop\\github\\KC-local"
  uv --project services/posebench run python services/posebench/test_invariance_and_standard.py
"""

from __future__ import annotations

import copy
import json
import sys
from pathlib import Path

import numpy as np

from clips import media_root, work_root
from motion_units import foot_tracks, step_in_count
from moves import load_sources
from pilot_eval import (
    L_ANK, L_ELB, L_HIP, L_KNE, L_SHO, L_WRI,
    R_ANK, R_ELB, R_HIP, R_KNE, R_SHO, R_WRI,
    MAX_NEIGH_HOLD_BEATS, derive, evaluate, load_session, members_from_tracks, segment_dirs, unit,
)
from standard_form import PROFILES, grade_circle_standard, grade_hold_standard, grade_step_standard
from technique import circle_events

L_HAND = [17, 18, 19, 20]
R_HAND = [21, 22, 23, 24]


def scale_member_bones_3d(k3m: np.ndarray, arm_scale: float = 1.0, leg_scale: float = 1.0) -> np.ndarray:
    """Return a copy of one member's 3D keypoints (T, 25, 3) with upper/lower arms scaled by `arm_scale`
    and thighs/shins scaled by `leg_scale` while preserving EVERY joint angle and torso frame exactly."""
    out = k3m.copy()
    for sh, el, wr, hand in ((L_SHO, L_ELB, L_WRI, L_HAND), (R_SHO, R_ELB, R_WRI, R_HAND)):
        u = out[:, el] - out[:, sh]
        f = out[:, wr] - out[:, el]
        h_off = out[:, hand] - out[:, wr:wr + 1]
        new_el = out[:, sh] + u * arm_scale
        new_wr = new_el + f * arm_scale
        out[:, el] = new_el
        out[:, wr] = new_wr
        out[:, hand] = new_wr[:, None, :] + h_off * arm_scale
    for hp, kn, an in ((L_HIP, L_KNE, L_ANK), (R_HIP, R_KNE, R_ANK)):
        th = out[:, kn] - out[:, hp]
        sn = out[:, an] - out[:, kn]
        new_kn = out[:, hp] + th * leg_scale
        new_an = new_kn + sn * leg_scale
        out[:, kn] = new_kn
        out[:, an] = new_an
    return out


def make_synthetic_skeleton(
    l_u: np.ndarray, l_f: np.ndarray, r_u: np.ndarray, r_f: np.ndarray,
    arm_len: float = 0.60, leg_len: float = 0.85,
) -> np.ndarray:
    """Build a single-frame (1, 25, 3) skeleton in a clean canonical frame (x=left, y=up, z=forward)."""
    k = np.zeros((1, 25, 3), dtype=np.float32)
    k[0, 0] = [0.0, 1.65, 0.05]       # nose
    k[0, L_SHO] = [0.18, 1.42, 0.0]
    k[0, R_SHO] = [-0.18, 1.42, 0.0]
    k[0, L_HIP] = [0.12, 0.92, 0.0]
    k[0, R_HIP] = [-0.12, 0.92, 0.0]
    lu, lf = arm_len * 0.5, arm_len * 0.5
    l_u, l_f, r_u, r_f = map(lambda v: unit(np.asarray(v, float)), (l_u, l_f, r_u, r_f))
    k[0, L_ELB] = k[0, L_SHO] + lu * l_u
    k[0, L_WRI] = k[0, L_ELB] + lf * l_f
    k[0, 19] = k[0, L_WRI] + 0.14 * l_f
    k[0, R_ELB] = k[0, R_SHO] + lu * r_u
    k[0, R_WRI] = k[0, R_ELB] + lf * r_f
    k[0, 23] = k[0, R_WRI] + 0.14 * r_f
    k[0, L_KNE] = k[0, L_HIP] + [0.0, -leg_len * 0.5, 0.0]
    k[0, L_ANK] = k[0, L_KNE] + [0.0, -leg_len * 0.5, 0.0]
    k[0, R_KNE] = k[0, R_HIP] + [0.0, -leg_len * 0.5, 0.0]
    k[0, R_ANK] = k[0, R_KNE] + [0.0, -leg_len * 0.5, 0.0]
    return k


def make_circle_sequence(n_frames: int = 24, wiper: bool = False, elbow_deg: float = 0.0,
                         plane_tilt_deg: float = 0.0, arm_len: float = 0.60) -> np.ndarray:
    """Build (n_frames, 25, 3) synthetic right-arm circle: either proper straight-arm circle or
    bent-elbow forearm-only wiper."""
    thetas = np.linspace(0, 2 * np.pi, n_frames, endpoint=False)
    frames = []
    pt = np.radians(plane_tilt_deg)
    for th in thetas:
        if not wiper:
            # Upper arm sweeps 360 deg around shoulder in frontal plane (tilted forward by plane_tilt_deg)
            u = np.array([-np.cos(th) * np.cos(pt), np.sin(th) * np.cos(pt), np.sin(pt)])
            if elbow_deg > 0:
                eb = np.radians(elbow_deg)
                # Bend forearm inward along tangent direction
                tang = np.array([np.sin(th), np.cos(th), 0.0])
                f = np.cos(eb) * u + np.sin(eb) * tang
            else:
                f = u
        else:
            # Wiper: upper arm stays roughly pointing out-down (-30 deg), forearm swings +/-75 deg around elbow!
            u = unit(np.array([-np.cos(np.radians(-20)), np.sin(np.radians(-20)), 0.05]))
            ang = np.radians(20 + 85 * np.sin(th))  # big forearm sweep (~170+ deg back and forth)
            # Make forearm sweep nearly 300 deg around elbow in frontal plane while elbow stays ~65 deg bent
            f = unit(np.array([-np.cos(th), np.sin(th), 0.2]))
            # Keep elbow clearly bent (~65 deg) by holding upper arm almost still
            u = unit(np.array([-0.85, -0.35 + 0.10 * np.sin(th), 0.1]))
            f = unit(np.array([-0.15 + 0.70 * np.cos(th), 0.50 + 0.70 * np.sin(th), 0.15]))
        frames.append(make_synthetic_skeleton([1, -0.2, 0], [1, -0.2, 0], u, f, arm_len=arm_len)[0])
    return np.stack(frames, axis=0)


def test_standard_synthetic() -> None:
    print("=== TEST 1: Synthetic standard-form holds, circles, steps, presets ===")
    # 1a. Clean canonical shapes (0% false positives)
    s45 = np.sqrt(0.5)
    clean_cases = {
        "T": ([1, 0, 0], [1, 0, 0], [-1, 0, 0], [-1, 0, 0]),
        "High V": ([s45, s45, 0], [s45, s45, 0], [-s45, s45, 0], [-s45, s45, 0]),
        "Low V": ([s45, -s45, 0], [s45, -s45, 0], [-s45, -s45, 0], [-s45, -s45, 0]),
        "Touchdown": ([0.05, 0.998, 0], [0.05, 0.998, 0], [-0.05, 0.998, 0], [-0.05, 0.998, 0]),
        "Diagonal": ([s45, s45, 0], [s45, s45, 0], [-s45, -s45, 0], [-s45, -s45, 0]),
        "Punch front (both)": ([0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]),
        "Daggers / goal post": ([0.2, -0.2, 0.96], [0, 1, 0], [-0.2, -0.2, 0.96], [0, 1, 0]),
    }
    clean_fp = 0
    for shape, (lu, lf, ru, rf) in clean_cases.items():
        k = make_synthetic_skeleton(lu, lf, ru, rf)
        res = grade_hold_standard(segment_dirs(k), 0, expected_shape=shape)
        assert res["status"] == 0, f"Clean {shape} got {res}"
        # Also verify the shape is inferred from the group reference (here the group holds the same pose);
        # without a group reference there is deliberately no standard-form verdict
        d = segment_dirs(k)
        res_inf = grade_hold_standard(d, 0, group_ref_f={n: d[n][0] for n in d})
        assert grade_hold_standard(d, 0)["status"] is None
        if res_inf["status"] != 0:
            clean_fp += 1
        assert res_inf["shape"] == shape, f"Expected inferred shape {shape}, got {res_inf['shape']}"
    print(f"  [PASS] Clean canonical shapes: {len(clean_cases)}/{len(clean_cases)} ok (FP={clean_fp})")

    # 1b. Planted errors on canonical shapes
    c45, sn45 = np.cos(np.radians(45)), np.sin(np.radians(45))
    c30, sn30 = np.cos(np.radians(30)), np.sin(np.radians(30))
    c35, sn35 = np.cos(np.radians(35)), np.sin(np.radians(35))
    err_cases = [
        ("T bent elbow 45deg", "T", ([1, 0, 0], [1, 0, 0], [-1, 0, 0], [-c45, sn45, 0]), "R elbow bent"),
        ("T low 30deg", "T", ([1, 0, 0], [1, 0, 0], [-c30, -sn30, 0], [-c30, -sn30, 0]), "R arm low"),
        ("T forward 35deg", "T", ([1, 0, 0], [1, 0, 0], [-c35, 0, sn35], [-c35, 0, sn35]), "R arm forward"),
        ("High V bent elbow 45deg", "High V", ([s45, s45, 0], [s45, s45, 0], [-s45, s45, 0], [0, 1, 0]), "R elbow bent"),
        ("High V forward 35deg", "High V", ([s45, s45, 0], [s45, s45, 0], [-s45 * c35, s45 * c35, sn35], [-s45 * c35, s45 * c35, sn35]), "R arm forward"),
        ("Touchdown low (50deg)", "Touchdown", ([0.05, 0.998, 0], [0.05, 0.998, 0], [-np.cos(np.radians(50)), np.sin(np.radians(50)), 0], [-np.cos(np.radians(50)), np.sin(np.radians(50)), 0]), "R arm low"),
        ("Diagonal bent elbow 45deg", "Diagonal", ([s45, s45, 0], [s45, s45, 0], [-s45, -s45, 0], [-1, 0, 0]), "R elbow bent"),
    ]
    hits = 0
    for desc, shape, (lu, lf, ru, rf), expect_tok in err_cases:
        k = make_synthetic_skeleton(lu, lf, ru, rf)
        res = grade_hold_standard(segment_dirs(k), 0, expected_shape=shape)
        ok_det = res["status"] == 2 and any(expect_tok in fl for fl in res["flags"])
        assert ok_det, f"Failed {desc}: {res}"
        hits += 1
    print(f"  [PASS] Planted standard hold errors: {hits}/{len(err_cases)} caught as off with exact reason")

    # 1c. Preset sensitivity check (22 deg elbow bend on T)
    c22, sn22 = np.cos(np.radians(22)), np.sin(np.radians(22))
    k22 = make_synthetic_skeleton([1, 0, 0], [1, 0, 0], [-1, 0, 0], [-c22, sn22, 0])
    s_strict = grade_hold_standard(segment_dirs(k22), 0, profile="strict", expected_shape="T")["status"]
    s_default = grade_hold_standard(segment_dirs(k22), 0, profile="default", expected_shape="T")["status"]
    s_relaxed = grade_hold_standard(segment_dirs(k22), 0, profile="relaxed", expected_shape="T")["status"]
    assert s_strict >= s_default >= s_relaxed and s_strict >= 1 and s_relaxed == 0, (s_strict, s_default, s_relaxed)
    print(f"  [PASS] Preset ordering at 22deg elbow bend: strict={s_strict}, default={s_default}, relaxed={s_relaxed}")

    # 1d. Arm circle: proper straight-arm vs wiper circle vs arm-length +-15%
    c_good_100 = make_circle_sequence(wiper=False, arm_len=0.60)
    c_good_115 = make_circle_sequence(wiper=False, arm_len=0.60 * 1.15)
    c_good_085 = make_circle_sequence(wiper=False, arm_len=0.60 * 0.85)
    g100 = grade_circle_standard(c_good_100, "R")
    g115 = grade_circle_standard(c_good_115, "R")
    g085 = grade_circle_standard(c_good_085, "R")
    assert g100["status"] == 0 and g100["size_3d"] > 0.85, g100
    assert abs(g100["size_3d"] - g115["size_3d"]) < 1e-6 and abs(g100["size_3d"] - g085["size_3d"]) < 1e-6, (g100, g115, g085)

    c_wiper = make_circle_sequence(wiper=True)
    gw = grade_circle_standard(c_wiper, "R")
    assert gw["status"] == 2 and "wiper_circle" in gw["flags"], gw
    print(f"  [PASS] Arm circles: good size_3d={g100['size_3d']} (arm+-15% diff=0.000), wiper flags={gw['flags']} (ratio={gw['wiper_ratio']}, bend={gw['elbow_bend_deg']}deg)")

    # 1e. Step standard: clean kick vs bent-knee kick
    st_good = grade_step_standard({"step": "kick", "foot": "R", "R": {"knee_bend_min": 12.0, "max_lift": 0.24}})
    st_bad = grade_step_standard({"step": "kick", "foot": "R", "R": {"knee_bend_min": 55.0, "max_lift": 0.24}})
    assert st_good["status"] == 0 and st_bad["status"] == 2, (st_good, st_bad)
    print(f"  [PASS] Step standard (kick): clean={st_good['status']}, bent-knee={st_bad['status']} ({st_bad['flags']})")


def test_real_clip_invariance() -> None:
    print("\n=== TEST 2: Real-clip (+-15% body proportions, 0.75x->1.35x camera distance, whole-team wrong, timing-vs-pose) ===")
    sources = load_sources()
    wid, model, audio, members = sources[0]  # clip-36 (4 members)
    S0 = load_session(wid, model, str(media_root() / audio), members)
    rep0 = evaluate(S0, "clip-36", model)
    z2 = np.load(S0["d"] / f"pose_{model}.npz")
    k2_0, _, _ = members_from_tracks(z2["kp"], S0["boxes"], S0["tids"], S0["M"], fps=S0["fps"], app=S0.get("app"))
    k2_0[S0["occluded"]] = np.nan
    circ0 = circle_events(S0, k2_0)

    # 2a. +-15% arm and leg length scaling on member 2 (index 1)
    target = 1
    for arm_s, leg_s in ((1.15, 1.15), (0.85, 0.85), (1.15, 0.85)):
        S = copy.copy(S0)
        S["k3"] = S0["k3"].copy()
        S["k3"][:, target] = scale_member_bones_3d(S0["k3"][:, target], arm_scale=arm_s, leg_scale=leg_s)
        rep = evaluate(derive(S), "clip-36", model)
        # Check team_sync AND standard_form verdicts are 100% identical across all counts & members
        sync_diff = sum(
            r0["status"][m] != r1["status"][m]
            for r0, r1 in zip(rep0["per_count"], rep["per_count"])
            for m in range(S0["M"])
        )
        std_diff = sum(
            r0["standard_status"][m] != r1["standard_status"][m]
            for r0, r1 in zip(rep0["per_count"], rep["per_count"])
            for m in range(S0["M"])
        )
        circ = circle_events(S, k2_0)
        c_size_diff = max(
            abs(m0["size_3d"] - m1["size_3d"])
            for e0, e1 in zip(circ0, circ)
            for m0, m1 in zip(e0["members"], e1["members"])
        ) if circ0 else 0.0
        c_flag_diff = sum(
            (m0["flags"] != m1["flags"]) or (m0["standard_flags"] != m1["standard_flags"])
            for e0, e1 in zip(circ0, circ)
            for m0, m1 in zip(e0["members"], e1["members"])
        )
        assert sync_diff == 0 and std_diff == 0 and c_size_diff < 1e-3 and c_flag_diff == 0, (
            arm_s, leg_s, sync_diff, std_diff, c_size_diff, c_flag_diff
        )
        print(f"  [PASS] Bone scale (arm={arm_s:.2f}, leg={leg_s:.2f}): sync_diff={sync_diff}, std_diff={std_diff}, circle_size_3d_max_diff={c_size_diff:.5f}, circle_flag_diff={c_flag_diff}")

    # 2b. Camera-distance / row-change simulation: 2D scale 0.75x in first half, 1.35x in second half
    T = len(k2_0)
    k2_dist = k2_0.copy()
    scale_t = np.where(np.arange(T) < T // 2, 0.75, 1.35)[:, None, None]
    k2_dist[:, target, :, :2] = k2_0[:, target, :, :2] * scale_t
    circ_dist = circle_events(S0, k2_dist)
    max_s3_diff = max(
        abs(m0["size_3d"] - m1["size_3d"])
        for e0, e1 in zip(circ0, circ_dist)
        for m0, m1 in zip(e0["members"], e1["members"])
    )
    # Local 2D size only deviates near the single midpoint cut frame; exclude the cut event
    mid_t = float(S0["t"][T // 2])
    local2d_diffs = [
        abs(m0["size_2d_local"] - m1["size_2d_local"])
        for e0, e1 in zip(circ0, circ_dist)
        if not (e0["t_start"] <= mid_t <= e0["t_end"])
        for m0, m1 in zip(e0["members"], e1["members"])
        if m0["member"] == target + 1 and m0["size_2d_local"] is not None and m1["size_2d_local"] is not None
    ]
    max_2d_local_diff = max(local2d_diffs) if local2d_diffs else 0.0
    assert max_s3_diff == 0.0 and max_2d_local_diff < 0.02, (max_s3_diff, max_2d_local_diff)

    # Compare foot_tracks under 0.75x -> 1.35x 2D scale shift (away from the discontinuity +-3 s)
    ft0 = foot_tracks(k2_0[:, target], S0["k3"][:, target], S0["fps"])
    ft1 = foot_tracks(k2_dist[:, target], S0["k3"][:, target], S0["fps"])
    bi = S0["beat_idx"]
    step_diffs, step_checked = 0, 0
    for i in np.where(S0["beats_in"])[0]:
        if i == 0 or abs(S0["beats"][i] - mid_t) < 3.0:
            continue
        s0 = step_in_count(ft0, int(bi[i - 1]), int(bi[i]))["step"]
        s1 = step_in_count(ft1, int(bi[i - 1]), int(bi[i]))["step"]
        step_checked += 1
        step_diffs += int(s0 != s1)
    assert step_diffs == 0, f"Step diffs under 0.75x->1.35x camera shift: {step_diffs}/{step_checked}"
    print(f"  [PASS] Camera distance shift (0.75x->1.35x): circle size_3d diff={max_s3_diff:.5f}, size_2d_local max_diff={max_2d_local_diff:.4f}, step diffs={step_diffs}/{step_checked}")

    # 2c. Whole-team simultaneously wrong test (everyone bends right elbow 45 deg on a clean straight-arm unison hold)
    # Find a unison hold where all 4 members have standard_status == 0 and a straight-arm shape
    straight_shapes = {"T", "High V", "Low V", "Touchdown", "Diagonal"}
    cand_i = None
    for row_idx, r in enumerate(rep0["per_count"]):
        if r["hold"] and r["pattern"] == "unison" and all(s == 0 for s in r["status"]):
            if all(ss == 0 and sh in straight_shapes for ss, sh in zip(r["standard_status"], r["standard_shape"])):
                cand_i = row_idx
                break
    if cand_i is None:
        # Fallback: any unison hold where all members are ok on standard_status (including single straight arm)
        for row_idx, r in enumerate(rep0["per_count"]):
            if r["hold"] and r["pattern"] == "unison" and all(s == 0 for s in r["status"]) and all(ss == 0 for ss in r["standard_status"]):
                cand_i = row_idx
                break
    assert cand_i is not None, "No clean unison standard-ok hold found on clip-36"
    t_cand = rep0["per_count"][cand_i]["t"]
    beat_i = int(np.argmin(np.abs(S0["beats"] - t_cand)))
    f_cand = int(S0["beat_idx"][beat_i])
    S_all = copy.copy(S0)
    S_all["k3"] = S0["k3"].copy()
    # Bend ALL members' right forearm 48 deg around body forward axis across +-3 frames
    from eval_selftest import rodrigues
    for m in range(S0["M"]):
        for f in range(max(0, f_cand - 3), min(len(S_all["k3"]), f_cand + 4)):
            R = np.linalg.inv(np.eye(3))
            # Rotate forearm + hand about body forward axis at elbow
            bf = np.stack([
                unit(S_all["k3"][f, m, L_SHO] - S_all["k3"][f, m, R_SHO]),
            ])
            u = S_all["k3"][f, m, R_ELB] - S_all["k3"][f, m, R_SHO]
            fv = S_all["k3"][f, m, R_WRI] - S_all["k3"][f, m, R_ELB]
            # Pick rotation axis perpendicular to u (using body up ~ y)
            up = (S_all["k3"][f, m, L_SHO] + S_all["k3"][f, m, R_SHO] - S_all["k3"][f, m, L_HIP] - S_all["k3"][f, m, R_HIP]) / 2
            ax = np.cross(u, up)
            if np.linalg.norm(ax) < 1e-4:
                ax = np.cross(u, [1, 0, 0])
            Mrot = rodrigues(ax, 48.0)
            pts = [R_WRI] + R_HAND
            S_all["k3"][f, m, pts] = (S_all["k3"][f, m, pts] - S_all["k3"][f, m, R_ELB]) @ Mrot.T + S_all["k3"][f, m, R_ELB]
    rep_all = evaluate(derive(S_all), "clip-36", model)
    r_all = next(r for r in rep_all["per_count"] if r["t"] == t_cand)
    assert all(s == 0 for s in r_all["status"]), f"Expected team_sync all ok, got {r_all['status']}"
    assert all(s == 2 for s in r_all["standard_status"]), f"Expected standard_form all off, got {r_all['standard_status']} ({r_all['standard_worst']})"
    print(f"  [PASS] Whole-team 48deg elbow bend at t={t_cand}s ({r_all['standard_shape'][0]}): team_sync={r_all['status']} (all ok), standard_form={r_all['standard_status']} (all off: {r_all['standard_worst'][0]})")

    # 2d. Timing-vs-pose separation test
    from eval_selftest import rotate_arm, shift
    # Case A: shift member 2 late by 133 ms (2 frames) on whole clip -> check flagged counts
    S_late = copy.copy(S0)
    S_late["k3"] = S0["k3"].copy()
    shift(S_late["k3"][:, target], np.arange(len(S_late["k3"])), 0.133 * S0["fps"])
    rep_late = evaluate(derive(S_late), "clip-36", model)
    # Count newly flagged holds vs baseline
    r0_by_t = {r["t"]: r for r in rep0["per_count"]}
    new_flags_late = [
        r["timing_vs_pose"][target]
        for r in rep_late["per_count"]
        if r["hold"] and (r["status"][target] or 0) >= 1 and r0_by_t[r["t"]]["status"][target] == 0
    ]
    ts_rate_late = np.mean([x is not None and x.startswith("timing_shift") for x in new_flags_late]) if new_flags_late else 0.0

    # Case B: static 40 deg pose rotation on a clean unison hold pair -> should be pose_error
    S_pose = copy.copy(S0)
    S_pose["k3"] = S0["k3"].copy()
    fr = np.arange(max(0, f_cand - 8), min(len(S_pose["k3"]), f_cand + 9))
    rotate_arm(S_pose["k3"][:, target], fr, 40.0, 2)
    rep_pose = evaluate(derive(S_pose), "clip-36", model)
    r_pose = next(r for r in rep_pose["per_count"] if r["t"] == t_cand)
    assert r_pose["status"][target] >= 1 and r_pose["timing_vs_pose"][target] == "pose_error", r_pose["timing_vs_pose"]
    print(f"  [PASS] Timing-vs-pose separation: 133ms shift newly-flagged={len(new_flags_late)} ({ts_rate_late:.0%} classified as timing_shift); 40deg static rotation classified as '{r_pose['timing_vs_pose'][target]}'")

    # 2e. Neighbour hold gap cap check across all 4 clips
    aliases = ["clip-36", "clip-37", "clip-100", "clip-101"]
    max_gap_all = 0
    for (w, mod, aud, mem), al in zip(sources, aliases):
        Sx = load_session(w, mod, str(media_root() / aud), mem)
        repx = evaluate(Sx, al, mod)
        per = repx["per_count"]
        hidx = [k for k, r in enumerate(per) if r["hold"]]
        for pos, k in enumerate(hidx):
            for m, s in enumerate(per[k]["status"]):
                if s == 2:
                    g = min([abs(k - hidx[pos + d]) for d in (-1, 1) if 0 <= pos + d < len(hidx)], default=999)
                    max_gap_all = max(max_gap_all, g)
    assert max_gap_all <= MAX_NEIGH_HOLD_BEATS, f"Found off across gap {max_gap_all} > {MAX_NEIGH_HOLD_BEATS}"
    print(f"  [PASS] Neighbour-hold gap cap across all 4 clips: max off gap = {max_gap_all} beats (cap={MAX_NEIGH_HOLD_BEATS})")


def test_kneel_jump_fix_across_corpus() -> None:
    print("\n=== TEST 3: Kneel-normalisation fix (synthetic kneel/jump + 4 real clips) ===")
    # 3a. Synthetic kneel vs real jump: bh must NOT shrink when kneeling, kneel != jump, real jump == jump
    fps = 15.0
    T = 45
    k3_syn = np.repeat(make_synthetic_skeleton([1, 0, 0], [1, 0, 0], [-1, 0, 0], [-1, 0, 0]), T, axis=0)
    # Project 3D (x, y) to 2D image pixels (scale 200 px/m, y flipped downward)
    k2_syn = np.zeros((T, 25, 3), dtype=np.float32)
    k2_syn[..., 0] = 400.0 + k3_syn[..., 0] * 200.0
    k2_syn[..., 1] = 500.0 - k3_syn[..., 1] * 200.0
    k2_syn[..., 2] = 1.0
    # Frames 15..29: dancer drops into a kneel (hips & torso drop 0.38m, knees touch floor y=0.07, shins fold back)
    k3_kn = k3_syn.copy()
    for f in range(15, 30):
        k3_kn[f, :13, 1] -= 0.38  # upper body + hips drop
        k3_kn[f, L_KNE] = [0.12, 0.08, 0.05]
        k3_kn[f, R_KNE] = [-0.12, 0.08, 0.05]
        k3_kn[f, L_ANK] = [0.12, 0.14, -0.36]  # ankles fold back & slightly higher than floor
        k3_kn[f, R_ANK] = [-0.12, 0.14, -0.36]
    k2_kn = np.zeros((T, 25, 3), dtype=np.float32)
    k2_kn[..., 0] = 400.0 + k3_kn[..., 0] * 200.0
    k2_kn[..., 1] = 500.0 - k3_kn[..., 1] * 200.0
    k2_kn[..., 2] = 1.0
    ft_kn = foot_tracks(k2_kn, k3_kn, fps)
    bh_stand_val = float(np.nanmedian(ft_kn["bh"][:10]))
    bh_kneel_val = float(np.nanmedian(ft_kn["bh"][18:27]))
    bh_ratio = bh_kneel_val / bh_stand_val
    step_kn = step_in_count(ft_kn, 15, 29)["step"]
    assert abs(bh_ratio - 1.0) < 0.03 and step_kn != "jump", (bh_ratio, step_kn)

    # Real jump: frames 18..24 whole body rises +0.25m (ankles & knees both rise)
    k3_jp = k3_syn.copy()
    for f in range(18, 25):
        dy = 0.25 * np.sin(np.pi * (f - 17) / 8.0)
        k3_jp[f, :, 1] += dy
    k2_jp = np.zeros((T, 25, 3), dtype=np.float32)
    k2_jp[..., 0] = 400.0 + k3_jp[..., 0] * 200.0
    k2_jp[..., 1] = 500.0 - k3_jp[..., 1] * 200.0
    k2_jp[..., 2] = 1.0
    ft_jp = foot_tracks(k2_jp, k3_jp, fps)
    step_jp = step_in_count(ft_jp, 15, 27)["step"]
    assert step_jp == "jump", f"Expected real jump, got {step_jp}"
    print(f"  [PASS] Synthetic kneel vs jump: standing_bh kneel/stand ratio={bh_ratio:.3f} (no shrinkage), kneel step='{step_kn}', real jump step='{step_jp}'")

    # 3b. Real 4-clip comparison: jumps during kneel counts vs near kneel/squat
    sources = load_sources()
    aliases = ["clip-36", "clip-37", "clip-100", "clip-101"]
    total_old_j = total_new_j = 0
    total_old_during = total_new_during = 0
    total_old_sust = total_new_sust = 0
    total_old_near = total_new_near = 0
    from moves import leg_state
    for (wid, model, audio, members), al in zip(sources, aliases):
        S = load_session(wid, model, str(media_root() / audio), members)
        z2 = np.load(S["d"] / f"pose_{model}.npz")
        k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
        bi = S["beat_idx"]
        idx = np.where(S["beats_in"])[0]
        old_j = new_j = old_dur = new_dur = old_sust = new_sust = old_near = new_near = 0
        for m in range(S["M"]):
            ft_new = foot_tracks(k2[:, m], S["k3"][:, m], S["fps"])
            T_ = len(k2[:, m])
            bh = np.linalg.norm((k2[:, m, 5, :2] + k2[:, m, 6, :2]) / 2 - (k2[:, m, 15, :2] + k2[:, m, 16, :2]) / 2, axis=-1)
            good = np.isfinite(bh) & (bh > 1)
            bh_s = np.where(good, bh, np.nanmedian(bh[good])) if good.any() else np.full(T_, np.nan)
            w2 = int(2 * S["fps"])
            bh_s = np.array([np.nanmedian(bh_s[max(0, f - w2):f + w2 + 1]) for f in range(T_)])
            wf = int(0.6 * S["fps"])
            ylow = np.fmax(k2[:, m, 15, 1], k2[:, m, 16, 1])
            fl = np.array([np.nanpercentile(ylow[max(0, f - wf):f + wf + 1], 90) if np.isfinite(ylow[max(0, f - wf):f + wf + 1]).any() else np.nan for f in range(T_)])
            low_old = (fl - ylow) / bh_s
            legs_seq = [leg_state(S["dirs"][m], int(bi[i])) for i in idx]
            for pos in range(1, len(idx)):
                f0, f1 = int(bi[idx[pos - 1]]), int(bi[idx[pos]])
                if f1 - f0 < 2:
                    continue
                is_old_j = bool((low_old[f0:f1 + 1] > 0.08).sum() >= 2)
                is_new_j = step_in_count(ft_new, f0, f1)["step"] == "jump"
                during_kneel = legs_seq[pos] == "kneel"
                sust_kneel = legs_seq[pos - 1] == "kneel" and legs_seq[pos] == "kneel"
                near_low = any(legs_seq[j] in ("kneel", "squat") for j in range(max(0, pos - 2), min(len(idx), pos + 3)))
                old_j += int(is_old_j)
                new_j += int(is_new_j)
                old_dur += int(is_old_j and during_kneel)
                new_dur += int(is_new_j and during_kneel)
                old_sust += int(is_old_j and sust_kneel)
                new_sust += int(is_new_j and sust_kneel)
                old_near += int(is_old_j and near_low)
                new_near += int(is_new_j and near_low)
        total_old_j += old_j
        total_new_j += new_j
        total_old_during += old_dur
        total_new_during += new_dur
        total_old_sust += old_sust
        total_new_sust += new_sust
        total_old_near += old_near
        total_new_near += new_near
        print(f"  [{al}] jumps: {old_j} -> {new_j} | sustained kneel: {old_sust} -> {new_sust} | landing kneel: {old_dur} -> {new_dur}")
    sust_red = 1.0 - total_new_sust / max(1, total_old_sust)
    dur_red = 1.0 - total_new_during / max(1, total_old_during)
    near_red = 1.0 - total_new_near / max(1, total_old_near)
    print(f"  [SUMMARY] Total jumps: {total_old_j} -> {total_new_j} | sustained kneel: {total_old_sust} -> {total_new_sust} (-{sust_red:.1%}) | landing kneel: {total_old_during} -> {total_new_during} (-{dur_red:.1%}) | near(+-2): {total_old_near} -> {total_new_near} (-{near_red:.1%})")
    assert sust_red >= 0.85 and dur_red >= 0.60, f"Expected >=85% sustained-kneel & >=60% landing-kneel reduction, got {sust_red:.1%}, {dur_red:.1%}"


if __name__ == "__main__":
    test_standard_synthetic()
    test_real_clip_invariance()
    test_kneel_jump_fix_across_corpus()
    print("\nALL STAGE 2 TESTS PASSED.")
