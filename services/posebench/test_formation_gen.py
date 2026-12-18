"""Unit and integration tests for phrase-first formation variety and travel arm clearance (gen-formation).

Covers:
  1. Default path (`arm_clear=False`) stays bit-identical for formation_coords and plan_formation.
  2. `three_rows` with even member count under `arm_clear=True` widens only the front-row centre pair to 1.80 m
     without increasing stage half-width, preserving symmetry and x-ordering.
  3. Per-member-pair 3D capsule clearance check (`travel_clashing_pairs`, `travel_pair_arm_clear`) and selective
     travel-event arm replacement (replaces clashing travel events with capsule-clean narrow shapes; leaves
     already-clean travel events and all in-place counts untouched; keeps 0 arm/leg rule violations).
  4. Variety & real-range FC rate under `arm_clear=True`: `inv_v` appears in starts and transitions, consecutive
     4-count `fixed_slots` and non-kneel count-1 slots expand to 8 counts when needed, kneel halves are protected,
     and 200-seed FC rate stays within the real squad range.

usage:
  $env:KC_MEDIA_ROOT="$env:USERPROFILE\\Desktop\\github\\KC-local"
  uv --project services/posebench run python -W ignore services/posebench/test_formation_gen.py
"""

from __future__ import annotations

import copy
import itertools
from collections import Counter

import numpy as np

import canon_grammar as cg


def _make_stand_routine(n_bars: int = 8, pair: tuple[str, str] = ("T side", "T side")) -> list[list[dict]]:
    return [
        [
            {"pair": pair, "move": "hold", "leg": "stand", "leg_side": None, "jump": False}
            for _ in range(8)
        ]
        for _ in range(n_bars)
    ]


def _make_toy_model() -> dict:
    """Small deterministic arm grammar model matching real allowed transitions among travel shapes."""
    allowed = {
        "hand on hip": {"hand on hip", "fist at chest", "T side", "high diagonal out", "low diagonal out"},
        "fist at chest": {"hand on hip", "fist at chest", "over face", "T side", "high diagonal out", "low diagonal out"},
        "over face": {"hand on hip", "fist at chest", "over face", "up", "T side", "high diagonal out", "low diagonal out"},
        "up": {"hand on hip", "over face", "up", "front low", "T side"},
        "front low": {"hand on hip", "up", "front low", "T side", "high diagonal out", "low diagonal out"},
        "T side": {"hand on hip", "fist at chest", "over face", "T side", "high diagonal out", "low diagonal out"},
        "high diagonal out": {"hand on hip", "fist at chest", "over face", "T side", "high diagonal out", "low diagonal out"},
        "low diagonal out": {"hand on hip", "over face", "T side", "high diagonal out", "low diagonal out"},
    }
    pairs = Counter({
        ("hand on hip", "hand on hip"): 320,
        ("T side", "T side"): 162,
        ("low diagonal out", "low diagonal out"): 131,
        ("high diagonal out", "high diagonal out"): 92,
        ("over face", "over face"): 58,
        ("front low", "front low"): 42,
        ("up", "up"): 37,
        ("hand on hip", "fist at chest"): 35,
        ("fist at chest", "hand on hip"): 32,
        ("fist at chest", "fist at chest"): 13,
    })
    return {"allowed": allowed, "pairs": pairs, "step": {}}


def test_default_path_unchanged() -> None:
    # Default formation_coords (arm_clear=False) must keep original coordinates
    tr8 = cg.formation_coords("three_rows", 8)
    assert abs((tr8[4][0] - tr8[3][0]) - 1.624) < 1e-6, tr8
    v8 = cg.formation_coords("v_shape", 8)
    assert abs((v8[4][0] - v8[3][0]) - 1.560) < 1e-6, v8
    sl8 = cg.formation_coords("single_line", 8)
    assert abs((sl8[1][0] - sl8[0][0]) - 1.050) < 1e-6, sl8

    # Default plan_formation (arm_clear=False) never starts in inv_v and does not expand fixed_slots
    bars = list(range(1, 9))
    sec = {b: ("V" if b <= 4 else "C", (b - 1) % 4) for b in bars}
    for s in range(1, 31):
        r = _make_stand_routine(8)
        ts = [(2, 0, 4), (5, 0, 4)]
        f = cg.plan_formation(
            np.random.default_rng(s), {"pairs": {}}, r, bars, sec,
            n_members=8, dur_min=0.41, fixed_slots=ts, simplify_arms=False, arm_clear=False,
        )
        assert f["start_formation"] != "inv_v", f"default path started in inv_v on seed {s}"
        assert all(ev["n_counts"] == 4 for ev in f["events"]), f"default path expanded fixed_slots: {f['events']}"
        assert all(c["pair"] == ("T side", "T side") for bar in r for c in bar), "default path altered arms with simplify_arms=False"
    print("  [PASS] default path (arm_clear=False) unchanged")


def test_three_rows_even_arm_clear() -> None:
    for n in (4, 6, 8, 10, 12):
        base = cg.formation_coords("three_rows", n, arm_clear=False)
        ac = cg.formation_coords("three_rows", n, arm_clear=True)
        # Front-row centre pair gap >= 1.80 m (n=4,6 delegate to two_rows with 1.92 m; n>=8 widened to 1.80 m)
        gap_ac = ac[n // 2][0] - ac[n // 2 - 1][0]
        assert gap_ac >= 2.0 * cg.THREE_ROWS_ARM_CLEAR_INNER_M - 1e-6, (n, gap_ac, ac)
        if n >= 8:
            assert abs(gap_ac - 2.0 * cg.THREE_ROWS_ARM_CLEAR_INNER_M) < 1e-6, (n, gap_ac, ac)
            assert ac[n // 2][1] == ac[n // 2 - 1][1] == 0.70, (n, ac)
        else:
            assert ac == cg.formation_coords("two_rows", n, arm_clear=True), (n, ac)
        # Stage half-width must NOT increase
        w_base = max(abs(x) for x, _ in base)
        w_ac = max(abs(x) for x, _ in ac)
        assert w_ac <= w_base + 1e-9, (n, w_base, w_ac)
        # Strict left-to-right x-ordering and exact mirror symmetry
        xs = [x for x, _ in ac]
        assert all(xs[i] < xs[i + 1] for i in range(n - 1)), (n, xs)
        for m in range(n // 2):
            assert abs(ac[m][0] + ac[n - 1 - m][0]) < 1e-6 and abs(ac[m][1] - ac[n - 1 - m][1]) < 1e-6, (n, m, ac)
        # Outer members (other than front centre pair) stay unchanged
        for idx in range(n):
            if idx not in (n // 2 - 1, n // 2):
                assert ac[idx] == base[idx], (n, idx, ac[idx], base[idx])

    # Odd n three_rows stays symmetric and strictly ordered; two_rows stays unchanged
    for n in (7, 9, 11):
        ac = cg.formation_coords("three_rows", n, arm_clear=True)
        xs = [x for x, _ in ac]
        assert all(xs[i] < xs[i + 1] for i in range(n - 1)), (n, xs)
        assert abs(ac[n // 2][0]) < 1e-6
    assert cg.formation_coords("two_rows", 8, arm_clear=True) == cg.formation_coords("two_rows", 8, arm_clear=False)
    print("  [PASS] three_rows even-n (4,6,8,10,12) arm_clear (centre gap >= 1.80 m, unchanged stage width)")


def test_capsule_geometry_and_per_pair_travel_check() -> None:
    # Exact 3D seg-seg distance check against brute force
    rng = np.random.default_rng(7)
    p0 = rng.normal(size=(80, 3))
    p1 = p0 + rng.normal(scale=0.5, size=(80, 3))
    q0 = rng.normal(size=(80, 3))
    q1 = q0 + rng.normal(scale=0.5, size=(80, 3))
    q1[:10] = q0[:10] + (p1[:10] - p0[:10]) * 0.6  # parallel
    p1[10:20] = p0[10:20]  # degenerate
    exact = cg._seg_seg_dist_3d(p0, p1, q0, q1)
    ts = np.linspace(0.0, 1.0, 81)
    for k in range(40):
        ps = p0[k] + np.outer(ts, p1[k] - p0[k])
        qs = q0[k] + np.outer(ts, q1[k] - q0[k])
        bf = float(np.linalg.norm(ps[:, None, :] - qs[None, :, :], axis=-1).min())
        assert exact[k] <= bf + 1e-6 and bf - exact[k] < 0.03, (k, exact[k], bf)

    # Formation-change crossing pairs (two_rows -> v_shape): wide arms clash on (2,3)/(6,7); narrow arms clean
    c_two = cg.formation_coords("two_rows", 8, arm_clear=True)
    c_v = cg.formation_coords("v_shape", 8, arm_clear=True)
    c_inv = cg.formation_coords("inv_v", 8, arm_clear=True)
    c_three = cg.formation_coords("three_rows", 8, arm_clear=True)

    cl_t = cg.travel_clashing_pairs(c_two, c_v, ("T side", "T side"))
    assert (2, 3) in cl_t and (6, 7) in cl_t, cl_t
    cl_hd = cg.travel_clashing_pairs(c_two, c_v, ("high diagonal out", "high diagonal out"))
    assert (2, 3) in cl_hd and (6, 7) in cl_hd, cl_hd
    for narrow_p in (
        ("hand on hip", "hand on hip"),
        ("fist at chest", "fist at chest"),
        ("up", "up"),
        ("front low", "front low"),
    ):
        assert cg.travel_pair_arm_clear(c_two, c_v, narrow_p), f"{narrow_p} should be clean on two_rows->v_shape"

    # Unison shifts under yaw envelope (-25, 0, +25) + 4.5 cm margin:
    # inv_v wing neighbours (1,2),(2,3),(3,4) sit on a 21.5 deg diagonal -> T side and high diagonal out clash under yaw
    c_inv_sh = cg.formation_coords("inv_v", 8, x_shift=0.80, arm_clear=True)
    cl_inv_t = cg.travel_clashing_pairs(c_inv, c_inv_sh, ("T side", "T side"))
    assert (1, 2) in cl_inv_t and (2, 3) in cl_inv_t and (3, 4) in cl_inv_t, cl_inv_t
    cl_inv_hd = cg.travel_clashing_pairs(c_inv, c_inv_sh, ("high diagonal out", "high diagonal out"))
    assert (1, 2) in cl_inv_hd and (2, 3) in cl_inv_hd and (3, 4) in cl_inv_hd, cl_inv_hd
    for narrow_p in (
        ("hand on hip", "hand on hip"),
        ("fist at chest", "fist at chest"),
        ("up", "up"),
        ("front low", "front low"),
    ):
        assert cg.travel_pair_arm_clear(c_inv, c_inv_sh, narrow_p), f"{narrow_p} should be clean on inv_v shift"
    # three_rows / two_rows shift: T side clashes, high/low diagonal holds are clean,
    # but a sign-changing snap (high diagonal out -> hand on hip) sweeps through horizontal T side and is caught
    c_three_sh = cg.formation_coords("three_rows", 8, x_shift=0.80, arm_clear=True)
    assert cg.travel_pair_arm_clear(c_three, c_three_sh, ("high diagonal out", "high diagonal out"))
    c_two_sh = cg.formation_coords("two_rows", 8, x_shift=0.80, arm_clear=True)
    cl_two_sh = cg.travel_clashing_pairs(c_two, c_two_sh, ("T side", "T side"))
    assert (4, 5) in cl_two_sh and (2, 4) in cl_two_sh, cl_two_sh
    assert cg.travel_pair_arm_clear(c_two, c_two_sh, ("high diagonal out", "high diagonal out"))
    # Sweep checks on sign-changing snaps (internal and entry/exit boundaries)
    assert not cg.travel_seq_arm_clear(
        c_two, c_two_sh,
        [("high diagonal out", "high diagonal out"), ("hand on hip", "hand on hip")],
    ), "internal sign-changing snap high_diag->hip should be flagged via T-side sweep"
    assert not cg.travel_seq_arm_clear(
        c_two, c_two_sh,
        [("hand on hip", "hand on hip"), ("hand on hip", "hand on hip")],
        prev_pair=("high diagonal out", "high diagonal out"),
    ), "entry sign-changing snap high_diag->hip should be flagged via T-side sweep"
    assert not cg.travel_seq_arm_clear(
        c_two, c_two_sh,
        [("high diagonal out", "high diagonal out"), ("high diagonal out", "high diagonal out")],
        next_pair=("hand on hip", "hand on hip"),
    ), "exit sign-changing snap high_diag->hip should be flagged via T-side sweep"
    assert cg.travel_seq_arm_clear(
        c_two, c_two_sh,
        [("low diagonal out", "low diagonal out"), ("hand on hip", "hand on hip")],
        prev_pair=("hand on hip", "hand on hip"),
        next_pair=("low diagonal out", "low diagonal out"),
    ), "same-sign low_diag <-> hip snap should stay clean on two_rows shift"
    print("  [PASS] 3D capsule geometry, yaw union, sweep detection & per-pair travel clearance")


def test_selective_travel_arm_fix_and_rules() -> None:
    model = _make_toy_model()
    # Legal 2-bar routine where bar 1 half 1 (counts 8..11) is a travel half-bar with wide T/high-diag arms
    bar0_arms = [
        ("hand on hip", "hand on hip"),
        ("T side", "T side"),
        ("T side", "T side"),
        ("high diagonal out", "high diagonal out"),
        ("high diagonal out", "high diagonal out"),
        ("low diagonal out", "low diagonal out"),
        ("low diagonal out", "low diagonal out"),
        ("hand on hip", "hand on hip"),
    ]
    bar1_arms = [
        ("T side", "T side"),
        ("T side", "T side"),
        ("high diagonal out", "high diagonal out"),
        ("high diagonal out", "high diagonal out"),
        ("hand on hip", "hand on hip"),
        ("low diagonal out", "low diagonal out"),
        ("low diagonal out", "low diagonal out"),
        ("T side", "T side"),
    ]
    base_routine = [
        [{"pair": p, "move": "snap", "leg": "stand", "leg_side": None, "jump": False} for p in bar0_arms],
        [{"pair": p, "move": "snap", "leg": "stand", "leg_side": None, "jump": False} for p in bar1_arms],
    ]
    # 1) Clean travel (two_rows shift with same-sign low_diag/hip holds): must NOT modify travel arms
    clean_bar1_arms = [
        ("low diagonal out", "low diagonal out"),
        ("low diagonal out", "low diagonal out"),
        ("hand on hip", "hand on hip"),
        ("low diagonal out", "low diagonal out"),
        ("hand on hip", "hand on hip"),
        ("low diagonal out", "low diagonal out"),
        ("low diagonal out", "low diagonal out"),
        ("T side", "T side"),
    ]
    r_clean = [
        [{"pair": p, "move": "snap", "leg": "stand", "leg_side": None, "jump": False} for p in bar0_arms],
        [{"pair": p, "move": "snap", "leg": "stand", "leg_side": None, "jump": False} for p in clean_bar1_arms],
    ]
    c_two = cg.formation_coords("two_rows", 8, 0.0, arm_clear=True)
    c_two_sh = cg.formation_coords("two_rows", 8, 0.80, arm_clear=True)
    changed_clean = cg._fix_travel_event_arms_arm_clear(
        np.random.default_rng(1), model, r_clean, 8, 12, c_two, c_two_sh,
    )
    assert not changed_clean, "clean two_rows shift travel arms should stay untouched"
    assert [c["pair"] for c in r_clean[1][:4]] == clean_bar1_arms[:4]

    # 2) Clashing travel (two_rows -> v_shape): must replace ONLY counts 8..11 with capsule-clean narrow arms
    #    and preserve an existing circle / swing move at c1 (count 12 = r_clash[1][4])
    c_v = cg.formation_coords("v_shape", 8, 0.0, arm_clear=True)
    for keep_move in ("circle", "swing"):
        r_clash = copy.deepcopy(base_routine)
        r_clash[1][4]["move"] = keep_move
        changed_clash = cg._fix_travel_event_arms_arm_clear(
            np.random.default_rng(1), model, r_clash, 8, 12, c_two, c_v,
        )
        assert changed_clash, "clashing two_rows->v_shape travel arms must be replaced"
        assert r_clash[1][4]["move"] == keep_move, f"c1 {keep_move} move should be preserved, got {r_clash[1][4]['move']}"
        # Non-travel counts stay untouched
        assert [c["pair"] for c in r_clash[0]] == bar0_arms
        assert [c["pair"] for c in r_clash[1][4:]] == bar1_arms[4:]
        # Every replaced count passes capsule check and full routine keeps 0 arm rule violations
        for c in r_clash[1][:4]:
            assert cg.travel_pair_arm_clear(c_two, c_v, c["pair"], margin_m=0.0), c["pair"]
        chk = cg.check(model, r_clash)
        assert chk["disallowed_steps"] == 0 and chk["arm_rule_violations"] == 0, chk
        assert chk.get("disallowed_leg_steps", 0) == 0, chk

    # 3) Beam search bar1 suffix awareness: suffix has 2 HIP_PAIRs and a 3-count run of fist_at_chest,
    #    plus only 2 distinct pairs in suffix -> beam must respect MAX_BAR_HIP, forward MAX_HOLD, and MIN_BAR_PAIRS
    bar1_tight_suf = [
        ("T side", "T side"),
        ("T side", "T side"),
        ("high diagonal out", "high diagonal out"),
        ("high diagonal out", "high diagonal out"),
        ("fist at chest", "fist at chest"),
        ("fist at chest", "fist at chest"),
        ("hand on hip", "hand on hip"),
        ("hand on hip", "hand on hip"),
    ]
    r_suf = [
        [{"pair": p, "move": "snap", "leg": "stand", "leg_side": None, "jump": False} for p in bar0_arms],
        [{"pair": p, "move": "snap", "leg": "stand", "leg_side": None, "jump": False} for p in bar1_tight_suf],
    ]
    changed_suf = cg._fix_travel_event_arms_arm_clear(
        np.random.default_rng(2), model, r_suf, 8, 12, c_two, c_v,
    )
    assert changed_suf, "beam search must succeed with tight bar1 suffix (2 HIP_PAIRs + run into suffix)"
    chk_suf = cg.check(model, r_suf)
    assert chk_suf["disallowed_steps"] == 0 and chk_suf["arm_rule_violations"] == 0, chk_suf
    assert sum(c["pair"] == cg.HIP_PAIR for c in r_suf[1]) <= cg.MAX_BAR_HIP
    assert len({c["pair"] for c in r_suf[1]}) >= cg.MIN_BAR_PAIRS
    print("  [PASS] selective per-pair travel arm replacement (suffix rules, circle/swing at c1, untouched counts)")


def test_variety_inv_v_expansion_and_fc_rate() -> None:
    model = _make_toy_model()
    bars = list(range(1, 9))
    sec = {b: ("V" if b <= 4 else "C", (b - 1) % 4) for b in bars}
    dur_min = 64 * 0.383 / 60.0

    # 1) 200-seed sweep for n=8 under arm_clear=True with fixed_slots (matching --phrase-first)
    starts = Counter()
    bar_forms = Counter()
    fc_endpoints = Counter()
    ev_tot = fc_tot = 0
    for s in range(1, 201):
        rng_form = np.random.default_rng(np.random.SeedSequence([s, 1007]))
        s_slot = int(rng_form.integers(0, 2**32 - 1))
        ts = cg.plan_travel_slots(np.random.default_rng(s_slot), bars, sec, n_members=8, dur_min=dur_min)
        r = _make_stand_routine(8, pair=("hand on hip", "hand on hip"))
        # Give r a valid 3-pair repeating pattern so check(model, r) starts at (0,0,0,0)
        pat = [
            ("hand on hip", "hand on hip"),
            ("T side", "T side"),
            ("T side", "T side"),
            ("high diagonal out", "high diagonal out"),
            ("high diagonal out", "high diagonal out"),
            ("low diagonal out", "low diagonal out"),
            ("low diagonal out", "low diagonal out"),
            ("hand on hip", "hand on hip"),
        ]
        for bar in r:
            for k, p in enumerate(pat):
                bar[k]["pair"] = p
        f = cg.plan_formation(
            rng_form, model, r, bars, sec,
            n_members=8, dur_min=dur_min, fixed_slots=ts, simplify_arms=False, arm_clear=True,
        )
        cf = cg.check_formation(f, dur_min=dur_min)
        assert cf["mirrored_pair_violations"] == 0, cf
        assert cf["collision_violations"] == 0, cf
        assert cf["step_violations"] == 0, cf
        assert cf["max_m_per_count"] <= cg.TRAVEL_MAX_STEP_M + 1e-6, cf
        assert cf["min_pair_dist_m"] is None or cf["min_pair_dist_m"] >= 0.60, cf
        assert f["start_formation"] != "single_line"
        assert all(ev["to_formation"] != "single_line" for ev in f["events"])

        starts[f["start_formation"]] += 1
        ev_tot += cf["events"]
        fc_tot += cf["formation_changes"]
        for ev in f["events"]:
            if ev["kind"] == "formation_change":
                fc_endpoints[ev["from_formation"]] += 1
                fc_endpoints[ev["to_formation"]] += 1
        for bar in r:
            if sum(1 for c in bar if c.get("travel")) < 4:
                bar_forms[bar[0]["formation"]] += 1

    fc_per_bar = fc_tot / (200 * 8)
    assert starts["inv_v"] >= 5, f"inv_v should appear in starts, got {dict(starts)}"
    assert fc_endpoints["inv_v"] >= 3, f"inv_v should be reachable in transitions, got {dict(fc_endpoints)}"
    assert set(bar_forms.keys()) == {"two_rows", "v_shape", "inv_v", "three_rows"}, dict(bar_forms)
    assert 0.015 <= fc_per_bar <= 0.050, f"200-seed fc_per_bar={fc_per_bar:.4f} outside real range"

    # 2) Hand-written adjacent fixed_slots must NEVER produce back-to-back travel with 0 rest
    for label_ts, ts_pair in (("same-bar", [(2, 0, 4), (2, 1, 4)]), ("cross-bar", [(2, 1, 4), (3, 0, 4)])):
        for s in range(1, 40):
            r = _make_stand_routine(8)
            f = cg.plan_formation(
                np.random.default_rng(s), {"pairs": {}}, r, bars, sec,
                n_members=8, dur_min=dur_min, fixed_slots=ts_pair, simplify_arms=False, arm_clear=True,
            )
            cf = cg.check_formation(f, dur_min=dur_min)
            assert cf["mirrored_pair_violations"] == 0 and cf["collision_violations"] == 0 and cf["step_violations"] == 0, cf
            evs = f["events"]
            for e0, e1 in itertools.pairwise(evs):
                assert e1["count_start"] >= e0["count_end"] + 4, (
                    f"{label_ts} adjacent fixed_slots had <4 counts rest: {evs}"
                )

    # 3) Repeated-section guard: Case B must NEVER expand a bar that repeats an earlier written section (chorus)
    sec_rep = {b: ("C", (b - 1) % 4) for b in bars}  # bars 5..8 repeat bars 1..4
    for s in range(1, 50):
        r = _make_stand_routine(8)
        f = cg.plan_formation(
            np.random.default_rng(s), {"pairs": {}}, r, bars, sec_rep,
            n_members=8, dur_min=dur_min, fixed_slots=[(4, 0, 4)], simplify_arms=False, arm_clear=True,
        )
        assert all(ev["n_counts"] == 4 for ev in f["events"]), f"Case B expanded repeated-section bar: {f['events']}"

    # 4) Kneel protection: a count-1 4-count slot followed by a kneel half must NEVER expand over the kneel
    for s in range(1, 50):
        r = _make_stand_routine(8)
        for j in range(4, 8):
            r[2][j]["leg"] = "kneel"
        f = cg.plan_formation(
            np.random.default_rng(s), {"pairs": {}}, r, bars, sec,
            n_members=8, dur_min=dur_min, fixed_slots=[(2, 0, 4)], simplify_arms=False, arm_clear=True,
        )
        assert all(ev["n_counts"] == 4 for ev in f["events"]), f"expanded over kneel half: {f['events']}"
        assert all(r[2][j]["leg"] == "kneel" and not r[2][j]["travel"] for j in range(4, 8))

    print(
        f"  [PASS] variety & FC calibration (200 seeds: fc/bar={fc_per_bar:.4f}, "
        f"starts={dict(starts)}, fc_endpoints={dict(fc_endpoints)})"
    )


def main() -> None:
    print("Running gen-formation tests...")
    test_default_path_unchanged()
    test_three_rows_even_arm_clear()
    test_capsule_geometry_and_per_pair_travel_check()
    test_selective_travel_arm_fix_and_rules()
    test_variety_inv_v_expansion_and_fc_rate()
    print("\nALL GEN-FORMATION TESTS PASSED.")


if __name__ == "__main__":
    main()
