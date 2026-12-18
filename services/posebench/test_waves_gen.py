"""Unit and integration tests for optional wave (파도타기) 8-counts in --phrase-first generation.

Covers:
  1. Default path (`arm_clear=False`) stays bit-identical and never emits a wave.
  2. Phrase-first `wave="off"` never emits a wave, and `wave="off"` vs `wave="auto"/"on"` keeps
     formations and travel plans identical.
  3. Length-scaled rarity (`wave_auto_prob`), at most one wave per routine, stationary/no-kneel/no-jump/
     no-repeated-section guards, `n_members < 3` guard, `bend_path` cross-pair + entry/exit unison snap
     3D capsule clearance, next-bar travel exit re-check, and 0 arm/leg/formation rule violations.
  4. Wave metadata (`template="wave"`, `second_half="wave"`, cleared `phrase_ref`/`snap_hold_frac`),
     wave summary in `generate4.sheet()` (no filler per-count snaps), and clean `routine.json` notation.
  5. Per-member arm timing (`wave_member_arm_tracks`, `compose_wave_keypoints`, `blend_wave_boundary_params`):
     `ValueError` on `max_u_end > 8`, next-C1 `circle`/`swing` guard, entry hold before turn, exact unison
     by count 1 of next bar, no overlap with next-bar travel overrides, boundary param pinning, and exact
     `wave.find_waves` detection across `M in (3, 4, 5, 6, 7, 8, 9, 10)` and `0.5`/`0.75`/`1.0` beat steps
     (including `M=9..10` step `1.0` reject/fallback).
  6. Real `--phrase-first` integration (when `phrases.json` exists): `0.75` and `1.0` beat reachability on
     real 8-member routines, `wave.find_waves`, 0 rule violations, and 0 torso/head penetrations.

usage:
  $env:KC_MEDIA_ROOT="$env:USERPROFILE\\Desktop\\github\\KC-local"
  uv --project services/posebench run python -W ignore services/posebench/test_waves_gen.py
"""

from __future__ import annotations

import copy
import os
import wave as wave_mod
from collections import Counter
from pathlib import Path

import numpy as np

import canon_grammar as cg
import generate4 as gen4
from cheer_canon import STRAIGHT
from notation import from_el_az


def _make_toy_model() -> dict:
    """Deterministic cheer arm grammar model with capsule-clean high-contrast shapes."""
    allowed = {
        "hand on hip": {"hand on hip", "fist at chest", "T side", "high diagonal out", "low diagonal out", "up"},
        "fist at chest": {"hand on hip", "fist at chest", "over face", "T side", "high diagonal out", "low diagonal out"},
        "over face": {"hand on hip", "fist at chest", "over face", "up", "T side", "high diagonal out", "low diagonal out"},
        "up": {"hand on hip", "over face", "up", "front low", "T side"},
        "front low": {"hand on hip", "up", "front low", "T side", "high diagonal out", "low diagonal out"},
        "down": {"hand on hip", "up", "down"},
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
        ("fist at chest", "fist at chest"): 13,
        ("down", "down"): 7,
        ("hand on hip", "fist at chest"): 35,
        ("fist at chest", "hand on hip"): 32,
    })
    step = {a: {b: 1.0 / len(vs) for b in vs} for a, vs in allowed.items()}
    return {"allowed": allowed, "pairs": pairs, "step": step}


def _make_legal_routine(n_bars: int = 8) -> list[list[dict]]:
    # Varied legal bars with both hand-on-hip and upright boundary poses (matching real phrase-first routines)
    pat_a = [
        ("hand on hip", "hand on hip"),
        ("T side", "T side"),
        ("T side", "T side"),
        ("high diagonal out", "high diagonal out"),
        ("high diagonal out", "high diagonal out"),
        ("over face", "over face"),
        ("up", "up"),
        ("front low", "front low"),
    ]
    pat_b = [
        ("up", "up"),
        ("front low", "front low"),
        ("front low", "front low"),
        ("hand on hip", "hand on hip"),
        ("T side", "T side"),
        ("low diagonal out", "low diagonal out"),
        ("low diagonal out", "low diagonal out"),
        ("hand on hip", "hand on hip"),
    ]
    pat_c = [
        ("front low", "front low"),
        ("up", "up"),
        ("hand on hip", "hand on hip"),
        ("T side", "T side"),
        ("high diagonal out", "high diagonal out"),
        ("over face", "over face"),
        ("up", "up"),
        ("front low", "front low"),
    ]
    pats = (pat_a, pat_c, pat_b)
    return [
        [
            {
                "pair": p,
                "move": "snap",
                "template": "phrase",
                "second_half": "repeat" if j >= 4 else None,
                "phrase_ref": {"id": f"dummy_{bi}_{j // 4}"},
                "snap_hold_frac": 0.62,
                "leg": "stand",
                "leg_side": None,
                "jump": False,
            }
            for j, p in enumerate(pats[bi % 3])
        ]
        for bi in range(n_bars)
    ]


def _toy_shape_fn(name: str, _vocab: dict) -> dict:
    if name in STRAIGHT:
        el, az = STRAIGHT[name]
        u = from_el_az(el, az)
        return {"name": name, "kind": "straight", "u": u, "f": u}
    u, f = cg._canonical_arm_uf(name)
    return {"name": name, "kind": "bent", "u": u, "f": f}


def _run_find_waves_from_dirs(
    dirs: list[dict[str, np.ndarray]],
    coords: list[tuple[float, float]] | list[list[float]],
    beat_t: np.ndarray,
    t_out: np.ndarray,
    bars: list[int],
    fps: float,
) -> list[dict]:
    M = len(dirs)
    F = len(t_out)
    beat_s = float(np.median(np.diff(beat_t)))
    pad = int(np.ceil(beat_s * fps)) + 4
    nan_pad = np.full((pad, 3), np.nan, dtype=np.float64)
    padded_dirs = [
        {k: np.concatenate([v, nan_pad], axis=0) for k, v in d.items()}
        for d in dirs
    ]
    t_pad = np.concatenate([t_out, t_out[-1] + (np.arange(1, pad + 1) / fps)])
    n_counts = len(bars) * 8
    land = np.array([int(np.searchsorted(t_out, beat_t[i], side="left")) for i in range(n_counts)], dtype=int)
    counts = [{"bar": int(bars[i // 8]), "count": (i % 8) + 1} for i in range(n_counts)]
    boxes = {
        m: {
            fi: [float(coords[m][0]) * 100.0 + 500.0 - 20.0, 100.0,
                 float(coords[m][0]) * 100.0 + 500.0 + 20.0, 300.0]
            for fi in range(F)
        }
        for m in range(M)
    }
    S = {
        "fps": fps,
        "beat_s": beat_s,
        "M": M,
        "t": t_pad,
        "beats_in": np.ones(n_counts, dtype=bool),
        "counts": counts,
        "beat_idx": land,
        "dirs": padded_dirs,
        "member_cols": [[m] for m in range(M)],
        "tids": list(range(M)),
        "boxes": boxes,
    }
    return wave_mod.find_waves(S)


def test_default_path_and_formation_equality() -> None:
    model = _make_toy_model()
    bars = list(range(1, 9))
    sec = {b: ("V" if b <= 4 else "C", (b - 1) % 4) for b in bars}
    dur_min = 64 * 0.40 / 60.0
    v_shapes = set(model["allowed"].keys())

    for s in range(1, 21):
        # 1) arm_clear=False (default path): never emits a wave even if wave="on" is passed, bit-identical to wave="off"
        r_off = _make_legal_routine(8)
        r_on = copy.deepcopy(r_off)
        f_off = cg.plan_formation(
            np.random.default_rng(s), model, r_off, bars, sec,
            n_members=8, dur_min=dur_min, simplify_arms=True, arm_clear=False, wave="off",
        )
        f_on = cg.plan_formation(
            np.random.default_rng(s), model, r_on, bars, sec,
            n_members=8, dur_min=dur_min, simplify_arms=True, arm_clear=False, wave="on",
        )
        assert "wave" not in f_off and "wave" not in f_on
        assert f_off == f_on, f"default path differed on seed {s}"
        assert r_off == r_on, f"default path routine differed on seed {s}"

        # 2) arm_clear=True: wave="off" vs wave="on" keeps formation geometry, events, and travel_counts identical
        r_pf_off = _make_legal_routine(8)
        r_pf_on = copy.deepcopy(r_pf_off)
        ts = [(2, 0, 4), (5, 1, 4)]
        f_pf_off = cg.plan_formation(
            np.random.default_rng(s), model, r_pf_off, bars, sec,
            n_members=8, dur_min=dur_min, fixed_slots=ts, simplify_arms=False, arm_clear=True,
            wave="off", valid_shapes=v_shapes,
        )
        f_pf_on = cg.plan_formation(
            np.random.default_rng(s), model, r_pf_on, bars, sec,
            n_members=8, dur_min=dur_min, fixed_slots=ts, simplify_arms=False, arm_clear=True,
            wave="on", valid_shapes=v_shapes,
        )
        assert "wave" not in f_pf_off
        assert all("wave" not in c for bar in r_pf_off for c in bar)
        assert "wave " not in gen4.sheet(r_pf_off, bars)
        for fk in ("n_members", "mirrored_pairs", "center_member", "start_formation",
                   "start_coords", "events", "travel_counts", "per_count_coords"):
            assert f_pf_off[fk] == f_pf_on[fk], f"arm_clear wave='off' vs 'on' changed formation[{fk!r}] on seed {s}"
    print("  [PASS] default path bit-identical & arm_clear wave='off' vs 'on' formation equality")


def test_rarity_guards_metadata_and_clearance() -> None:
    model = _make_toy_model()
    bars = list(range(1, 9))
    sec = {b: ("V" if b <= 4 else "C", (b - 1) % 4) for b in bars}
    dur_min = 64 * 0.40 / 60.0
    v_shapes = set(model["allowed"].keys())

    # 1) L7: length-scaled auto probability check
    p8 = cg.wave_auto_prob(8)
    p24 = cg.wave_auto_prob(24)
    p60 = cg.wave_auto_prob(60)
    assert abs(p8 - (1.0 - (1.0 - cg.WAVE_P_BAR) ** 8)) < 1e-9
    assert p8 < p24 <= cg.WAVE_MAX_PROB and abs(p60 - cg.WAVE_MAX_PROB) < 1e-9

    # 300-seed sweep in auto mode (8 bars -> expected ~9.2% = ~27.6 waves)
    n_waves = 0
    dirs = Counter()
    steps = Counter()
    for s in range(1, 301):
        r = _make_legal_routine(8)
        ts = [(2, 0, 4), (5, 1, 4)]
        for j in range(4):
            r[0][j]["leg"] = "kneel"
        r[7][3]["jump"] = True
        f = cg.plan_formation(
            np.random.default_rng(s), model, r, bars, sec,
            n_members=8, dur_min=dur_min, fixed_slots=ts, simplify_arms=False, arm_clear=True,
            wave="auto", valid_shapes=v_shapes,
        )
        chk = cg.check(model, r)
        cf = cg.check_formation(f, dur_min=dur_min)
        assert chk["disallowed_steps"] == 0 and chk["arm_rule_violations"] == 0, (s, chk)
        assert chk.get("disallowed_leg_steps", 0) == 0, (s, chk)
        assert cf["mirrored_pair_violations"] == 0 and cf["collision_violations"] == 0 and cf["step_violations"] == 0, cf

        wave_bars = [bi for bi, bar in enumerate(r) if any("wave" in c for c in bar)]
        if "wave" in f:
            n_waves += 1
            w = f["wave"]
            bi = w["bar_idx"]
            assert wave_bars == [bi], (wave_bars, bi)
            assert bi not in (0, 2, 5, 7), f"wave placed on kneel/travel/jump bar {bi}"
            assert all(not c.get("travel") and c.get("leg") != "kneel" and not c.get("jump") for c in r[bi])
            # M5: wave metadata, cleared stale refs, summary in sheet(), clean notation serialization
            assert r[bi][0]["template"] == "wave" and r[bi][4]["second_half"] == "wave"
            assert all("phrase_ref" not in c and "snap_hold_frac" not in c for c in r[bi])
            assert cg.wave_phrase_arm_clear(f["per_count_coords"][bi * 8], [tuple(p) for p in w["phrase_pairs"]])
            dirs[w["direction"]] += 1
            steps[w["abs_step_beats"]] += 1

            txt = gen4.sheet(r, bars)
            assert f"[{w['label']}]" in txt and f"1-8  wave: {w['summary']}" in txt, txt
            # Ensure no fake per-count lines appear under the wave bar header
            lines = txt.splitlines()
            hdr_i = next(i for i, ln in enumerate(lines) if ln.startswith(f"bar {w['bar']} "))
            assert lines[hdr_i + 1].startswith("  1-8  wave:"), lines[hdr_i : hdr_i + 3]
            if hdr_i + 2 < len(lines):
                assert lines[hdr_i + 2].startswith("bar "), lines[hdr_i : hdr_i + 4]

            # Serialized notation has no filler shapes beyond the wave phrase
            notat = gen4._serialize_routine_notation(r, f)
            w_notat = notat[bi]
            assert len(w_notat) == 8
            n_ph = len(w["phrase_pairs"])
            for k in range(n_ph):
                assert w_notat[k]["pair"] == w["phrase_pairs"][k]
            for k in range(n_ph, 8):
                assert w_notat[k]["pair"] == w["phrase_pairs"][-1] and w_notat[k]["move"] == "hold"
        else:
            assert wave_bars == []

    rate = n_waves / 300.0
    assert 0.04 <= rate <= 0.16, f"auto wave rate {rate:.3f} far from length-scaled {p8:.3f}"
    assert set(dirs.keys()) == {"left to right", "right to left"}, dict(dirs)
    assert any(st >= 0.75 for st in steps), f"expected >= 0.75 beat steps in auto sweep, got {dict(steps)}"

    # 2) M2: repeated section guard — never place a wave on repeated chorus bars, keep chorus copies identical
    sec_chorus_rep = {
        1: ("C", 0), 2: ("C", 1), 3: ("V", 0), 4: ("V", 1),
        5: ("C", 0), 6: ("C", 1), 7: ("B", 0), 8: ("B", 1),
    }
    for s in range(1, 31):
        r_rep = _make_legal_routine(8)
        r_rep[4] = copy.deepcopy(r_rep[0])
        r_rep[5] = copy.deepcopy(r_rep[1])
        f_rep = cg.plan_formation(
            np.random.default_rng(s), model, r_rep, bars, sec_chorus_rep,
            n_members=8, dur_min=dur_min, fixed_slots=[], simplify_arms=False, arm_clear=True,
            wave="on", valid_shapes=v_shapes,
        )
        assert "wave" in f_rep
        assert f_rep["wave"]["bar_idx"] not in (0, 1, 4, 5), f"wave landed on repeated chorus bar: {f_rep['wave']}"
        assert [c["pair"] for c in r_rep[0]] == [c["pair"] for c in r_rep[4]]
        assert [c["pair"] for c in r_rep[1]] == [c["pair"] for c in r_rep[5]]

    # All bars repeated -> wave="on" returns None cleanly
    sec_all_rep = {b: ("C", (b - 1) % 4) for b in bars}
    r_all_rep = _make_legal_routine(8)
    f_all_rep = cg.plan_formation(
        np.random.default_rng(1), model, r_all_rep, bars, sec_all_rep,
        n_members=8, dur_min=dur_min, fixed_slots=[], simplify_arms=False, arm_clear=True,
        wave="on", valid_shapes=v_shapes,
    )
    assert "wave" not in f_all_rep

    # 3) M3-(2): next-bar C1 circle/swing guard when needs_free_next_c1=True
    for mv_guard in ("circle", "swing"):
        r_circ = _make_legal_routine(4)
        for bi_c in range(1, 4):
            r_circ[bi_c][0]["move"] = mv_guard
        r_circ[3][2]["jump"] = True  # only bars 0, 1, 2 are eligible, and all have next C1 == circle/swing
        f_circ = cg.plan_formation(
            np.random.default_rng(1), model, r_circ, [1, 2, 3, 4], {},
            n_members=8, dur_min=0.21, fixed_slots=[], simplify_arms=False, arm_clear=True,
            wave="off", valid_shapes=v_shapes,
        )
        w_circ = cg.plan_wave(
            np.random.default_rng(1), model, r_circ, f_circ, [1, 2, 3, 4],
            mode="on", step_beats=1.0, direction="left to right", valid_shapes=v_shapes,
        )
        assert w_circ is None, f"step=1.0 should not overwrite next-C1 {mv_guard}: {w_circ}"
        assert all(r_circ[bi_c][0]["move"] == mv_guard for bi_c in range(1, 4))

    # 4) Guard: no eligible bar (all jumps) or n_members < 3 -> None cleanly
    r_all_bad = _make_legal_routine(4)
    for bi in range(4):
        r_all_bad[bi][2]["jump"] = True
    f_bad = cg.plan_formation(
        np.random.default_rng(1), model, r_all_bad, [1, 2, 3, 4], {},
        n_members=8, dur_min=0.21, fixed_slots=[], simplify_arms=False, arm_clear=True, wave="on",
    )
    assert "wave" not in f_bad

    r_small = _make_legal_routine(4)
    f_small = cg.plan_formation(
        np.random.default_rng(1), model, r_small, [1, 2, 3, 4], {},
        n_members=2, dur_min=0.21, fixed_slots=[], simplify_arms=False, arm_clear=True, wave="on",
    )
    assert "wave" not in f_small

    # 5) M4: bend_path mid-pose capsule check (forward sweep, cross-phase detour, and entry/exit unison snap filter)
    v8 = cg.formation_coords("v_shape", 8, arm_clear=True)
    two8 = cg.formation_coords("two_rows", 8, arm_clear=True)
    assert not cg.wave_phrase_arm_clear(v8, [("T side", "T side"), ("hand on hip", "hand on hip")])
    assert cg.wave_phrase_arm_clear(v8, [("front low", "front low"), ("up", "up"), ("front low", "front low")])
    assert not cg.wave_phrase_arm_clear(v8, [("front low", "front low"), ("up", "up"), ("hand on hip", "hand on hip")])
    assert cg.wave_phrase_arm_clear(two8, [("front low", "front low"), ("up", "up"), ("hand on hip", "hand on hip")])
    # Close front-back pair (0.72 m z-gap): front high -> front low sweeps straight forward z~0.69 m and clashes
    close_fb = [(0.0, 0.0), (0.0, 0.72)]
    assert cg._unison_snap_clash_count(close_fb, ("front high", "front high"), ("front low", "front low")) > 0
    assert not cg.wave_phrase_arm_clear(close_fb, [("front high", "front high"), ("front low", "front low")])
    # Entry/exit unison snap hard filter rejects clashing exit into wide next_pair when max_exit_clashes=0
    inv8 = cg.formation_coords("inv_v", 8, arm_clear=True)
    assert cg._unison_snap_clash_count(inv8, ("hand on hip", "hand on hip"), ("T side", "T side")) > 0
    assert not cg.wave_phrase_arm_clear(
        inv8,
        [("front low", "front low"), ("up", "up"), ("hand on hip", "hand on hip")],
        next_pair=("T side", "T side"),
        max_exit_clashes=0,
    )

    # 6) L6: wave immediately preceding a count-1 travel event preserves travel_seq_arm_clear
    r_tr = _make_legal_routine(4)
    f_tr = cg.plan_formation(
        np.random.default_rng(5), model, r_tr, [1, 2, 3, 4], {},
        n_members=8, dur_min=0.21, fixed_slots=[(2, 0, 4)], simplify_arms=False, arm_clear=True,
        wave="on", valid_shapes=v_shapes,
    )
    for ev in f_tr["events"]:
        ec0, ec1 = int(ev["count_start"]), int(ev["count_end"])
        flat_p = [tuple(c["pair"]) for bar in r_tr for c in bar]
        ev_prev = flat_p[ec0 - 1] if ec0 > 0 else None
        ev_nxt = flat_p[ec1] if ec1 < len(flat_p) else None
        assert cg.travel_seq_arm_clear(ev["from_coords"], ev["to_coords"], flat_p[ec0:ec1], prev_pair=ev_prev, next_pair=ev_nxt)

    print(f"  [PASS] rarity (L7 rate={rate:.3f} vs {p8:.3f}), M2/M3/M4/M5/L6 guards & rules (dirs={dict(dirs)}, steps={dict(steps)})")


def test_per_member_timing_boundary_blend_and_find_waves_matrix() -> None:
    model = _make_toy_model()
    bars = list(range(1, 9))
    fps = float(gen4.OUT_FPS)
    beat_s = 0.40
    beat_t = np.arange(len(bars) * 8 + 1, dtype=float) * beat_s
    t_out = np.arange(-0.3, beat_t[-1], 1.0 / fps)
    v_shapes = set(model["allowed"].keys())

    # 1) M3-(1): blend_wave_boundary_params pins start & end frames identically to b_static and keeps non-free untouched
    rng_b = np.random.default_rng(42)
    b_stat = rng_b.normal(size=(30, 133)).astype(np.float32)
    b_fit = b_stat + 1.5
    free_cols = [24, 25, 34, 35]
    b_bl = gen4.blend_wave_boundary_params(b_fit, b_stat, free_cols, blend_frames=3, pin_start=True, pin_end=True)
    assert np.allclose(b_bl[0, free_cols], b_stat[0, free_cols], atol=1e-6)
    assert np.allclose(b_bl[-1, free_cols], b_stat[-1, free_cols], atol=1e-6)
    assert np.allclose(b_bl[3:-3, free_cols], b_fit[3:-3, free_cols], atol=1e-6)
    # Non-free cols untouched
    other_cols = [c for c in range(133) if c not in free_cols]
    assert np.allclose(b_bl[:, other_cols], b_fit[:, other_cols], atol=1e-6)

    # 2) L8 & M3-(3): M=9..10 step=1.0 rejected by plan_wave, falls back cleanly when step_beats=None,
    #    and malformed external spec (max_u_end > 8) raises ValueError in wave_member_arm_tracks
    for M_big in (9, 10):
        r_big = _make_legal_routine(8)
        f_big = cg.plan_formation(
            np.random.default_rng(70 + M_big), model, r_big, bars, {},
            n_members=M_big, dur_min=64 * beat_s / 60.0, fixed_slots=[(5, 0, 4)],
            simplify_arms=False, arm_clear=True, wave="off", valid_shapes=v_shapes,
        )
        w_rej = cg.plan_wave(
            np.random.default_rng(70 + M_big), model, r_big, f_big, bars,
            mode="on", step_beats=1.0, direction="left to right", valid_shapes=v_shapes,
        )
        assert w_rej is None, f"M={M_big} step=1.0 must be rejected, got {w_rej}"
        # Fallback with step_beats=None succeeds with a feasible step (< 1.0)
        w_fb = cg.plan_wave(
            np.random.default_rng(70 + M_big), model, r_big, f_big, bars,
            mode="on", step_beats=None, direction="left to right", valid_shapes=v_shapes,
        )
        assert w_fb is not None and w_fb["abs_step_beats"] < 1.0, (M_big, w_fb)

        # Malformed external spec with M=9..10, step=1.0 -> ValueError in wave_member_arm_tracks
        bad_spec = {
            "bar": 2,
            "bar_idx": 1,
            "direction": "left to right",
            "step_beats": 1.0,
            "abs_step_beats": 1.0,
            "order": list(range(1, M_big + 1)),
            "phrase_pairs": [["up", "up"], ["front low", "front low"]],
            "phrase_beats": [0.0, 1.0],
        }
        flat_big = [c for bar in r_big for c in bar] + [dict(r_big[-1][-1], move="hold", jump=False, travel=False)]
        raised = False
        try:
            gen4.wave_member_arm_tracks(flat_big, beat_t, t_out, {}, _toy_shape_fn, bad_spec)
        except ValueError:
            raised = True
        assert raised, f"expected ValueError for overflowing M={M_big} step=1.0 spec"

    # 3) Matrix across M in (3, 4, 5, 6, 7, 8, 9, 10) and steps 0.5 / 0.75 / 1.0
    combos = [
        (3, 0.5, "left to right"),
        (3, 1.0, "right to left"),
        (4, 0.5, "left to right"),
        (4, 1.0, "right to left"),
        (5, 1.0, "left to right"),
        (6, 1.0, "right to left"),
        (7, 1.0, "left to right"),
        (8, 0.5, "left to right"),
        (8, 0.5, "right to left"),
        (8, 0.75, "left to right"),
        (8, 0.75, "right to left"),
        (8, 1.0, "left to right"),
        (8, 1.0, "right to left"),
        (9, 0.75, "left to right"),
        (10, 0.5, "right to left"),
        (10, 0.75, "left to right"),
    ]
    for idx_c, (M, step_b, direction) in enumerate(combos):
        r = _make_legal_routine(8)
        f = cg.plan_formation(
            np.random.default_rng(10 + idx_c), model, r, bars, {},
            n_members=M, dur_min=64 * beat_s / 60.0, fixed_slots=[(5, 0, 4)],
            simplify_arms=False, arm_clear=True, wave="off", valid_shapes=v_shapes,
        )
        w = cg.plan_wave(
            np.random.default_rng(100 + idx_c), model, r, f, bars,
            mode="on", step_beats=step_b, direction=direction, valid_shapes=v_shapes,
        )
        assert w is not None, f"plan_wave failed for M={M}, step={step_b}, dir={direction}"
        assert w["direction"] == direction and abs(w["abs_step_beats"] - step_b) < 1e-6
        chk = cg.check(model, r)
        assert chk["disallowed_steps"] == 0 and chk["arm_rule_violations"] == 0, chk

        flat = [c for bar in r for c in bar] + [dict(r[-1][-1], move="hold", jump=False, travel=False)]
        base_arms = {s: gen4.arm_track(flat, beat_t, t_out, {}, s, [1] * len(flat), _toy_shape_fn) for s in "LR"}
        fi0, fi1, per_m_arms = gen4.wave_member_arm_tracks(flat, beat_t, t_out, {}, _toy_shape_fn, w)

        # No overlap with any travel event override [t_ev0, t_ev1]
        dt0 = float(beat_t[1] - beat_t[0])
        count_starts = np.concatenate([[beat_t[0] - dt0], beat_t[:-1]])
        for ev in f["events"]:
            ev_fi0 = int(np.searchsorted(t_out, float(count_starts[int(ev["count_start"])]), side="left"))
            ev_fi1 = int(np.searchsorted(t_out, float(beat_t[int(ev["count_end"]) - 1]), side="right"))
            assert fi1 <= ev_fi0 or fi0 >= ev_fi1, f"wave [{fi0},{fi1}) overlaps travel [{ev_fi0},{ev_fi1})"

        # Verify entry hold before a member's turn and exact unison by count 1 of next bar
        bi = w["bar_idx"]
        order0 = [m1 - 1 for m1 in w["order"]]
        entry_uL = _toy_shape_fn(w["entry_pair"][0], {})["u"]
        last_m = order0[-1]
        t_wait = float(beat_t[bi * 8]) + 0.5 * (len(order0) - 1) * step_b * beat_s
        fi_wait_loc = int(np.argmin(np.abs(t_out[fi0:fi1] - t_wait)))
        u_wait = per_m_arms[last_m]["L"][0][fi_wait_loc]
        ang_entry = float(np.degrees(np.arccos(np.clip(float(u_wait @ entry_uL), -1.0, 1.0))))
        assert ang_entry < 1.0, f"member {last_m + 1} did not hold entry shape before turn ({ang_entry:.2f} deg)"

        dirs = []
        for m in range(M):
            uL, fL = base_arms["L"][0].copy(), base_arms["L"][1].copy()
            uR, fR = base_arms["R"][0].copy(), base_arms["R"][1].copy()
            uL[fi0:fi1], fL[fi0:fi1] = per_m_arms[m]["L"][0], per_m_arms[m]["L"][1]
            uR[fi0:fi1], fR[fi0:fi1] = per_m_arms[m]["R"][0], per_m_arms[m]["R"][1]
            uR_w = uR * np.array([-1.0, 1.0, 1.0])
            fR_w = fR * np.array([-1.0, 1.0, 1.0])
            dirs.append({"L upper arm": uL, "L forearm": fL, "R upper arm": uR_w, "R forearm": fR_w})

        c_next = (bi + 1) * 8
        if c_next < len(beat_t):
            fi_next = min(len(t_out) - 1, int(np.searchsorted(t_out, beat_t[c_next], side="left")))
            for seg in ("L upper arm", "L forearm", "R upper arm", "R forearm"):
                ref_v = dirs[0][seg][fi_next]
                for m in range(1, M):
                    ang_u = float(np.degrees(np.arccos(np.clip(float(ref_v @ dirs[m][seg][fi_next]), -1.0, 1.0))))
                    assert ang_u < 1e-2, f"leftover lag at next bar count 1 for M={M} step={step_b}: {ang_u:.3f} deg"

        coords = f["per_count_coords"][bi * 8]
        recs = _run_find_waves_from_dirs(dirs, coords, beat_t, t_out, bars, fps)
        det = [rec for rec in recs if rec["wave"]]
        assert len(det) == 1, f"expected 1 wave for (M={M}, step={step_b}, {direction}), got {det} (target={recs[bi]})"
        assert det[0]["bar"] == w["bar"], (det[0], w)
        assert det[0]["direction"] == w["direction"], (det[0], w)
        assert abs(float(det[0]["step_beats"]) - float(w["step_beats"])) <= 0.25 + 1e-9, (det[0], w)

    print(f"  [PASS] per-member wave timing, MHR boundary blend, M=9..10 reject/fallback & matrix ({len(combos)} combos)")


def test_real_phrase_first_integration() -> None:
    root = Path(os.environ.get("KC_MEDIA_ROOT", ""))
    p_path = root / "library" / "phrases.json"
    audio_files = sorted((root / "posebench" / "audio").glob("*.json")) if root.exists() else []
    if not (p_path.exists() and audio_files):
        print("  [SKIP] real phrase-first integration (private phrases.json / audio not present)")
        return
    audio_path = audio_files[0]

    import phrases as ph
    from generate import regularise_counts
    from pilot_eval import load_audio

    bw = gen4.base_windows()
    model = cg.learn(bw)
    ref = gen4.reference(gen4.default_ref())
    table = cg.shape_table(ref["S"], ref["m"])
    pdoc = ph.load_phrase_catalogue(p_path)
    leg_clips = gen4.lower_body_library(bw, ref_wid=ref["wid"], include_tutorials=False)
    v_shapes = set(table.keys())

    def shape_fn(name: str, _v: dict) -> dict:
        u, f = table[name]
        return {"name": name, "kind": "straight" if name in STRAIGHT else "bent", "u": u, "f": f}

    audio = load_audio(str(audio_path))
    counts = regularise_counts(audio["counts"])
    by_bar: dict[int, list[float]] = {}
    for c in counts:
        by_bar.setdefault(c["bar"], []).append(c["t"])
    bars = [b for b in range(3, 11) if len(by_bar.get(b, [])) == 8 and by_bar.get(b + 1)]
    secs = audio.get("sections", [])
    sec = {}
    for b in bars:
        tv = by_bar[b][0]
        s_rec = next((s for s in secs if s["start"] <= tv < s["end"]), None)
        if s_rec:
            first = min(bb for bb in by_bar if s_rec["start"] <= by_bar[bb][0] < s_rec["end"])
            sec[b] = (s_rec["label"], b - first)
    bar_beats = [np.array(by_bar[b] + [by_bar[b + 1][0]]) for b in bars]
    t_out = np.arange(bar_beats[0][0] - 0.3, bar_beats[-1][-1], 1.0 / gen4.OUT_FPS)
    beat_t = np.concatenate([bt[:8] for bt in bar_beats] + [bar_beats[-1][8:]])
    dur_min = (by_bar[bars[-1] + 1][0] - by_bar[bars[0]][0]) / 60.0

    def _unit(v: np.ndarray) -> np.ndarray:
        return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)

    def _verify_real_wave(seed: int, *, n_members: int = 8, force_step: float | None = None, force_dir: str | None = None) -> dict:
        rng = np.random.default_rng(seed)
        rng_form = np.random.default_rng(np.random.SeedSequence([seed, 1007]))
        s_slot = int(rng_form.integers(0, 2**32 - 1))
        ts = cg.plan_travel_slots(np.random.default_rng(s_slot), bars, sec, n_members=n_members, dur_min=dur_min)
        routine = cg.write_phrase_routine(rng, pdoc, model, bars, sec, travel_slots=ts, valid_shapes=v_shapes)
        formation = cg.plan_formation(
            rng_form, model, routine, bars, sec, n_members=n_members, dur_min=dur_min,
            fixed_slots=ts, simplify_arms=False, arm_clear=True,
            wave="off" if force_step is not None else "on", valid_shapes=v_shapes,
        )
        if force_step is not None:
            w = cg.plan_wave(
                np.random.default_rng(seed + 500), model, routine, formation, bars,
                mode="on", step_beats=force_step, direction=force_dir, valid_shapes=v_shapes, section_of=sec,
            )
        else:
            w = formation.get("wave")
        assert w is not None, f"expected wave on seed {seed} (M={n_members}, step={force_step}, dir={force_dir})"
        chk = cg.check(model, routine)
        cf = cg.check_formation(formation, dur_min=dur_min)
        assert chk["disallowed_steps"] == 0 and chk["arm_rule_violations"] == 0 and chk.get("disallowed_leg_steps", 0) == 0, chk
        assert cf["mirrored_pair_violations"] == 0 and cf["collision_violations"] == 0 and cf["step_violations"] == 0, cf

        flat = [c for bar in routine for c in bar] + [dict(routine[-1][-1], move="hold", jump=False, travel=False)]
        tmask = [bool(c.get("travel", False)) for c in flat]
        J, _, _, _, _ = gen4.lower_body_from_phrases(routine, leg_clips, beat_t, t_out, travel_mask=tmask, rng=rng)
        signs = list(rng.choice([-1, 1], size=len(flat)))
        arms = {s: gen4.arm_track(flat, beat_t, t_out, {}, s, signs, shape_fn) for s in "LR"}
        crouch_mask = np.zeros(len(t_out), dtype=bool)
        for fi, t_v in enumerate(t_out):
            ci = min(int(np.searchsorted(beat_t, t_v, side="right")), len(flat) - 1)
            if flat[ci].get("leg") in ("lunge", "squat"):
                crouch_mask[fi] = True
        K_base = gen4.compose(J, arms, ref, up=np.array([0.0, -1.0, 0.0]), relax_floor=True, crouch_mask=crouch_mask)
        fi0, fi1, per_m_K = gen4.compose_wave_keypoints(
            J, flat, beat_t, t_out, {}, shape_fn, ref, w,
            up=np.array([0.0, -1.0, 0.0]), relax_floor=True, crouch_mask=crouch_mask,
        )
        dirs = []
        for m in range(n_members):
            Km = K_base.copy()
            Km[fi0:fi1] = per_m_K[m]
            clr = gen4.check_composed_arm_clearance(per_m_K[m])
            assert clr["torso_penetrations"] == 0 and clr["head_penetrations"] == 0, (seed, m, clr)
            dirs.append({
                "L upper arm": _unit(Km[:, 7] - Km[:, 5]),
                "L forearm": _unit(Km[:, 9] - Km[:, 7]),
                "R upper arm": _unit(Km[:, 8] - Km[:, 6]),
                "R forearm": _unit(Km[:, 10] - Km[:, 8]),
            })
        coords = formation["per_count_coords"][w["bar_idx"] * 8]
        recs = _run_find_waves_from_dirs(dirs, coords, beat_t, t_out, bars, float(gen4.OUT_FPS))
        det = [rec for rec in recs if rec["wave"]]
        assert len(det) == 1 and det[0]["bar"] == w["bar"] and det[0]["direction"] == w["direction"], (seed, det, w)
        assert abs(float(det[0]["step_beats"]) - float(w["step_beats"])) <= 0.25 + 1e-9, (seed, det[0], w)
        return w

    # 1) 4 seeds with automatic step selection (M=8): verify >= 0.75 beat is actually chosen on real routines
    seen_steps = Counter()
    for seed in (1, 2, 3, 4):
        w = _verify_real_wave(seed)
        seen_steps[w["abs_step_beats"]] += 1
    assert any(st >= 0.75 for st in seen_steps), f"expected >= 0.75 beat wave on real M=8 routines, got {dict(seen_steps)}"

    # 2) L8 / H1: explicit reachability of 0.75-beat (M=8) and 1.0-beat (M=5) waves on real routines
    w_075 = _verify_real_wave(2, n_members=8, force_step=0.75, force_dir="left to right")
    w_100 = _verify_real_wave(2, n_members=5, force_step=1.0, force_dir="left to right")
    assert abs(w_075["abs_step_beats"] - 0.75) < 1e-6
    assert abs(w_100["abs_step_beats"] - 1.0) < 1e-6

    print(
        f"  [PASS] real --phrase-first integration (4 auto-step seeds {dict(seen_steps)} + explicit 0.75 & 1.0 beat "
        "exact wave.find_waves, 0 rule violations, 0 body penetrations)"
    )


def main() -> None:
    print("Running waves-gen tests...")
    test_default_path_and_formation_equality()
    test_rarity_guards_metadata_and_clearance()
    test_per_member_timing_boundary_blend_and_find_waves_matrix()
    test_real_phrase_first_integration()
    print("\nALL WAVES-GEN TESTS PASSED.")


if __name__ == "__main__":
    main()
