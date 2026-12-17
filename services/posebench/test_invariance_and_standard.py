"""Regression tests verifying evaluator invariance and standard-form rules (Stage 2).

Why this exists:
  Guards against silent regressions in proportion/camera invariance, kneel-height stability,
  standard-form vs team-sync separation, and timing-vs-pose diagnostics on both synthetic skeletons
  and real pilot clips.

Checks covered:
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
import itertools
import json
import tempfile
from pathlib import Path

import numpy as np

from canon_eval import (
    LOOK_ALIKE,
    UNSURE_TAU,
    canon_cache_matches_roles,
    canon_cache_matches_trim,
    canon_cache_matches_version,
    has_current_legs,
    is_structural_diff,
    is_unsure_arm,
    load_canon_doc,
    relation,
)
from canon_eval import evaluate as evaluate_canon
from cheer_canon import CANON_VERSION, MISSING_SPOT_LL, TRANSIT, TRANSIT_LL, VOCAB, arm_evidence, decode_member, emissions
from clips import line_symmetry_slots, load_role_exempt, media_root
from formation_check import bar_symmetry_slots
from formation_check import evaluate_bar as evaluate_formation_bar
from leg_eval import (
    LEG_UNKNOWN,
    LEG_VERSION,
    apply_level_parts,
    classify_count_leg,
    decode_member_legs,
    frame_leg_state,
    grade_leg,
    leg_references,
    leg_signals,
    mirror_leg,
    resolve_count_fi,
)
from motion_units import foot_tracks, step_in_count
from moves import load_sources
from pilot_eval import (
    L_ANK,
    L_ELB,
    L_HIP,
    L_KNE,
    L_SHO,
    L_WRI,
    MAX_NEIGH_HOLD_BEATS,
    R_ANK,
    R_ELB,
    R_HIP,
    R_KNE,
    R_SHO,
    R_WRI,
    derive,
    evaluate,
    load_session,
    members_from_tracks,
    segment_dirs,
    unit,
)
from sheet_export import map_relation
from standard_form import grade_circle_standard, grade_hold_standard, grade_step_standard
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
    l_u, l_f, r_u, r_f = (unit(np.asarray(v, float)) for v in (l_u, l_f, r_u, r_f))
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
            # Keep elbow clearly bent (~65 deg) by holding upper arm almost still while forearm sweeps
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

    # 1f. Conservative coarse leg grading, mirror-part L/R flip, tuck jump vs kneel, weak 2D/3D, and level parts
    assert grade_leg("stand", 0.9, "stand") == "match"
    assert grade_leg("stand", 0.9, "heel kick R") == "match"  # heels are lenient
    assert grade_leg("heel kick L", 0.9, "stand") == "match"  # heels are lenient
    assert grade_leg("heel kick L", 0.9, "heel kick R") == "off"  # opposite foot in unison
    assert grade_leg("stand", 0.9, "kneel") == "off"
    assert grade_leg("kneel", 0.9, "stand") == "off"
    assert grade_leg("squat", 0.9, "stand") == "none"  # shallow crouch ambiguity stays unjudged
    assert grade_leg("lunge", 0.9, "stand") == "none"
    assert grade_leg("squat", 0.9, "heel kick L") == "none"
    assert grade_leg("moving", 0.3, "kneel") == "none"
    assert grade_leg("unknown", 0.0, "kneel") == "none"
    assert grade_leg("stand", 0.4, "kneel") == "none"  # low confidence
    assert mirror_leg("heel kick R") == "heel kick L" and mirror_leg("kneel") == "kneel"
    # Mirror part fallback when Part 2 lacks voters
    mir_members = {
        "1": [{"bar": 1, "leg": "heel kick R", "leg_conf": 0.9}],
        "2": [{"bar": 1, "leg": "heel kick R", "leg_conf": 0.9}],
        "3": [{"bar": 1, "leg": "heel kick L", "leg_conf": 0.9}],
        "4": [{"bar": 1, "leg": "unknown", "leg_conf": 0.0}],
    }
    mir_parts = {1: {"parts": [["1", "2"], ["3", "4"]], "relations": [{"kind": "mirror", "share": 0.9}]}}
    mir_refs = leg_references(mir_members, mir_parts, [False])
    assert mir_refs["1"][0] == "heel kick R" and mir_refs["3"][0] == "heel kick L" and mir_refs["4"][0] == "heel kick L"
    # Entrance/exit excluded mask produces no leg reference
    excl_refs = leg_references(mir_members, mir_parts, [True])
    assert all(excl_refs[m][0] is None for m in mir_members)

    # Intentional level-part rule: centre member (odd N) and mirror pair (1/N, 2/N-1), 2+ consecutive counts
    # with matching arms -> "level"; 1-count diff, arms off, or opposite heel kick stay "off"; roleExempt -> "none".
    mids_5 = ["1", "2", "3", "4", "5"]
    # 5 counts:
    # c0..c1: centre m3 holds kneel while team stands/kicks with matching arms -> level
    # c2: centre m3 holds kneel with arms off -> stays off
    # c3..c4: mirror pair m2 & m4 both kneel while team stands/kicks with matching arms -> level
    # c0: m1 opposite heel kick (R vs L) -> stays off (not a level part)
    lvl_grades = {
        "1": ["off", "match", "match", "match", "match"],
        "2": ["match", "match", "match", "off", "off"],
        "3": ["off", "off", "off", "match", "match"],
        "4": ["match", "match", "match", "off", "off"],
        "5": ["match", "match", "match", "match", "match"],
    }
    lvl_legs = {
        "1": ["heel kick R", "stand", "stand", "stand", "heel kick R"],
        "2": ["heel kick L", "stand", "stand", "kneel", "kneel"],
        "3": ["kneel", "kneel", "kneel", "stand", "heel kick R"],
        "4": ["heel kick L", "stand", "stand", "kneel", "kneel"],
        "5": ["heel kick L", "stand", "stand", "stand", "heel kick R"],
    }
    lvl_refs = {m: ["heel kick L", "stand", "stand", "stand", "heel kick R"] for m in mids_5}
    lvl_arm = {
        "1": [True, True, True, True, True],
        "2": [True, True, True, True, True],
        "3": [True, True, False, True, True],
        "4": [True, True, True, True, True],
        "5": [True, True, True, True, True],
    }
    adj = apply_level_parts(mids_5, lvl_grades, lvl_legs, lvl_refs, lvl_arm)
    assert adj["3"] == ["level", "level", "off", "match", "match"], adj["3"]
    assert adj["2"] == ["match", "match", "match", "level", "level"], adj["2"]
    assert adj["4"] == ["match", "match", "match", "level", "level"], adj["4"]
    assert adj["1"][0] == "off", adj["1"]
    adj_ex = apply_level_parts(mids_5, lvl_grades, lvl_legs, lvl_refs, lvl_arm, role_exempt={"1"})
    assert adj_ex["1"] == ["none"] * 5, adj_ex["1"]
    # H1: exempt member "1" at the line edge leaves graded ["2","3","4","5"] -> no centre, pairs (2,5) and (3,4).
    # Member "3" must NOT be treated as centre when "1" is exempt!
    assert adj_ex["3"][:2] == ["off", "off"], adj_ex["3"]
    assert line_symmetry_slots(mids_5, role_exempt={"1"}) == (None, [("2", "5"), ("3", "4")])
    assert line_symmetry_slots(["1", "2", "3", "4", "5", "6"], role_exempt={"1"}) == ("4", [("2", "6"), ("3", "5")])
    # Edge-exempt graded mirror pair (2, 5) holding kneel together for 2 counts -> promoted to "level"
    edge_grades = {m: ["match", "match"] for m in mids_5}
    edge_grades["2"] = ["off", "off"]
    edge_grades["5"] = ["off", "off"]
    edge_legs = {m: ["stand", "stand"] for m in mids_5}
    edge_legs["2"] = ["kneel", "kneel"]
    edge_legs["5"] = ["kneel", "kneel"]
    edge_refs = {m: ["stand", "stand"] for m in mids_5}
    edge_arm = {m: [True, True] for m in mids_5}
    adj_edge_pair = apply_level_parts(mids_5, edge_grades, edge_legs, edge_refs, edge_arm, role_exempt={"1"})
    assert adj_edge_pair["2"] == ["level", "level"] and adj_edge_pair["5"] == ["level", "level"], adj_edge_pair
    # M1: bar_slots from formation_check shared with apply_level_parts
    form_slots = bar_symmetry_slots({
        "bars": [{"bar": 1, "verdict": "symmetric", "centers": [], "pairs": [{"left": 2, "right": 5}, {"left": 3, "right": 4}]}]
    })
    adj_shared = apply_level_parts(
        mids_5, edge_grades, edge_legs, edge_refs, edge_arm, role_exempt={"1"}, bar_slots=form_slots, count_bars=[1, 1]
    )
    assert adj_shared["2"] == ["level", "level"] and adj_shared["5"] == ["level", "level"], adj_shared
    adj_ctr = apply_level_parts(mids_5, lvl_grades, lvl_legs, lvl_refs, lvl_arm, role_exempt={"3"})
    assert adj_ctr["3"] == ["none"] * 5 and adj_ctr["2"][3:] == ["level", "level"] and adj_ctr["4"][3:] == ["level", "level"]

    # Synthetic tuck jump vs real kneel vs one-foot step vs weak RTMW confidence
    fps_s = 15.0
    t_len = 45
    base_k3 = np.repeat(make_synthetic_skeleton([1, 0, 0], [1, 0, 0], [-1, 0, 0], [-1, 0, 0]), t_len, axis=0)

    def _proj(k3_arr: np.ndarray, sc: float = 1.0) -> np.ndarray:
        k2_a = np.zeros((len(k3_arr), 25, 3), dtype=np.float32)
        k2_a[..., 0] = 400.0 + k3_arr[..., 0] * 200.0
        k2_a[..., 1] = 500.0 - k3_arr[..., 1] * 200.0
        k2_a[..., 2] = sc
        return k2_a

    def _mock_session(k3_arr: np.ndarray) -> dict:
        return {
            "t": np.arange(len(k3_arr), dtype=float) / fps_s,
            "fps": fps_s,
            "occluded": np.zeros((len(k3_arr), 1), dtype=bool),
            "hidden": np.zeros((len(k3_arr), 1, 25), dtype=bool),
            "dirs": [segment_dirs(k3_arr)],
        }

    # (a) Tuck jump (frames 20..26): whole body rises +0.35m AND both knees fold back in mid-air -> "jump", NOT "kneel"
    k3_tj = base_k3.copy()
    for f in range(20, 27):
        dy = 0.35 * np.sin(np.pi * (f - 19) / 8.0)
        k3_tj[f, :13, 1] += dy
        k3_tj[f, L_KNE] = k3_tj[f, L_HIP] + [0.0, -0.35, 0.20]
        k3_tj[f, R_KNE] = k3_tj[f, R_HIP] + [0.0, -0.35, 0.20]
        k3_tj[f, L_ANK] = k3_tj[f, L_KNE] + [0.0, 0.05, -0.40]
        k3_tj[f, R_ANK] = k3_tj[f, R_KNE] + [0.0, 0.05, -0.40]
    k2_tj = _proj(k3_tj)
    sig_tj = leg_signals(k2_tj, k3_tj, fps_s, k2m_rtmw=k2_tj)
    res_tj = classify_count_leg(_mock_session(k3_tj), k2_tj, sig_tj["ft"], 0, 27, 15, 720.0, signals=sig_tj)
    assert res_tj["leg"] == "jump", f"Expected tuck jump -> 'jump', got {res_tj}"
    assert frame_leg_state(segment_dirs(k3_tj), k2_tj, sig_tj["bh"], 23, signals=sig_tj)[0] != "kneel"

    # (b) Step / lunge (one foot lifted, other planted, pelvis stays at standing height) -> NOT "jump"
    k3_st = base_k3.copy()
    for f in range(20, 26):
        k3_st[f, L_ANK, 1] += 0.35  # left foot lifts high, right foot stays on floor, hips stay flat
        k3_st[f, L_KNE, 1] += 0.15
    k2_st = _proj(k3_st)
    sig_st = leg_signals(k2_st, k3_st, fps_s, k2m_rtmw=k2_st)
    res_st = classify_count_leg(_mock_session(k3_st), k2_st, sig_st["ft"], 0, 27, 15, 720.0, signals=sig_st)
    assert res_st["leg"] != "jump", f"Step/lunge must not classify as jump, got {res_st}"

    # (c) Weak RTMW-x leg confidence -> LEG_UNKNOWN (unjudged)
    k2_weak = _proj(base_k3, sc=0.40)
    sig_weak = leg_signals(_proj(base_k3), base_k3, fps_s, k2m_rtmw=k2_weak)
    assert frame_leg_state(segment_dirs(base_k3), _proj(base_k3), sig_weak["bh"], 20, signals=sig_weak)[0] == LEG_UNKNOWN

    # (d) Cache validation (LEG_VERSION + active_range) and old caches missing both `fi` and `leg_v`
    mock_s = _mock_session(base_k3)
    mock_s["k3"] = base_k3[:, None, :, :]
    mock_s["active_range"] = (0, t_len)
    recs_with_fi = [
        {"t": round(15 / fps_s, 3), "bar": 1, "count": 1, "fi": 15, "L": "T side", "R": "T side"},
        {"t": round(25 / fps_s, 3), "bar": 1, "count": 2, "fi": 25, "L": "T side", "R": "T side"},
    ]
    recs_no_fi = [{k: v for k, v in r.items() if k != "fi"} for r in recs_with_fi]
    assert resolve_count_fi(mock_s, recs_no_fi[0]) == 15 and resolve_count_fi(mock_s, recs_no_fi[1]) == 25
    legs_fi = decode_member_legs(mock_s, 0, recs_with_fi, k2=_proj(base_k3)[:, None, :, :], height=720.0, k2_rtmw=_proj(base_k3)[:, None, :, :])
    legs_no_fi = decode_member_legs(mock_s, 0, recs_no_fi, k2=_proj(base_k3)[:, None, :, :], height=720.0, k2_rtmw=_proj(base_k3)[:, None, :, :])
    assert legs_no_fi == legs_fi and all(lg["leg_v"] == LEG_VERSION for lg in legs_no_fi), (legs_no_fi, legs_fi)

    stale_doc = {
        "window": "syn",
        "trim": {"active_range": [0, t_len]},
        "members": {"1": [{**r, "leg": "stand", "leg_conf": 0.9, "leg_low_peak": 0.0, "leg_v": LEG_VERSION - 1} for r in recs_no_fi]},
    }
    assert not has_current_legs(stale_doc["members"])
    assert "leg_summary" not in evaluate_canon(stale_doc, 1)["1"]
    assert canon_cache_matches_trim(stale_doc, mock_s)
    trimmed_s = {**mock_s, "active_range": (10, t_len)}
    assert not canon_cache_matches_trim(stale_doc, trimmed_s)
    assert canon_cache_matches_roles(stale_doc, set())
    assert not canon_cache_matches_roles(stale_doc, {"3"})
    assert canon_cache_matches_roles({**stale_doc, "role_exempt": ["3"]}, {"3"})
    assert not canon_cache_matches_roles({**stale_doc, "role_exempt": ["3"]}, {"3", "5"})

    # (e) Role-exempt (roles.json): excluded from parts, arm/leg majority, ref choice, formation pairs, and grades;
    # malformed/empty roles.json warns and returns empty set; legacy IDs ("m3"/"03") normalise cleanly.
    import warnings

    with tempfile.TemporaryDirectory() as td:
        rf_empty = Path(td) / "empty_roles.json"
        rf_empty.write_text("   \n", encoding="utf-8")
        with warnings.catch_warnings(record=True) as w_empty:
            warnings.simplefilter("always")
            assert load_role_exempt("syn_w", roles_file=rf_empty) == set()
            assert any("empty" in str(x.message) for x in w_empty)

        rf_bad = Path(td) / "bad_roles.json"
        rf_bad.write_text("{not valid json", encoding="utf-8")
        with warnings.catch_warnings(record=True) as w_bad:
            warnings.simplefilter("always")
            assert load_role_exempt("syn_w", roles_file=rf_bad) == set()
            assert any("malformed" in str(x.message) for x in w_bad)

        rf_legacy = Path(td) / "legacy_roles.json"
        rf_legacy.write_text(json.dumps({"syn_w": {"roleExempt": ["m3", "04", "M05", "bad", 0, True]}}), encoding="utf-8")
        with warnings.catch_warnings(record=True) as w_leg:
            warnings.simplefilter("always")
            assert load_role_exempt("syn_w", roles_file=rf_legacy) == {"3", "4", "5"}
            assert len(w_leg) >= 4

        rf = Path(td) / "roles.json"
        rf.write_text(json.dumps({"syn_w": {"roleExempt": ["3"], "why": "different role"}}), encoding="utf-8")
        assert load_role_exempt("syn_w", roles_file=rf) == {"3"}
        assert load_role_exempt("other_w", roles_file=rf) == set()
        # Synthetic 5-member bar: 1,2,4,5 do T side / stand; exempt member 3 does up / kneel (and ref_member=3 must be ignored)
        def _syn_counts(left: str, right: str, leg: str) -> list[dict]:
            return [
                {
                    "t": k * 0.5,
                    "bar": 1,
                    "count": k + 1,
                    "L": left,
                    "R": right,
                    "leg": leg,
                    "leg_conf": 0.95,
                    "leg_low_peak": 0.0,
                    "leg_v": LEG_VERSION,
                }
                for k in range(8)
            ]

        syn_doc = {
            "window": "syn_w",
            "members": {
                "1": _syn_counts("T side", "T side", "stand"),
                "2": _syn_counts("T side", "T side", "stand"),
                "3": _syn_counts("up", "up", "kneel"),
                "4": _syn_counts("T side", "T side", "stand"),
                "5": _syn_counts("T side", "T side", "stand"),
            },
        }
        ev = evaluate_canon(syn_doc, 3, roles_file=rf)
        assert ev["3"]["role_exempt"] is True and ev["3"]["judged_arm_counts"] == 0 and ev["3"]["leg_summary"]["judged"] == 0
        assert all(r["L"] is None and r["R"] is None and r["leg"] == "kneel" and r["ref_leg"] is None and r["leg_grade"] == "none" for r in ev["3"]["per_count"])
        assert all(ev[m]["match"] == 1.0 and ev[m]["leg_summary"]["off"] == 0 for m in ("1", "2", "4", "5"))
        assert ev.get("_role_exempt") == ["3"]
        # Formation symmetry: exempt member 3 stands off-centre at x=+0.8m; 1,2,4,5 are symmetric -> verdict stays symmetric, 3 still in rows
        xy_f = np.zeros((16, 5, 2), dtype=np.float64)
        coords = [(-2.0, 0.0), (-1.0, 0.0), (0.8, -0.8), (1.0, 0.0), (2.0, 0.0)]
        for mi, (cx, cy) in enumerate(coords):
            xy_f[:, mi, 0] = cx
            xy_f[:, mi, 1] = cy
        t_f = np.arange(16, dtype=float) / 15.0
        noise_f = {"std_x_p50_m": 0.05, "std_y_p50_m": 0.05, "tol_x_m": 0.35, "tol_y_m": 0.45, "tol_center_x_m": 0.25}
        f_rep = evaluate_formation_bar(1, list(range(16)), xy_f, t_f, noise_f, exempt_ids={3})
        assert f_rep["verdict"] == "symmetric" and f_rep["worst_offender"] is None, f_rep
        row_ids = [m["id"] for row in f_rep["rows"] for m in row["members"]]
        assert 3 in row_ids, row_ids
        pair_ids = {m for p in f_rep["pairs"] for m in (p["left"], p["right"])}
        assert 3 not in pair_ids, pair_ids

    print("  [PASS] Conservative leg rules, role-exempt isolation (arms/legs/formation), and cache validation")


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

    # Compare foot_tracks, leg_signals, and frame_leg_state under 0.75x -> 1.35x 2D scale shift (away from discontinuity +-3 s)
    sig0 = leg_signals(k2_0[:, target], S0["k3"][:, target], S0["fps"])
    sig1 = leg_signals(k2_dist[:, target], S0["k3"][:, target], S0["fps"])
    ft0, ft1 = sig0["ft"], sig1["ft"]
    bi = S0["beat_idx"]
    step_diffs = leg_diffs = step_checked = 0
    for i in np.where(S0["beats_in"])[0]:
        if i == 0 or abs(S0["beats"][i] - mid_t) < 3.0:
            continue
        f1 = int(bi[i])
        s0 = step_in_count(ft0, int(bi[i - 1]), f1)["step"]
        s1 = step_in_count(ft1, int(bi[i - 1]), f1)["step"]
        l0 = frame_leg_state(S0["dirs"][target], k2_0[:, target], ft0["bh"], f1, signals=sig0)[0]
        l1 = frame_leg_state(S0["dirs"][target], k2_dist[:, target], ft1["bh"], f1, signals=sig1)[0]
        step_checked += 1
        step_diffs += int(s0 != s1)
        leg_diffs += int(l0 != l1)
    assert step_diffs == 0 and leg_diffs == 0, f"Diffs under 0.75x->1.35x shift: step={step_diffs}, leg={leg_diffs}/{step_checked}"
    print(f"  [PASS] Camera distance shift (0.75x->1.35x): circle size_3d diff={max_s3_diff:.5f}, size_2d_local max_diff={max_2d_local_diff:.4f}, step diffs={step_diffs}/{step_checked}, leg diffs={leg_diffs}/{step_checked}")

    # 2c. Whole-team simultaneously wrong test (everyone bends right elbow 45 deg on a clean straight-arm unison hold)
    # Find a unison hold where all 4 members have standard_status == 0 and a straight-arm shape
    straight_shapes = {"T", "High V", "Low V", "Touchdown", "Diagonal"}
    cand_i = None
    for row_idx, r in enumerate(rep0["per_count"]):
        if (
            r["hold"]
            and r["pattern"] == "unison"
            and all(s == 0 for s in r["status"])
            and all(ss == 0 and sh in straight_shapes for ss, sh in zip(r["standard_status"], r["standard_shape"]))
        ):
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
            # Rotate forearm + hand about an axis perpendicular to the upper arm at the elbow
            u = S_all["k3"][f, m, R_ELB] - S_all["k3"][f, m, R_SHO]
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

    # 2f. Old _canon.json cache (no `fi`, no `leg_v`) round-trip through shared load_canon_doc and sheet_export
    from sheet_export import export_sheet, stitch_2d_keypoints

    S_clip = copy.copy(S0)
    S_clip["model"] = model
    k2_clip = stitch_2d_keypoints(S_clip, model)
    tr_clip = json.loads((S_clip["d"] / "tracks.json").read_text(encoding="utf-8"))
    h_clip = float(tr_clip["size"][1])
    fresh_doc, _ = load_canon_doc(wid, S_clip, k2=k2_clip, height=h_clip)
    old_members = {
        m_id: [{k: v for k, v in rec.items() if k not in ("fi", "leg", "leg_conf", "leg_low_peak", "leg_v")} for rec in cs]
        for m_id, cs in fresh_doc["members"].items()
    }
    old_cache = {
        "window": wid,
        "canon_v": CANON_VERSION,
        "trim": {"active_range": list(S_clip.get("active_range", (0, len(S_clip["t"]))))},
        "members": old_members,
    }
    with tempfile.TemporaryDirectory() as td:
        old_path = Path(td) / f"{wid}_canon.json"
        old_path.write_text(json.dumps(old_cache, ensure_ascii=False), encoding="utf-8")
        reloaded_doc, src_kind = load_canon_doc(wid, S_clip, canon_path=old_path, k2=k2_clip, height=h_clip)
        assert src_kind.startswith("cached ("), src_kind
        assert has_current_legs(reloaded_doc["members"])
        for m_id in fresh_doc["members"]:
            assert [r["leg"] for r in reloaded_doc["members"][m_id]] == [r["leg"] for r in fresh_doc["members"][m_id]]
        sh_old, sh_src, _, _ = export_sheet(wid, canon_path=old_path)
        assert sh_src.startswith("cached ("), sh_src
        assert len(sh_old["counts"]) == len(fresh_doc["members"]["1"])
        # Pre-v3 cache without `canon_v` OR with `canon_v` but missing `scores` must invalidate and re-decode
        stale_v_path = Path(td) / f"{wid}_canon_v1.json"
        stale_v_cache = {k: v for k, v in old_cache.items() if k != "canon_v"}
        stale_v_path.write_text(json.dumps(stale_v_cache, ensure_ascii=False), encoding="utf-8")
        assert not canon_cache_matches_version(stale_v_cache)
        no_scores_cache = {
            **old_cache,
            "members": {
                m_id: [{k: v for k, v in rec.items() if k != "scores"} for rec in cs]
                for m_id, cs in old_cache["members"].items()
            },
        }
        assert not canon_cache_matches_version(no_scores_cache)
        v_doc, v_src = load_canon_doc(wid, S_clip, canon_path=stale_v_path, k2=k2_clip, height=h_clip)
        assert v_src == "decoded" and v_doc.get("canon_v") == CANON_VERSION, (v_src, v_doc.get("canon_v"))
        assert any(r.get("scores", {}).get("L") or r.get("scores", {}).get("R") for r in v_doc["members"]["1"])

        # A8(b): sheet_export.export_sheet writes relL/relR=None + summary[id].unsure for the exact same cells canon_eval marks unsure
        from notation import source_row as _src_row

        sh_parity, _, _, _ = export_sheet(wid)
        row_clip = _src_row(wid)
        ev_parity = evaluate_canon(v_doc, row_clip["ref"])
        assert sh_parity.get("canonVersion") == CANON_VERSION
        for m_id in v_doc["members"]:
            if ev_parity[m_id].get("role_exempt"):
                continue
            ev_unsure_cells = set()
            sh_unsure_cells = set()
            for ci_idx, (ev_row, sh_cnt) in enumerate(zip(ev_parity[m_id]["per_count"], sh_parity["counts"], strict=True)):
                if sh_cnt.get("phase") in ("entrance", "exit"):
                    continue
                sh_cell = sh_cnt["cells"][m_id]
                for side in "LR":
                    mine = sh_cell[side]
                    ref_s = sh_cell[f"ref{side}"]
                    if ref_s is None or mine in (None, TRANSIT):
                        continue
                    if ev_row[side] is None:
                        ev_unsure_cells.add((ci_idx, side))
                    if sh_cell[f"rel{side}"] is None:
                        sh_unsure_cells.add((ci_idx, side))
            assert ev_unsure_cells == sh_unsure_cells, (m_id, ev_unsure_cells ^ sh_unsure_cells)
            assert sh_parity["summary"][m_id]["unsure"] == ev_parity[m_id]["unsure_arm_counts"] == len(sh_unsure_cells)

        # M5: overlay_export.load_or_build_sheet rewrites stale sheet.json on disk when canonVersion or roles mismatch
        from overlay_export import load_or_build_sheet

        stale_sheet_dir = Path(td) / "sheet_stale"
        stale_sheet_dir.mkdir()
        stale_sheet = {**sh_parity, "canonVersion": CANON_VERSION - 1}
        (stale_sheet_dir / "sheet.json").write_text(json.dumps(stale_sheet, ensure_ascii=False), encoding="utf-8")
        rebuilt_sheet = load_or_build_sheet(wid, stale_sheet_dir, None)
        assert rebuilt_sheet.get("canonVersion") == CANON_VERSION
        disk_sheet = json.loads((stale_sheet_dir / "sheet.json").read_text(encoding="utf-8"))
        assert disk_sheet.get("canonVersion") == CANON_VERSION
        # Changing roles.json must invalidate the cached _canon.json and exclude that member from sheet summary/grades
        rf_clip = Path(td) / "roles.json"
        rf_clip.write_text(json.dumps({wid: {"roleExempt": ["2"], "why": "test"}}), encoding="utf-8")
        re_doc, re_src = load_canon_doc(wid, S_clip, canon_path=old_path, k2=k2_clip, height=h_clip, roles_file=rf_clip)
        assert re_src == "decoded" and re_doc.get("role_exempt") == ["2"], (re_src, re_doc.get("role_exempt"))
        sh_ex, _, _, _ = export_sheet(wid, canon_path=old_path, roles_file=rf_clip)
        assert {"id": "2", "roleExempt": True} in sh_ex["members"] and "2" not in sh_ex["summary"]
        assert all(
            c["cells"]["2"]["relL"] is None
            and c["cells"]["2"]["relR"] is None
            and c["cells"]["2"]["legGrade"] == "none"
            for c in sh_ex["counts"]
        )
    print("  [PASS] Old _canon.json cache without `fi`/`leg_v` + roles.json cache invalidation")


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


def test_look_alike_is_near() -> None:
    """Camera look-alike pairs grade as near both ways; real differences and part splitting are unchanged."""
    assert relation("over face", "hand beside own ear / back of head") == "near (look-alike)"
    assert relation("hand beside own ear / back of head", "over face") == "near (look-alike)"
    assert relation("up", "front high") == "near (look-alike)"
    assert relation("hand on hip", "low diagonal out") == "near (look-alike)"
    assert relation("up", "up") == "match"
    assert relation("up", "high diagonal out") == "near (one grid step)"
    assert relation("hand on hip", "T side") == "fold instead of straight"
    assert relation("hand on hip", "hand beside own ear / back of head") == "other fold"
    assert is_structural_diff("hand on hip", "low diagonal out")  # still part evidence
    assert not is_structural_diff("over face", "fist at chest")
    for pair in LOOK_ALIKE:  # every pair is two different held shapes of the vocabulary (a typo would never match)
        assert len(pair) == 2 and all(x in VOCAB and x != TRANSIT for x in pair), pair
    assert map_relation("near (look-alike)") == "near" and map_relation("near (one grid step)") == "near"
    assert map_relation("other fold") == "off"
    # a leg slip next to look-alike arms stays a slip (the leniency must not create level parts)
    def mk(al: str, ar: str, leg: str) -> list[dict]:
        return [{"t": k * 0.5, "bar": 1, "count": k + 1, "L": al, "R": ar, "leg": leg, "leg_conf": 0.95,
                 "leg_low_peak": 0.0, "leg_v": LEG_VERSION} for k in range(8)]
    team = mk("low diagonal out", "low diagonal out", "kneel")
    doc = {"window": "syn", "members": {
        "1": team, "2": copy.deepcopy(team), "4": copy.deepcopy(team), "5": copy.deepcopy(team),
        "3": mk("hand on hip", "low diagonal out", "stand")[:2] + copy.deepcopy(team)[2:],
    }}
    m3 = evaluate_canon(doc, 1, role_exempt=set())["3"]
    assert m3["per_count"][0]["L"] == "near (look-alike)"
    assert [r["leg_grade"] for r in m3["per_count"][:2]] == ["off", "off"], m3["per_count"][:2]
    print("  [PASS] look-alike pairs are near; other relations, parts and leg level parts unchanged")


def test_unsure_arm_rule() -> None:
    """Unclear 'off' arm decoding becomes unsure (unjudged), never affects match/near, and is NOT level-ok."""
    rec_close = {"L": "down", "R": "T side", "scores": {"L": {"down": -2.0, "T side": -2.0 - UNSURE_TAU}, "R": {"T side": -1.0}}}
    rec_clear = {"L": "down", "R": "T side", "scores": {"L": {"down": -2.0, "T side": -2.0 - UNSURE_TAU - 0.5}}}
    rec_missing = {"L": "down", "R": "T side", "scores": {"L": {"down": -2.0}}}
    assert is_unsure_arm(rec_close, "L", "T side", "wrong direction")
    # Float-edge tolerance (A3)
    rec_edge = {"L": "down", "R": "T side", "scores": {"L": {"down": -2.0, "T side": -2.0 - UNSURE_TAU - 5e-10}}}
    assert is_unsure_arm(rec_edge, "L", "T side", "wrong direction")
    assert not is_unsure_arm(rec_clear, "L", "T side", "wrong direction")
    assert not is_unsure_arm(rec_missing, "L", "T side", "wrong direction")
    assert not is_unsure_arm({"L": "down", "R": "T side"}, "L", "T side", "wrong direction")
    # match and near relations are never downgraded to unsure
    assert not is_unsure_arm(rec_close, "R", "T side", "match")
    assert not is_unsure_arm(rec_close, "L", "low diagonal out", "near (one grid step)")
    assert not is_unsure_arm(rec_close, "L", "hand on hip", "near (look-alike)")

    # End-to-end: centre member 3 has L="down" vs team "T side" with competing evidence -> unsure (None),
    # R="T side" -> match, and leg="stand" vs team "kneel" for 2 counts. Because an unsure arm is NOT ok
    # for LEVEL_ARM_OK, those 2 counts MUST stay leg_grade="off" (never promoted to "level").
    def mk(al: str, ar: str, leg: str, scores_l: dict | None = None) -> list[dict]:
        return [
            {
                "t": k * 0.5,
                "bar": 1,
                "count": k + 1,
                "L": al,
                "R": ar,
                "scores": {"L": scores_l or {}, "R": {}},
                "leg": leg,
                "leg_conf": 0.95,
                "leg_low_peak": 0.0,
                "leg_v": LEG_VERSION,
            }
            for k in range(8)
        ]

    team = mk("T side", "T side", "kneel")
    # Case A: close competing evidence -> 2 unsure L arms, judged drops from 16 to 14, legs stay "off"
    doc_unsure = {
        "window": "syn",
        "canon_v": CANON_VERSION,
        "members": {
            "1": team,
            "2": copy.deepcopy(team),
            "4": copy.deepcopy(team),
            "5": copy.deepcopy(team),
            "3": mk("down", "T side", "stand", {"down": -2.0, "T side": -3.1})[:2] + copy.deepcopy(team)[2:],
        },
    }
    ev_u = evaluate_canon(doc_unsure, 1, role_exempt=set())["3"]
    assert ev_u["per_count"][0]["L"] is None and ev_u["per_count"][0]["R"] == "match", ev_u["per_count"][0]
    assert ev_u["per_count"][1]["L"] is None and ev_u["per_count"][1]["R"] == "match", ev_u["per_count"][1]
    assert ev_u["unsure_arm_counts"] == 2 and ev_u["judged_arm_counts"] == 14, (ev_u["unsure_arm_counts"], ev_u["judged_arm_counts"])
    assert [r["leg_grade"] for r in ev_u["per_count"][:2]] == ["off", "off"], ev_u["per_count"][:2]

    # Case B: clear evidence gap -> stays "wrong direction" (off), unsure=0, legs stay "off"
    doc_clear = copy.deepcopy(doc_unsure)
    for k in range(2):
        doc_clear["members"]["3"][k]["scores"]["L"] = {"down": -2.0, "T side": -6.0}
    ev_c = evaluate_canon(doc_clear, 1, role_exempt=set())["3"]
    assert ev_c["per_count"][0]["L"] == "wrong direction", ev_c["per_count"][0]
    assert ev_c["unsure_arm_counts"] == 0 and ev_c["judged_arm_counts"] == 16
    assert [r["leg_grade"] for r in ev_c["per_count"][:2]] == ["off", "off"], ev_c["per_count"][:2]

    # A8(a): NaN nose/ear on an `ok` frame must NOT give 0.0 log-likelihood or win Viterbi, and must be
    # dropped from `scores` when unobserved across the window (or nanmean over observed frames only).
    from pilot_eval import L_EAR, NOSE, R_EAR

    fps_n = 15.0
    n_f = 30
    k3_t = np.repeat(make_synthetic_skeleton([1, 0, 0], [1, 0, 0], [-1, 0, 0], [-1, 0, 0]), n_f, axis=0)
    k3_t[:, L_EAR] = [0.08, 1.65, 0.0]
    k3_t[:, R_EAR] = [-0.08, 1.65, 0.0]
    # All frames missing L_EAR & NOSE (over face + own ear on L / opposite ear on R have no observed frames)
    k3_t[:, L_EAR] = np.nan
    k3_t[:, NOSE] = np.nan
    # R_EAR missing on frames 13..15 (half of the landing window 13..17 around fi=15), observed on 16..17
    k3_t[13:16, R_EAR] = np.nan
    S_nan = {
        "k3": k3_t[:, None, :, :],
        "t": np.arange(n_f, dtype=float) / fps_n,
        "fps": fps_n,
        "M": 1,
        "occluded": np.zeros((n_f, 1), dtype=bool),
        "hidden": np.zeros((n_f, 1, 25), dtype=bool),
        "dirs": [segment_dirs(k3_t)],
        "beats_in": np.array([True]),
        "beat_idx": np.array([15]),
        "counts": [{"bar": 1, "count": 1}],
        "active_range": (0, n_f),
        "d": Path("."),
    }
    ev_nan = arm_evidence(S_nan, 0)
    assert ev_nan["L"]["ok"].all() and ev_nan["R"]["ok"].all()
    em_l = emissions(ev_nan["L"])
    idx_face = VOCAB.index("over face")
    idx_own_ear = VOCAB.index("hand beside own ear / back of head")
    idx_opp_ear = VOCAB.index("hand beside opposite ear / back of head")
    assert np.allclose(em_l[:, idx_face], MISSING_SPOT_LL) and MISSING_SPOT_LL < TRANSIT_LL
    assert np.allclose(em_l[:, idx_own_ear], MISSING_SPOT_LL)
    # R_EAR is observed on frames 16..17, missing on 13..15 -> penalized on 13..15, finite negative on 16..17
    assert np.allclose(em_l[13:16, idx_opp_ear], MISSING_SPOT_LL)
    assert (em_l[16:18, idx_opp_ear] < 0.0).all()

    dec = decode_member(S_nan, 0)
    c0 = dec["counts"][0]
    assert c0["L"] == "T side" and c0["R"] == "T side", c0
    assert "over face" not in c0["scores"]["L"]
    assert "hand beside own ear / back of head" not in c0["scores"]["L"]
    # Partially observed opposite ear (2 observed frames out of 5) stays in scores with a real negative nanmean (never 0.0)
    assert "hand beside opposite ear / back of head" in c0["scores"]["L"]
    assert c0["scores"]["L"]["hand beside opposite ear / back of head"] < -1.0
    # All observed straight + fold shapes (18 - 2 unobserved = 16) are stored without top-5 truncation
    assert len(c0["scores"]["L"]) == len(VOCAB) - 1 - 2, len(c0["scores"]["L"])
    print("  [PASS] unsure arm rule (threshold, float tol, NaN-spot penalty/nanmean, no top-K truncation, not level-ok)")


def test_gen_phrase_guards() -> None:
    """Unit tests for gen-phrase-fix findings 1 (cache/Gram cost), 3 (R5 fallback + stand guard),
    4 (bend_path guards & antipodal slerp), 6 (chorus reuse s0/prev_run/rungs), and 7 (sheet swing)."""
    import canon_grammar as cg
    import generate4 as gen4
    import notation as nt

    def _mk_clip(
        wid: str, m: int, f0: int, f1: int, lg0: str, s0: str | None, lg1: str, s1: str | None,
        stand_ok: bool = True, has_flight: bool = False, clarity: float = 0.8, seed_val: int = 0,
    ) -> dict:
        rng_c = np.random.default_rng(seed_val)
        n_fr = max(4, f1 - f0 + 1)
        k = np.zeros((n_fr, 25, 3), dtype=np.float32)
        k[:, L_SHO] = [0.16, -0.50, 0.0]
        k[:, R_SHO] = [-0.16, -0.50, 0.0]
        k[:, L_HIP] = [0.10, 0.0, 0.0]
        k[:, R_HIP] = [-0.10, 0.0, 0.0]
        k[:, 13] = [0.11, 0.42, 0.0]
        k[:, 14] = [-0.11, 0.42, 0.0]
        k[:, 15] = [0.11, 0.84, 0.0]
        k[:, 16] = [-0.11, 0.84, 0.0]
        k += rng_c.normal(0.0, 0.005, size=k.shape).astype(np.float32)
        g = np.zeros((n_fr, 3), dtype=np.float32)
        b = rng_c.normal(0.0, 0.05, size=(n_fr, 133)).astype(np.float32)
        air = np.zeros(n_fr, dtype=bool)
        if has_flight and n_fr >= 3:
            air[1:-1] = True
        bkin = gen4._clip_boundary_kinematics(k, g, air, 15.0)
        return {
            "wid": wid, "m": m, "f0": f0, "f1": f1, "fps": 15.0, "source": "base",
            "lg0": lg0, "s0": s0, "lg1": lg1, "s1": s1,
            "has_flight": has_flight, "mirrored": False, "stand_ok": stand_ok,
            "step": "still", "foot_lift": 0.01, "disp_xz": (0.0, 0.0), "kin_xz": (0.0, 0.0),
            "travel_dir": None, "k": k, "g": g, "b": b, "air": air, "th_med": 0.0,
            "f_start": gen4._lower_feat(k, 0), "f_end": gen4._lower_feat(k, -1),
            **bkin, "clarity": clarity,
        }

    def _mk_bar(legs: list[tuple[str, str | None]]) -> list[dict]:
        return [{"pair": ("T side", "T side"), "move": "snap", "leg": lg, "leg_side": sd, "jump": False} for lg, sd in legs]

    # --- Finding 1: catalog cache reuse/invalidation & Gram-matrix distance equivalence ---
    pool_f1 = [
        _mk_clip("w1", 0, 10 * i, 10 * (i + 1), "stand", None, "stand", None, seed_val=100 + i)
        for i in range(6)
    ]
    cat1 = gen4._get_lower_catalog(pool_f1)
    cat2 = gen4._get_lower_catalog(pool_f1)
    assert cat1 is cat2, "Expected identical catalog object on repeated call for unchanged library"
    # Verify squared-norm + matmul distance matches direct Euclidean norm
    fa, fb = cat1["f_end_arr"], cat1["f_start_arr"]
    sq_gram = cat1["f_end_sq"][:, None] + cat1["f_start_sq"][None, :] - 2.0 * (fa @ fb.T)
    d_gram = np.sqrt(np.maximum(sq_gram, 0.0))
    d_ref = np.linalg.norm(fb[None, :, :] - fa[:, None, :], axis=-1)
    assert np.allclose(d_gram, d_ref, atol=1e-4), float(np.max(np.abs(d_gram - d_ref)))
    # Mutating list invalidates cache
    pool_f1.append(_mk_clip("w1", 0, 60, 70, "stand", None, "stand", None, seed_val=200))
    cat3 = gen4._get_lower_catalog(pool_f1)
    assert cat3 is not cat1, "Mutating library list must rebuild cached catalog"
    # In-place edit of a clip field the catalogue depends on also invalidates it
    pool_f1[0]["stand_ok"] = False
    cat4 = gen4._get_lower_catalog(pool_f1)
    assert cat4 is not cat3, "In-place stand_ok edit must rebuild cached catalog"
    pool_f1[0]["stand_ok"] = True

    # --- Finding 3a: clean-stand fallback triggers when no clean clip ends in 'stand' ---
    pool_no_clean_stand = [
        _mk_clip("w1", 0, 0, 5, "stand", None, "heel kick", "L", stand_ok=True, seed_val=1),
        _mk_clip("w1", 0, 5, 10, "heel kick", "L", "stand", None, stand_ok=False, seed_val=2),
        _mk_clip("w1", 0, 10, 15, "stand", None, "stand", None, stand_ok=False, seed_val=3),
    ]
    r_3a = [_mk_bar([("stand", None)] * 8)]
    plan_3a = gen4.plan_lower_body(np.random.default_rng(0), pool_no_clean_stand, r_3a, [1], {})
    assert len(plan_3a) == 9 and all(c["lg1"] == "stand" for c in plan_3a)

    # --- Finding 3b: R5 fallback on kneel half (no stand->kneel) demotes whole 4-count half to stand ---
    pool_no_s2k = [
        _mk_clip("w1", 0, 0, 5, "stand", None, "stand", None, seed_val=10),
        _mk_clip("w1", 0, 10, 15, "kneel", "L", "kneel", "L", seed_val=11),
    ]
    r_3b = [_mk_bar([("kneel", "L")] * 4 + [("stand", None)] * 4)]
    plan_3b = gen4.plan_lower_body(np.random.default_rng(1), pool_no_s2k, r_3b, [1], {})
    assert [c["leg"] for c in r_3b[0]] == ["stand"] * 8, [c["leg"] for c in r_3b[0]]
    for a, b in itertools.pairwise(plan_3b):
        assert a["lg1"] == b["lg0"], (a["lg1"], b["lg0"])

    # --- Finding 3c: R5 fallback mid-kneel-half (has stand->kneel & kneel->stand, no kneel->kneel) ---
    pool_no_k2k = [
        _mk_clip("w1", 0, 0, 5, "stand", None, "stand", None, seed_val=20),
        _mk_clip("w1", 0, 5, 10, "stand", None, "kneel", "L", seed_val=21),
        _mk_clip("w1", 0, 10, 15, "kneel", "L", "stand", None, seed_val=22),
    ]
    r_3c = [_mk_bar([("kneel", "L")] * 4 + [("stand", None)] * 4)]
    plan_3c = gen4.plan_lower_body(np.random.default_rng(2), pool_no_k2k, r_3c, [1], {})
    assert [c["leg"] for c in r_3c[0]] == ["stand"] * 8, [c["leg"] for c in r_3c[0]]
    for a, b in itertools.pairwise(plan_3c):
        assert a["lg1"] == b["lg0"], (a["lg1"], b["lg0"])

    # --- Finding 3d: non-kneel R5 fallback mid-bar re-plans remaining steps from stand ---
    pool_no_l2sq = [
        _mk_clip("w1", 0, 0, 5, "stand", None, "stand", None, seed_val=30),
        _mk_clip("w1", 0, 5, 10, "stand", None, "lunge", "L", seed_val=31),
        _mk_clip("w1", 0, 10, 15, "lunge", "L", "stand", None, seed_val=32),
        _mk_clip("w1", 0, 15, 20, "squat", "both", "stand", None, seed_val=33),
    ]
    r_3d = [_mk_bar([("stand", None), ("lunge", "L"), ("squat", "both")] + [("stand", None)] * 5)]
    plan_3d = gen4.plan_lower_body(np.random.default_rng(3), pool_no_l2sq, r_3d, [1], {})
    assert [c["leg"] for c in r_3d[0][:4]] == ["stand", "lunge", "stand", "stand"], [c["leg"] for c in r_3d[0]]
    for a, b in itertools.pairwise(plan_3d):
        assert a["lg1"] == b["lg0"], (a["lg1"], b["lg0"])
    # Check MIN_KNEEL_BLOCK holds on all 3b/3c/3d plans
    for r_chk in (r_3b, r_3c, r_3d):
        lgs = [c["leg"] for c in r_chk[0]]
        run_n = 0
        for lg in lgs + ["__end__"]:
            if lg == "kneel":
                run_n += 1
            else:
                assert run_n == 0 or run_n >= cg.MIN_KNEEL_BLOCK, lgs
                run_n = 0

    # --- Finding 4: bend_path guards & antipodal slerp ---
    # 4a: straight crossed arms (clear of torso) must NOT trigger hip_ear_like
    u_sc1 = nt.unit(np.array([-0.5, 0.7, 0.51]))
    u_sc2 = nt.unit(np.array([-0.5, -0.7, 0.51]))
    assert nt._bend_waypoint(u_sc1, u_sc1, u_sc2, u_sc2) is None
    # Bent hip <-> ear must clear torso/head
    u_hip, f_hip = (nt.unit(np.array(v, float)) for v in gen4.BENT_CANON["hand on hip"])
    u_ear, f_ear = (nt.unit(np.array(v, float)) for v in gen4.BENT_CANON["hand to head"])
    assert nt._bend_waypoint(u_hip, f_hip, u_ear, f_ear) is not None
    # 4b: no shape pair in grid + BENT_CANON may get worse clearance than direct slerp
    test_shapes: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    for el in (-45, 0, 45):
        for head, az in (("side", 0), ("front", 90), ("across", 180), ("back", -90)):
            g = nt.from_el_az(el, az)
            test_shapes[f"{head} {el:+d}"] = (g, g)
    test_shapes["up"] = (nt.from_el_az(90, 0), nt.from_el_az(90, 0))
    test_shapes["down"] = (nt.from_el_az(-90, 0), nt.from_el_az(-90, 0))
    for k, (u, f) in gen4.BENT_CANON.items():
        test_shapes[k] = (nt.unit(np.array(u, float)), nt.unit(np.array(f, float)))
    s_lin = np.linspace(0, 1, 31)
    for na, (ua, fa) in test_shapes.items():
        for nb, (ub, fb) in test_shapes.items():
            if na == nb:
                continue
            wp = nt._bend_waypoint(ua, fa, ub, fb)
            if wp is None:
                continue
            ou, of = nt._slerp_batch(ua, ub, s_lin), nt._slerp_batch(fa, fb, s_lin)
            nu, nf = nt.bend_path(ua, fa, ub, fb, 31, prof=s_lin)
            o_clr = min(*nt._arm_body_clearance(ou[3:28], of[3:28]))
            n_clr = min(*nt._arm_body_clearance(nu[3:28], nf[3:28]))
            assert n_clr >= o_clr - 1e-6, f"Worse clearance on {na}->{nb}: {o_clr:.3f}->{n_clr:.3f}"
    # 4c: antipodal slerp rotates strictly outward (+x) or forward (+z), never inward through chest
    rng_a = np.random.default_rng(7)
    dirs = rng_a.normal(size=(200, 3))
    dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
    mids = nt._slerp_batch(dirs, -dirs, np.full(len(dirs), 0.5))
    assert not ((mids[:, 0] < 0.0) & (mids[:, 2] < 0.5)).any()
    m_diag = nt._slerp_batch(np.array([0.6, 0.0, 0.8]), np.array([-0.6, 0.0, -0.8]), np.array([0.5]))[0]
    assert m_diag[0] > 0.4, m_diag

    # --- Finding 6: chorus reuse checks entry s0, restores prev_run & rung counts ---
    pool_f6 = [
        _mk_clip("w1", 0, 0, 5, "stand", None, "lunge", "L", seed_val=40),
        _mk_clip("w1", 0, 5, 10, "lunge", "L", "stand", None, seed_val=41),
        _mk_clip("w1", 0, 10, 15, "stand", None, "stand", None, seed_val=42),
        _mk_clip("w1", 0, 15, 20, "stand", None, "stand", None, seed_val=43),
        _mk_clip("w1", 0, 20, 25, "stand", None, "stand", None, seed_val=44),
        _mk_clip("w1", 0, 25, 30, "stand", None, "stand", None, seed_val=45),
        _mk_clip("w1", 0, 30, 35, "stand", None, "stand", None, seed_val=46),
        _mk_clip("w1", 0, 35, 40, "stand", None, "stand", None, seed_val=47),
        _mk_clip("w1", 0, 40, 45, "stand", None, "stand", None, seed_val=48),
    ]
    # Bar 1 ends on lunge(L), Bar 2 (C,0) starts from lunge(L)->stand, Bar 3 ends on lunge(R), Bar 4 (C,0) starts from lunge(R)->stand
    bar_l = _mk_bar([("stand", None)] * 7 + [("lunge", "L")])
    bar_r = _mk_bar([("stand", None)] * 7 + [("lunge", "R")])
    bar_c1 = _mk_bar([("stand", None)] * 8)
    bar_c2 = _mk_bar([("stand", None)] * 8)
    bar_c3 = _mk_bar([("stand", None)] * 8)
    bar_l2 = _mk_bar([("stand", None)] * 7 + [("lunge", "L")])
    st_f6: dict = {}
    plan_f6 = gen4.plan_lower_body(
        np.random.default_rng(5), pool_f6, [bar_l, bar_c1, bar_r, bar_c2, bar_l2, bar_c3],
        [1, 2, 3, 4, 5, 6], {2: ("C", 0), 4: ("C", 0), 6: ("C", 0)}, stats=st_f6,
    )
    # Bar 4 enters from lunge(R) -> MUST NOT reuse Bar 2's s0=='L' entry clip!
    assert plan_f6[8]["s0"] == "L" and plan_f6[24]["s0"] == "R", (plan_f6[8]["s0"], plan_f6[24]["s0"])
    # Bar 6 enters from lunge(L) -> reuses Bar 2's saved clips identically
    assert [c["f0"] for c in plan_f6[40:48]] == [c["f0"] for c in plan_f6[8:16]]
    assert [c["mirrored"] for c in plan_f6[40:48]] == [c["mirrored"] for c in plan_f6[8:16]]
    # Rung counts must include reused chorus bars (6 * 8 + 1 trailing = 49)
    assert sum(st_f6["rungs"].values()) == len(plan_f6) == 49, st_f6["rungs"]

    # --- Finding 7: sheet() handles 'swing' without KeyError ---
    bar_sw = [{"pair": ("T side", "T side"), "move": "swing", "leg": "stand", "leg_side": None, "jump": False}] * 8
    txt = gen4.sheet([bar_sw], [1])
    assert "arm swing" in txt, txt
    # --- Re-review: a pool that can never leave kneel demotes kneel counts up front (second half kneel too) ---
    pool_no_k2s = [
        _mk_clip("w1", 0, 0, 5, "stand", None, "stand", None, seed_val=40),
        _mk_clip("w1", 0, 5, 10, "stand", None, "kneel", "L", seed_val=41),
        _mk_clip("w1", 0, 10, 15, "kneel", "L", "kneel", "L", seed_val=42),
    ]
    r_k2s = [_mk_bar([("stand", None)] * 4 + [("kneel", "L")] * 4), _mk_bar([("stand", None)] * 8)]
    plan_k2s = gen4.plan_lower_body(np.random.default_rng(3), pool_no_k2s, r_k2s, [1, 2], {})
    assert all(c["leg"] == "stand" for bar in r_k2s for c in bar)
    for a, b in itertools.pairwise(plan_k2s):
        assert a["lg1"] == b["lg0"], (a["lg1"], b["lg0"])

    # --- Re-review: travel_mask length mismatch is an error, not silently ignored ---
    try:
        gen4.lower_body_from_clips(
            plan_3a, [False] * len(plan_3a), np.arange(len(plan_3a), dtype=float) * 0.5,
            np.linspace(0.0, 0.5 * len(plan_3a), 40), travel_mask=[False],
        )
    except ValueError as e:
        assert "travel_mask" in str(e), e
    else:
        raise AssertionError("travel_mask length mismatch must raise")

    print("  [PASS] gen-phrase guards (F1 cache/Gram, F3 R5/stand-guard, F4 bend_path/antipodal, F6 chorus s0/rungs, F7 swing)")


if __name__ == "__main__":
    test_look_alike_is_near()
    test_unsure_arm_rule()
    test_gen_phrase_guards()
    test_standard_synthetic()
    test_real_clip_invariance()
    test_kneel_jump_fix_across_corpus()
    print("\nALL STAGE 2 TESTS PASSED.")
