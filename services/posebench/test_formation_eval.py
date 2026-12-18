"""Unit and synthetic regression tests for formation evaluation fixes (`formfix` / `formfix2`).

Covers:
  1. `sheet_export.classify_sheet_formation_verdict` table test + end-to-end `build_sheet_formation`:
     never maps occluded/moving `broken_symmetry`, excused-unpaired `symmetric`, NaN/missing offset,
     or unexpected raw verdicts to `"symmetric"`, while keeping all-visible-paired missing `symmetric`,
     `"broken"`, `"asymmetric"`, and below-threshold tolerance decisions intact.
  2. `formation_check.kneel_bars_from_member_legs` / `kneel_bars_from_sheet_counts`: detects
     majority-kneel bars from observed leg labels only (ignoring `None` / `'unknown'`, requiring
     >= 2 observed counts per member and >= 2 observed members per bar).
  3. `formation_check.kneel_support_point_2d` and `project_kneel_floor_points`: score >= 0.3,
     `S['hidden']` occlusion mask, no mixing of `base_xy` with partial valid 2D support frames
     (NaN remaining frames when >= `MIN_MEMBER_BAR_FRAMES`, whole-bar `base_xy` fallback below),
     and standing bars bit-identical.
  4. `_load_cached_kneel_bars` window-ID check and `_load_session_k2` glob `tids` verification.

usage:
  cd services/posebench
  uv run python -W ignore test_formation_eval.py
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

import numpy as np

from formation_check import (
    MIN_MEMBER_BAR_FRAMES,
    _load_cached_kneel_bars,
    _load_session_k2,
    analyze_session,
    evaluate_bar,
    kneel_bars_from_member_legs,
    kneel_bars_from_sheet_counts,
    kneel_support_point_2d,
    project_kneel_floor_points,
    project_members_to_floor,
)
from geom3d import L_ANK, L_KNE, R_ANK, R_KNE
from sheet_export import (
    FORMATION_BROKEN_MIN_M,
    build_sheet_formation,
    classify_sheet_formation_verdict,
)


def test_sheet_verdict_mapping() -> None:
    wo_big = {"member": 11, "partner": 1, "axis": "y", "direction": "back", "offset_m": 0.71, "blame_ambiguous": False}
    wo_small = {"member": 5, "partner": 7, "axis": "x", "direction": "left", "offset_m": FORMATION_BROKEN_MIN_M - 0.05, "blame_ambiguous": False}
    wo_edge = {"member": 5, "partner": 7, "axis": "x", "direction": "left", "offset_m": FORMATION_BROKEN_MIN_M, "blame_ambiguous": False}
    wo_nan = {"member": 5, "partner": 7, "axis": "x", "direction": "left", "offset_m": float("nan"), "blame_ambiguous": False}
    wo_inf = {"member": 5, "partner": 7, "axis": "x", "direction": "left", "offset_m": float("inf"), "blame_ambiguous": False}
    wo_no_off = {"member": 5, "partner": 7, "axis": "x", "direction": "left", "blame_ambiguous": False}
    unp_one = [{"row": 0, "member": 4, "dx_from_centre_m": -1.2}]

    cases: list[tuple[str, str, bool, list[int], dict | None, list[dict], str]] = [
        # Plain symmetric / asymmetric
        ("sym full", "symmetric", False, [], None, [], "symmetric"),
        ("sym moving all paired", "symmetric", True, [2], None, [], "symmetric"),
        ("sym missing all visible paired", "symmetric", False, [1, 6], None, [], "symmetric"),
        ("sym missing with excused unpaired", "symmetric", False, [6], None, unp_one, "unknown"),
        ("sym moving missing excused unpaired", "symmetric", True, [6], None, unp_one, "unknown"),
        ("asym static", "asymmetric", False, [], wo_big, [], "asymmetric"),
        ("asym moving missing", "asymmetric", True, [2], wo_big, unp_one, "asymmetric"),
        # broken_symmetry valid / occluded / moving / tolerance
        ("broken static full big", "broken_symmetry", False, [], wo_big, [], "broken"),
        ("broken static full edge", "broken_symmetry", False, [], wo_edge, [], "broken"),
        ("broken static full small (tol)", "broken_symmetry", False, [], wo_small, [], "symmetric"),
        ("broken missing big", "broken_symmetry", False, [6], wo_big, [], "unknown"),
        ("broken missing small", "broken_symmetry", False, [6], wo_small, [], "unknown"),
        ("broken moving big", "broken_symmetry", True, [], wo_big, [], "unknown"),
        ("broken moving missing", "broken_symmetry", True, [2], wo_big, [], "unknown"),
        # broken_symmetry NaN / inf / missing offset_m / None offender -> unknown
        ("broken NaN offset", "broken_symmetry", False, [], wo_nan, [], "unknown"),
        ("broken inf offset", "broken_symmetry", False, [], wo_inf, [], "unknown"),
        ("broken missing offset_m", "broken_symmetry", False, [], wo_no_off, [], "unknown"),
        ("broken None offender", "broken_symmetry", False, [], None, [], "unknown"),
        # Unexpected raw verdict strings -> unknown
        ("unexpected string", "weird_verdict", False, [], None, [], "unknown"),
        ("empty string", "", False, [], None, [], "unknown"),
    ]
    for label, raw, mov, miss, wo, unp, expected in cases:
        got = classify_sheet_formation_verdict(raw, moving=mov, missing=miss, worst_offender=wo, unpaired=unp)
        assert got == expected, f"{label}: got {got!r}, expected {expected!r}"
    print(f"  [PASS] classify_sheet_formation_verdict table ({len(cases)} cases)")


def test_build_sheet_formation_end_to_end() -> None:
    """End-to-end `build_sheet_formation` covering symmetric, excused-unpaired unknown, paired-missing symmetric, and broken."""
    W, H_px = 1000.0, 1000.0
    img_pts = [[0.0, 0.7], [1.0, 0.7], [1.0, 0.2], [0.0, 0.2]]
    stg_pts = [[-5.0, 0.0], [5.0, 0.0], [5.0, 5.0], [-5.0, 5.0]]

    # 6 members in a 2-row formation (centre x = 500 -> stage x = 0):
    #   front row (y=650 -> stage y=0.5): x = 200, 400, 600, 800 (members 1..4)
    #   back row  (y=450 -> stage y=2.5): x = 300, 700 (members 5..6)
    # 4 bars x 16 frames = 64 frames:
    # - bar 1 (0..15): all 6 symmetric -> "symmetric"
    # - bar 2 (16..31): back-right member 6 missing -> back-left member 5 left unpaired (excused) -> "unknown"
    # - bar 3 (32..47): back pair (5 and 6) both missing -> front 4 all paired -> "symmetric"
    # - bar 4 (48..63): all 6 visible, member 1 shifted 80 px (0.80 m) back -> "broken"
    M = 6
    n_frames = 64
    tids = list(range(10, 10 + M))
    coords = [
        (200.0, 650.0),
        (400.0, 650.0),
        (600.0, 650.0),
        (800.0, 650.0),
        (300.0, 450.0),
        (700.0, 450.0),
    ]
    boxes: dict[int, dict[int, list[float]]] = {tid: {} for tid in tids}
    for fi in range(n_frames):
        bar = fi // 16 + 1
        for m in range(M):
            if bar == 2 and m == 5:
                continue  # 1 missing member -> leaves mirror partner (member 5) unpaired
            if bar == 3 and m in (4, 5):
                continue  # full mirror pair missing -> all 4 visible members stay paired
            cx, cy = coords[m]
            if bar == 4 and m == 0:
                cy = cy - 80.0
            boxes[tids[m]][fi] = [cx - 35.0, cy - 220.0, cx + 35.0, cy, 0.95, float(tids[m])]

    S = {
        "t": np.arange(n_frames, dtype=np.float64) / 15.0,
        "fps": 15.0,
        "M": M,
        "tids": tids,
        "boxes": boxes,
        "member_pieces": [[(m, sorted(boxes[tids[m]].keys()))] for m in range(M)],
        "counts": [{"bar": b, "count": c} for b in range(1, 5) for c in range(1, 9)],
        "beats_in": [True] * 32,
        "beat_idx": [i * 2 for i in range(32)],
    }

    old_root = os.environ.get("KC_MEDIA_ROOT")
    with tempfile.TemporaryDirectory() as tmp:
        ana_p = Path(tmp) / "library" / "synvid" / "analysis.json"
        ana_p.parent.mkdir(parents=True, exist_ok=True)
        ana_p.write_text(
            json.dumps({"floor": {"imagePoints": img_pts, "stagePoints": stg_pts, "method": "manual-4pt"}}),
            encoding="utf-8",
        )
        os.environ["KC_MEDIA_ROOT"] = tmp
        try:
            formation, slots = build_sheet_formation(
                "synvid_000-010",
                S,
                int(W),
                int(H_px),
                [str(i) for i in range(1, M + 1)],
                role_exempt=set(),
            )
        finally:
            if old_root is None:
                os.environ.pop("KC_MEDIA_ROOT", None)
            else:
                os.environ["KC_MEDIA_ROOT"] = old_root

    assert formation is not None and slots is not None
    assert formation["1"]["verdict"] == "symmetric", formation["1"]
    assert formation["2"]["verdict"] == "unknown" and "worstOffender" not in formation["2"], formation["2"]
    assert formation["3"]["verdict"] == "symmetric" and "worstOffender" not in formation["3"], formation["3"]
    assert formation["4"]["verdict"] == "broken" and formation["4"]["worstOffender"]["member"] == "1", formation["4"]
    print("  [PASS] build_sheet_formation end-to-end (symmetric / excused-unpaired unknown / paired-missing symmetric / broken)")


def test_kneel_bar_detection() -> None:
    def mk_recs(bar_legs_map: dict[int, list[str | None]], phases: dict[int, str] | None = None) -> list[dict]:
        out: list[dict] = []
        for b, legs in sorted(bar_legs_map.items()):
            for c_idx, lg in enumerate(legs, start=1):
                rec: dict = {"bar": b, "count": c_idx, "leg": lg}
                if phases and b in phases:
                    rec["phase"] = phases[b]
                out.append(rec)
        return out

    # 4 members:
    # - bar 1: standing -> not kneel
    # - bar 2: transition (only 1/4 member has >=4 kneel counts) -> not kneel
    # - bar 3: 3/4 members have >=4 kneel counts -> kneel
    # - bar 4: 2/4 tie -> not kneel (requires strictly > half)
    # - bar 5: entrance phase -> excluded
    member_legs = {
        "1": mk_recs({1: ["stand"] * 8, 2: ["stand"] * 3 + ["kneel"] * 5, 3: ["moving"] * 7 + ["kneel"], 4: ["kneel"] * 8, 5: ["kneel"] * 8}, {5: "entrance"}),
        "2": mk_recs({1: ["stand"] * 8, 2: ["stand"] * 6 + ["kneel"] * 2, 3: ["kneel"] * 7 + ["jump"], 4: ["kneel"] * 8, 5: ["kneel"] * 8}, {5: "entrance"}),
        "3": mk_recs({1: ["stand"] * 8, 2: ["moving"] * 5 + ["kneel"] * 3, 3: ["kneel"] * 6 + ["moving"] * 2, 4: ["stand"] * 8, 5: ["kneel"] * 8}, {5: "entrance"}),
        "4": mk_recs({1: ["stand"] * 8, 2: ["stand"] * 7 + ["kneel"], 3: ["kneel"] * 5 + ["stand"] * 3, 4: ["stand"] * 8, 5: ["kneel"] * 8}, {5: "entrance"}),
    }
    assert kneel_bars_from_member_legs(member_legs) == {3}
    assert kneel_bars_from_member_legs(member_legs, exclude_bars={3}) == set()
    # If member "4" (standing on bar 4) is role-exempt, bar 4 has 2/3 (>50%) kneeling -> included.
    assert kneel_bars_from_member_legs(member_legs, role_exempt={"4"}) == {3, 4}

    # Mixed 'unknown' / None leg labels (8-member squad):
    # - bar 10: 4 front members kneel, 4 back members occluded ('unknown'/None) -> 4/4 observed kneel -> kneel!
    # - bar 11: only 1 member observed kneeling, 7 'unknown' -> < 2 observed members -> NOT kneel!
    # - bar 12: 2 members have >=2 observed counts (both kneeling: 1 kneel + 1 stand, 2 kneel + 6 unknown),
    #           2 members have only 1 observed count ('stand' + 7 'unknown') -> excluded (< 2 obs counts),
    #           4 members all 'unknown' -> 2/2 observed kneel -> kneel!
    # - bar 13: 2 members have only 1 observed 'kneel' count each (rest 'unknown') -> 0 members with >=2 obs -> NOT kneel!
    mixed_legs: dict[str, list[dict]] = {}
    for m_idx in range(1, 9):
        b10 = ["kneel"] * 8 if m_idx <= 4 else (["unknown"] * 6 + [None, None])
        b11 = ["kneel"] * 8 if m_idx == 1 else ["unknown"] * 8
        if m_idx == 1:
            b12 = ["kneel", "stand"] + ["unknown"] * 6
        elif m_idx == 2:
            b12 = ["kneel", "kneel"] + ["unknown"] * 6
        elif m_idx in (3, 4):
            b12 = ["stand"] + ["unknown"] * 7  # only 1 observed count -> below min count guard
        else:
            b12 = ["unknown"] * 8
        b13 = (["kneel"] + ["unknown"] * 7) if m_idx <= 2 else ["unknown"] * 8
        mixed_legs[str(m_idx)] = mk_recs({10: b10, 11: b11, 12: b12, 13: b13})
    assert kneel_bars_from_member_legs(mixed_legs) == {10, 12}

    # Verify sheet-counts helper gives identical results on both standard and mixed 'unknown' bars.
    for dataset, expected in ((member_legs, {3}), (mixed_legs, {10, 12})):
        sheet_counts: list[dict] = []
        first_m = next(iter(dataset))
        for i in range(len(dataset[first_m])):
            b = dataset[first_m][i]["bar"]
            ph = dataset[first_m][i].get("phase")
            entry: dict = {
                "bar": b,
                "count": dataset[first_m][i]["count"],
                "cells": {m: {"leg": dataset[m][i]["leg"]} for m in dataset},
            }
            if ph:
                entry["phase"] = ph
            sheet_counts.append(entry)
        assert kneel_bars_from_sheet_counts(sheet_counts) == expected
    print("  [PASS] kneel-bar detection (observed-only denominator, 'unknown'/None labels, min count/member guards)")


def test_kneel_support_point_and_projection() -> None:
    # 1. Standing pose: both ankles below both knees -> picks lowest ankle.
    kp_stand = np.full((25, 3), np.nan, dtype=np.float32)
    kp_stand[L_KNE] = [100.0, 480.0, 0.9]
    kp_stand[R_KNE] = [120.0, 482.0, 0.9]
    kp_stand[L_ANK] = [102.0, 600.0, 0.9]
    kp_stand[R_ANK] = [118.0, 604.0, 0.9]
    sp_st = kneel_support_point_2d(kp_stand)
    assert sp_st is not None
    assert abs(sp_st[0] - 110.0) < 1e-4 and abs(sp_st[1] - 604.0) < 1e-4, sp_st

    # 2. Kneeling pose with stretched-forward boot:
    #    supporting R_KNE=630 on ground, tucked R_ANK=600, stretched-forward L_ANK=680.
    #    max_knee_y (630) >= min_ankle_y (600) -> picks R_KNE (630), ignoring stretched boot (680)!
    kp_kneel = np.full((25, 3), np.nan, dtype=np.float32)
    kp_kneel[L_KNE] = [140.0, 580.0, 0.9]
    kp_kneel[R_KNE] = [170.0, 630.0, 0.9]
    kp_kneel[L_ANK] = [100.0, 680.0, 0.9]  # stretched forward boot
    kp_kneel[R_ANK] = [230.0, 600.0, 0.9]  # tucked back foot
    sp_kn = kneel_support_point_2d(kp_kneel)
    assert sp_kn is not None
    assert abs(sp_kn[0] - 160.0) < 1e-4 and abs(sp_kn[1] - 630.0) < 1e-4, sp_kn

    # 3. Missing / low-score (< 0.3) / hidden keypoints return None cleanly.
    kp_empty = np.full((25, 3), np.nan, dtype=np.float32)
    assert kneel_support_point_2d(kp_empty) is None
    kp_low = kp_kneel.copy()
    kp_low[:, 2] = 0.29
    assert kneel_support_point_2d(kp_low) is None
    kp_edge = kp_kneel.copy()
    kp_edge[:, 2] = 0.30
    assert kneel_support_point_2d(kp_edge) is not None
    # Scalar hidden=True skips frame; per-joint hidden mask excludes masked joints.
    assert kneel_support_point_2d(kp_kneel, hidden_frame=True) is None
    h_all = np.ones(25, dtype=bool)
    assert kneel_support_point_2d(kp_kneel, hidden_frame=h_all) is None
    h_ank = np.zeros(25, dtype=bool)
    h_ank[[L_ANK, R_ANK]] = True
    sp_k_only = kneel_support_point_2d(kp_kneel, hidden_frame=h_ank)
    assert sp_k_only is not None and abs(sp_k_only[1] - 630.0) < 1e-4 and abs(sp_k_only[0] - 155.0) < 1e-4

    # 4. Synthetic 3-bar session:
    #    - bar 1 (0..15): standing (4 dancers symmetric)
    #    - bar 2 (16..31): kneeling; member 1 stretches boot +85 px down (0.85 m box error) AND has
    #      partial invalid frames (4 frames NaN, 2 low-score < 0.3, 2 masked in S['hidden']) leaving
    #      8 >= MIN_MEMBER_BAR_FRAMES valid 2D frames -> remaining 8 frames MUST be NaN (never mixed
    #      with boot-dragged base_xy, otherwise ground_contact_xy 10th-percentile would pick -0.85 m!).
    #    - bar 3 (32..47): kneeling; member 1 has only 2 (< MIN_MEMBER_BAR_FRAMES) valid 2D frames ->
    #      whole bar falls back to base_xy.
    W, H_px = 1000.0, 1000.0
    img_pts = [[0.0, 0.7], [1.0, 0.7], [1.0, 0.2], [0.0, 0.2]]
    stg_pts = [[-5.0, 0.0], [5.0, 0.0], [5.0, 5.0], [-5.0, 5.0]]

    n_frames = 48
    M = 4
    tids = [10, 11, 12, 13]
    boxes: dict[int, dict[int, list[float]]] = {tid: {} for tid in tids}
    k2 = np.full((n_frames, M, 25, 3), np.nan, dtype=np.float32)
    hidden = np.zeros((n_frames, M, 25), dtype=bool)

    base_coords = [(250.0, 640.0), (400.0, 500.0), (600.0, 500.0), (750.0, 640.0)]
    pad_true = 40.0
    for fi in range(n_frames):
        bar = fi // 16 + 1
        is_kneel = bar >= 2
        for m, (cx, cy_kp) in enumerate(base_coords):
            box_y = cy_kp + pad_true
            if is_kneel and m == 0:
                # Boot stretched 85 px forward -> drags box bottom down by +85 px (-0.85 m in stage y)
                box_y = cy_kp + pad_true + 85.0
                k2[fi, m, L_KNE] = [cx - 10, cy_kp - 40, 0.95]
                k2[fi, m, R_KNE] = [cx, cy_kp, 0.95]
                k2[fi, m, L_ANK] = [cx - 20, cy_kp + 80, 0.95]
                k2[fi, m, R_ANK] = [cx + 30, cy_kp - 20, 0.95]
            elif is_kneel:
                k2[fi, m, L_KNE] = [cx - 10, cy_kp - 40, 0.95]
                k2[fi, m, R_KNE] = [cx, cy_kp, 0.95]
                k2[fi, m, L_ANK] = [cx + 5, cy_kp + 5, 0.95]
                k2[fi, m, R_ANK] = [cx + 5, cy_kp - 20, 0.95]
            else:
                k2[fi, m, L_KNE] = [cx - 10, cy_kp - 90, 0.95]
                k2[fi, m, R_KNE] = [cx + 10, cy_kp - 90, 0.95]
                k2[fi, m, L_ANK] = [cx - 10, cy_kp, 0.95]
                k2[fi, m, R_ANK] = [cx + 10, cy_kp, 0.95]
            boxes[tids[m]][fi] = [cx - 50.0, box_y - 240.0, cx + 50.0, box_y, 0.95, float(tids[m])]

    # Bar 2 (frames 16..31) member 0: 4 NaN frames, 2 low-score frames, 2 hidden frames -> 8 valid >= 3.
    k2[16:20, 0, :, :] = np.nan
    k2[20:22, 0, :, 2] = 0.20
    hidden[22:24, 0, :] = True
    # Bar 3 (frames 32..47) member 0: only 2 (< MIN_MEMBER_BAR_FRAMES) valid frames -> whole-bar base_xy fallback.
    k2[34:48, 0, :, :] = np.nan
    assert MIN_MEMBER_BAR_FRAMES == 3

    S = {
        "t": np.arange(n_frames, dtype=np.float64) / 15.0,
        "fps": 15.0,
        "M": M,
        "tids": tids,
        "boxes": boxes,
        "hidden": hidden,
        "member_pieces": [[(m, list(range(n_frames)))] for m in range(M)],
        "counts": [{"bar": b, "count": c} for b in (1, 2, 3) for c in range(1, 9)],
        "beats_in": [True] * 24,
        "beat_idx": [i * 2 for i in range(24)],
    }

    with tempfile.TemporaryDirectory() as tmp:
        ana_p = Path(tmp) / "analysis.json"
        ana_p.write_text(
            json.dumps({"floor": {"imagePoints": img_pts, "stagePoints": stg_pts, "method": "manual-4pt"}}),
            encoding="utf-8",
        )
        rep_box = analyze_session("syn_000-010", S, W, H_px, ana_p, kneel_bars=set())
        b1_box = next(b for b in rep_box["bars"] if b["bar"] == 1)
        b2_box = next(b for b in rep_box["bars"] if b["bar"] == 2)
        assert b1_box["verdict"] == "symmetric"
        assert b2_box["verdict"] == "broken_symmetry" and b2_box["worst_offender"]["offset_m"] >= 0.80

        # With kneel_bars={2, 3}:
        # - bar 1 is BIT-IDENTICAL
        # - bar 2 becomes symmetric (partial NaN/low-score/hidden frames are NaN'd, never mixed with base_xy!)
        # - bar 3 falls back to base_xy for member 0 (only 2 valid 2D frames < 3) -> still broken_symmetry!
        rep_kn = analyze_session("syn_000-010", S, W, H_px, ana_p, k2=k2, kneel_bars={2, 3})
        b1_kn = next(b for b in rep_kn["bars"] if b["bar"] == 1)
        b2_kn = next(b for b in rep_kn["bars"] if b["bar"] == 2)
        b3_kn = next(b for b in rep_kn["bars"] if b["bar"] == 3)
        assert b1_kn == b1_box
        assert rep_kn["noise"] == rep_box["noise"]
        assert b2_kn["verdict"] == "symmetric" and b2_kn["worst_offender"] is None, b2_kn
        assert not b2_kn["moving"], b2_kn
        assert b3_kn["verdict"] == "broken_symmetry" and b3_kn["worst_offender"]["offset_m"] >= 0.80, b3_kn

        # Direct array check on project_kneel_floor_points:
        H_mat = np.array([[10.0, 0.0, -5.0], [0.0, -10.0, 7.0], [0.0, 0.0, 1.0]], dtype=np.float64)
        base_xy = project_members_to_floor(S, H_mat, W, H_px)
        bars_map = {1: list(range(0, 16, 2)), 2: list(range(16, 32, 2)), 3: list(range(32, 48, 2))}
        kneel_xy = project_kneel_floor_points(S, H_mat, W, H_px, k2, bars_map, {2, 3}, base_xy)
        # Bar 1 untouched (bit-identical)
        assert np.array_equal(base_xy[:16], kneel_xy[:16])
        # Bar 2 member 0: invalid frames 16..23 MUST be NaN (not base_xy), valid frames 24..30 finite!
        assert np.isnan(kneel_xy[16:24, 0]).all(), kneel_xy[16:24, 0]
        assert np.isfinite(kneel_xy[24:31, 0]).all(), kneel_xy[24:31, 0]
        # Bar 3 member 0: only 2 valid frames (< 3) -> whole bar [32:47] identical to base_xy!
        assert np.array_equal(kneel_xy[32:47, 0], base_xy[32:47, 0])
        eb2 = evaluate_bar(2, bars_map[2], kneel_xy, S["t"], rep_kn["noise"])
        assert eb2["verdict"] == "symmetric"
        pair_14 = next(p for p in eb2["pairs"] if {p["left"], p["right"]} == {1, 4})
        assert abs(pair_14["dy_m"]) < 1e-6, pair_14

    print("  [PASS] kneel 2D floor points (score>=0.3, hidden mask, partial NaN unmixed, <3 fallback, standing bit-identical)")


def test_window_and_model_guards() -> None:
    # 1. _load_cached_kneel_bars must check sheet['window'] == wid.
    old_root = os.environ.get("KC_MEDIA_ROOT")
    with tempfile.TemporaryDirectory() as tmp:
        os.environ["KC_MEDIA_ROOT"] = tmp
        try:
            sheet_p = Path(tmp) / "library" / "vidA" / "sheet.json"
            sheet_p.parent.mkdir(parents=True, exist_ok=True)
            counts = [
                {"bar": 7, "count": c, "cells": {"1": {"leg": "kneel"}, "2": {"leg": "kneel"}}}
                for c in range(1, 5)
            ]
            sheet_p.write_text(
                json.dumps({"window": "vidA_000-050", "counts": counts}),
                encoding="utf-8",
            )
            assert _load_cached_kneel_bars("vidA_010-090") == set()
            assert _load_cached_kneel_bars("vidA_000-050") == {7}
        finally:
            if old_root is None:
                os.environ.pop("KC_MEDIA_ROOT", None)
            else:
                os.environ["KC_MEDIA_ROOT"] = old_root

    # 2. _load_session_k2 glob fallback must check tids == S['tids'], else return None.
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        kp_wrong = np.ones((4, 2, 25, 3), dtype=np.float32) * 111.0
        kp_right = np.ones((4, 2, 25, 3), dtype=np.float32) * 222.0
        np.savez(d / "pose_aaa+stab.npz", kp=kp_wrong, tids=np.array([99, 100]))
        S_nomatch = {"d": d, "M": 2, "tids": [1, 2], "member_cols": [[0], [1]]}
        assert _load_session_k2(S_nomatch) is None

        np.savez(d / "pose_zzz+stab.npz", kp=kp_right, tids=np.array([1, 2]))
        got = _load_session_k2(S_nomatch)
        assert got is not None and float(got[0, 0, 0, 0]) == 222.0
    print("  [PASS] window-ID and tids guards (_load_cached_kneel_bars, _load_session_k2)")


def main() -> None:
    print("=== Formation Evaluation Tests (formfix2) ===")
    test_sheet_verdict_mapping()
    test_build_sheet_formation_end_to_end()
    test_kneel_bar_detection()
    test_kneel_support_point_and_projection()
    test_window_and_model_guards()
    print("ALL FORMATION EVAL TESTS PASSED")


if __name__ == "__main__":
    main()
