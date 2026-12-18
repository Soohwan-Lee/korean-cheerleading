"""Unit and integration tests for travel-mesh-fix (pair spacing, no-cross feet, onset arms, inv_v, fallback, bit-identity).

Covers:
  1. Pair spacing kept & CPU proxy agreement: `planned_travel_member_pos` uses local ground height at `fi0`/`fi1 - 1`
     and the same left-right mirror rule as `realise_squad_formation`, matching explicit `_build_travel_step_plan`
     calls within 1e-6 m, keeping pairwise spacing within <= 8 cm of straight-chord plan, preserving unison-shift
     spacing, and guarding clip-end short windows (`fi0 <= F - 2`, `n_edge <= L_seg`).
  2. Fallback path & in-loop locked pelvis (M5, L8, H2): mock-body tests verify `_solve_travel_legs(..., max_d_tr_xz=0.0)`
     locks pelvis centroid XZ inside optimisation, `realise_squad_formation(..., phrase_first=True)` triggers
     `pair_spacing_fallback` against `min(plan_min_d, straight_min_d) - 0.08`, and `phrase_first=False` omits
     phrase-first fields/fallback.
  3. No crossed feet & zero planted-foot jump (H1, M6): `_build_travel_step_plan(..., phrase_first=True)` keeps
     planted-foot frame-to-frame speed <= 0.5 m/s (0.0000 m/s), eliminates 50:50 -> 0:100 swing-onset jumps,
     leads with the higher airborne foot when both start > 3 cm airborne and differ by > 3 cm, and keeps feet
     uncrossed across interior footholds, mid-swings, and normal stances.
  4. Onset-window arms, `prev_p == cur_seq[0]`, `circle`/`swing`, kneel guard, post-`plan_wave` re-check,
     `inv_v` n=4..12 gap/width/reachability, and `sheet()` early-fold notation (H3, M4, M6, L9).
  5. Default path (`arm_clear=False`, `phrase_first=False`) and `--wave off` non-travel routines stay bit-identical (H2).

usage:
  $env:KC_MEDIA_ROOT="$env:USERPROFILE\\Desktop\\github\\KC-local"
  uv --project services/posebench run python -W ignore services/posebench/test_travel_mesh.py
"""

from __future__ import annotations

import copy
import math
from collections import Counter

import numpy as np

import canon_grammar as cg
import generate4 as gen4
from cheer_canon import STRAIGHT
from notation import from_el_az


def _make_toy_model() -> dict:
    allowed = {
        "hand on hip": {"hand on hip", "fist at chest", "over face", "T side", "high diagonal out", "low diagonal out", "up"},
        "fist at chest": {"hand on hip", "fist at chest", "over face", "T side", "high diagonal out", "low diagonal out"},
        "over face": {"hand on hip", "fist at chest", "over face", "up", "T side", "high diagonal out", "low diagonal out"},
        "up": {"hand on hip", "over face", "up", "front low", "T side"},
        "front low": {"hand on hip", "up", "front low", "T side", "high diagonal out", "low diagonal out"},
        "hand beside own ear / back of head": {
            "hand beside own ear / back of head", "over face", "hand on hip", "fist at chest", "high diagonal out", "T side",
        },
        "T side": {
            "hand on hip", "fist at chest", "over face", "hand beside own ear / back of head",
            "T side", "high diagonal out", "low diagonal out",
        },
        "high diagonal out": {
            "hand on hip", "fist at chest", "over face", "hand beside own ear / back of head",
            "T side", "high diagonal out", "low diagonal out",
        },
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
        ("hand beside own ear / back of head", "hand beside own ear / back of head"): 28,
        ("hand on hip", "over face"): 22,
        ("fist at chest", "fist at chest"): 13,
        ("low diagonal out", "over face"): 10,
    })
    return {"allowed": allowed, "pairs": pairs, "step": {}}


def _toy_shape_fn(name: str, _vocab: dict) -> dict:
    if name in STRAIGHT:
        el, az = STRAIGHT[name]
        u = from_el_az(el, az)
        return {"name": name, "kind": "straight", "u": u, "f": u}
    u, f = cg._canonical_arm_uf(name)
    return {"name": name, "kind": "bent", "u": u, "f": f}


def test_pair_spacing_kept_and_cpu_proxy_agreement() -> None:
    c_v = cg.formation_coords("v_shape", 8, arm_clear=True)
    c_two = cg.formation_coords("two_rows", 8, arm_clear=True)
    chord_min_d = cg.min_travel_pair_dist(c_v, c_two)

    fps = float(gen4.OUT_FPS)
    beat_s = 0.38
    beat_t = np.arange(33, dtype=float) * beat_s
    t_out = np.arange(-0.3, beat_t[-1], 1.0 / fps)
    F = len(t_out)

    # Synthetic static skeleton with:
    # (a) an earlier deep crouch/dip (y = -0.05) so global y_min != local ground height at fi0/fi1-1 (M5),
    # (b) rotated heel-kick entry at bar 2 count 1 (c0=8) and rotated exit at c1=12.
    kp_m = np.zeros((F, 25, 3), dtype=np.float32)
    kp_m[:, 11] = [0.08, 0.90, 0.0]   # L_HIP
    kp_m[:, 12] = [-0.08, 0.90, 0.0]  # R_HIP
    kp_m[:, 15] = [0.16, 0.05, 0.0]   # L_ANK
    kp_m[:, 16] = [-0.16, 0.05, 0.0]  # R_ANK
    kp_m[:5, 15, 1] = -0.05           # earlier dip that must NOT raise fi0/fi1-1 local ground height
    kp_m[:5, 16, 1] = -0.05

    ev_c0, ev_c1 = 8, 12
    dt0 = float(beat_t[1] - beat_t[0])
    count_starts = np.concatenate([[beat_t[0] - dt0], beat_t[:-1]])
    fi0 = int(np.searchsorted(t_out, float(count_starts[ev_c0]), side="left"))
    fi1 = int(np.searchsorted(t_out, float(beat_t[ev_c1 - 1]), side="right"))

    # Inject rotated heel-kick entry around fi0
    kp_m[fi0 : fi0 + 4, 11] = [0.053, 0.90, -0.060]
    kp_m[fi0 : fi0 + 4, 12] = [-0.053, 0.90, 0.060]
    kp_m[fi0 : fi0 + 4, 15] = [-0.376, 0.30, -0.273]  # L foot 25 cm above local R ground (0.05)
    kp_m[fi0 : fi0 + 4, 16] = [-0.116, 0.05, 0.181]

    formation = {
        "n_members": 8,
        "start_formation": "v_shape",
        "start_coords": [list(p) for p in c_v],
        "events": [
            {
                "bar": 2,
                "count_in_bar": 1,
                "count_start": ev_c0,
                "count_end": ev_c1,
                "n_counts": 4,
                "kind": "formation_change",
                "from_formation": "v_shape",
                "to_formation": "two_rows",
                "from_coords": [list(p) for p in c_v],
                "to_coords": [list(p) for p in c_two],
                "min_pair_dist_m": round(chord_min_d, 3),
            }
        ],
    }
    flat = [{"pair": ("hand on hip", "hand on hip"), "travel": (ev_c0 <= i < ev_c1)} for i in range(33)]
    flat[ev_c0]["travel_early_fold"] = True

    pos = gen4.planned_travel_member_pos(formation, kp_m, beat_t, t_out, flat=flat)
    assert pos.shape == (F, 8, 2)

    # Direct comparison against explicit _build_travel_step_plan calls with local ground height at fi0/fi1-1
    t_seg = t_out[fi0:fi1]
    L_seg = len(t_seg)
    beat_seg = np.concatenate([[float(count_starts[ev_c0])], beat_t[ev_c0:ev_c1]])
    hip_lr = kp_m[:, gen4.L_HIP, [0, 2]] - kp_m[:, gen4.R_HIP, [0, 2]]
    hip_left_st = hip_lr / np.maximum(np.linalg.norm(hip_lr, axis=-1, keepdims=True), 1e-6)
    n_edge = min(L_seg, max(2, min(5, L_seg // 6)))
    w_in = np.ones(L_seg, np.float64)
    ramp = np.linspace(0.0, 1.0, n_edge, dtype=np.float64)
    ramp = ramp * ramp * (3.0 - 2.0 * ramp)
    w_in[:n_edge] = ramp
    w_in[-n_edge:] = np.minimum(w_in[-n_edge:], ramp[::-1])
    w_in[0] = 0.0
    w_in[-1] = 0.0
    fl = (1.0 - w_in[:, None]) * hip_left_st[fi0:fi1] + w_in[:, None] * np.array([1.0, 0.0])
    fl /= np.maximum(np.linalg.norm(fl, axis=-1, keepdims=True), 1e-6)

    l0, r0 = kp_m[fi0, 15, [0, 2]], kp_m[fi0, 16, [0, 2]]
    ly0 = float(kp_m[fi0, 15, 1] - min(kp_m[fi0, 15, 1], kp_m[fi0, 16, 1]))
    ry0 = float(kp_m[fi0, 16, 1] - min(kp_m[fi0, 15, 1], kp_m[fi0, 16, 1]))
    l1, r1 = kp_m[fi1 - 1, 15, [0, 2]], kp_m[fi1 - 1, 16, [0, 2]]
    ly1 = float(kp_m[fi1 - 1, 15, 1] - min(kp_m[fi1 - 1, 15, 1], kp_m[fi1 - 1, 16, 1]))
    ry1 = float(kp_m[fi1 - 1, 16, 1] - min(kp_m[fi1 - 1, 15, 1], kp_m[fi1 - 1, 16, 1]))
    assert abs(ry0) < 1e-6 and abs(ly0 - 0.25) < 1e-5, f"expected local ground height: ly0={ly0}, ry0={ry0}"

    max_plan_proxy_diff = 0.0
    from_xy_f32 = np.asarray(c_v, np.float32)
    to_xy_f32 = np.asarray(c_two, np.float32)
    for m in range(8):
        d_m = to_xy_f32[m] - from_xy_f32[m]
        dx, dz = float(d_m[0]), float(d_m[1])
        if float(np.hypot(dx, dz)) < 0.05:
            r_exp = np.outer(np.linspace(0.0, 1.0, L_seg, dtype=np.float32), d_m)
        else:
            _, _, _, _, _, _, r_exp = gen4._build_travel_step_plan(
                t_seg, beat_seg, l0, r0, ly0, ry0, l1, r1, ly1, ry1, (dx, dz),
                face_left=fl, onset_delay=0.14, phrase_first=True,
            )
            r_exp = r_exp.astype(np.float32)
        diff = float(np.linalg.norm((from_xy_f32[m] + r_exp) - pos[fi0:fi1, m], axis=-1).max())
        max_plan_proxy_diff = max(max_plan_proxy_diff, diff)
    assert max_plan_proxy_diff <= 1e-5, f"proxy vs step-plan root mismatch: {max_plan_proxy_diff:.6f} m"

    # Symmetric endpoints + symmetric arms mirror rule check: mirrored members (m, 7-m) must have exact mirrored root_x
    kp_sym = np.zeros((F, 25, 3), dtype=np.float32)
    kp_sym[:, 11] = [0.08, 0.90, 0.0]
    kp_sym[:, 12] = [-0.08, 0.90, 0.0]
    kp_sym[:, 15] = [0.15, 0.05, 0.0]
    kp_sym[:, 16] = [-0.15, 0.05, 0.0]
    pos_sym = gen4.planned_travel_member_pos(formation, kp_sym, beat_t, t_out, flat=flat)
    for m in range(4):
        assert np.allclose(pos_sym[fi0:fi1, m, 0], -pos_sym[fi0:fi1, 7 - m, 0], atol=1e-5), "mirror rule broken"
        assert np.allclose(pos_sym[fi0:fi1, m, 1], pos_sym[fi0:fi1, 7 - m, 1], atol=1e-5), "mirror rule z broken"

    # Min pair distance across ALL frames stays within <= 8 cm of straight-chord plan
    min_d = float("inf")
    for i in range(8):
        for j in range(i + 1, 8):
            min_d = min(min_d, float(np.linalg.norm(pos[:, i] - pos[:, j], axis=-1).min()))
    assert min_d >= chord_min_d - 0.08, f"planned root spacing dipped >8cm below chord: {min_d:.3f} vs {chord_min_d:.3f}"

    # Unison shift pair spacing stays >= planned start spacing on every frame
    c_inv = cg.formation_coords("inv_v", 8, arm_clear=True)
    c_inv_sh = cg.formation_coords("inv_v", 8, x_shift=0.80, arm_clear=True)
    inv_min = cg.min_travel_pair_dist(c_inv, c_inv_sh)
    f_uni = {
        "n_members": 8,
        "start_formation": "inv_v",
        "start_coords": [list(p) for p in c_inv],
        "events": [{
            "bar": 2, "count_in_bar": 1, "count_start": ev_c0, "count_end": ev_c1, "n_counts": 4,
            "kind": "unison_shift", "from_formation": "inv_v", "to_formation": "inv_v",
            "from_coords": [list(p) for p in c_inv], "to_coords": [list(p) for p in c_inv_sh],
            "min_pair_dist_m": round(inv_min, 3),
        }],
    }
    pos_uni = gen4.planned_travel_member_pos(f_uni, kp_m, beat_t, t_out, flat=flat)
    min_d_uni = min(
        float(np.linalg.norm(pos_uni[:, i] - pos_uni[:, j], axis=-1).min())
        for i in range(8) for j in range(i + 1, 8)
    )
    assert min_d_uni >= inv_min - 1e-4, f"unison shift shrank pair distance: {min_d_uni:.4f} < {inv_min:.4f}"

    # Clip-end short-window guard (M6 #2): event starting at/past clip end must not raise ValueError
    t_short = t_out[: fi0 + 1]
    pos_short = gen4.planned_travel_member_pos(formation, kp_m[: len(t_short)], beat_t, t_short, flat=flat)
    assert pos_short.shape == (len(t_short), 8, 2)

    # Exact seam continuity before and after override window
    assert np.allclose(pos[fi0], np.asarray(c_v, np.float32), atol=1e-4)
    assert np.allclose(pos[fi1 - 1], np.asarray(c_two, np.float32), atol=1e-4)
    assert np.allclose(pos[fi1], np.asarray(c_two, np.float32), atol=1e-4)
    print(
        f"  [PASS] pair spacing & proxy-plan agreement "
        f"(chord={chord_min_d:.3f}m, planned={min_d:.3f}m, diff={max_plan_proxy_diff:.6f}m, unison={min_d_uni:.3f}m)"
    )


def test_fallback_path_and_locked_pelvis_solver() -> None:
    """Test in-loop locked-pelvis solve (L8), fallback trigger against min(plan, straight)-0.08 (M5), and phrase_first=False (H2)."""
    import torch

    from run_pose import G_MAP

    class _ToyHead:
        def __init__(self) -> None:
            self.scale_comps = torch.zeros((10, 1))
            # 12 vertices: 0..3 left foot, 4..7 right foot, 8..11 pelvis
            base_v = np.array([
                [0.14, 0.0, 0.0], [0.16, 0.0, 0.0], [0.14, 0.02, 0.05], [0.16, 0.02, 0.05],
                [-0.14, 0.0, 0.0], [-0.16, 0.0, 0.0], [-0.14, 0.02, 0.05], [-0.16, 0.02, 0.05],
                [-0.08, 0.90, 0.0], [0.08, 0.90, 0.0], [-0.08, 0.95, 0.0], [0.08, 0.95, 0.0],
            ], dtype=np.float32)
            self.base_v = torch.tensor(base_v, dtype=torch.float32)
            base_kp = np.zeros((70, 3), dtype=np.float32)
            base_kp[G_MAP[11]] = [0.08, 0.90, 0.0]
            base_kp[G_MAP[12]] = [-0.08, 0.90, 0.0]
            base_kp[G_MAP[13]] = [0.10, 0.48, 0.05]
            base_kp[G_MAP[14]] = [-0.10, 0.48, 0.05]
            base_kp[G_MAP[15]] = [0.15, 0.02, 0.0]
            base_kp[G_MAP[16]] = [-0.15, 0.02, 0.0]
            self.base_kp = torch.tensor(base_kp, dtype=torch.float32)

        def mhr_forward(
            self, global_trans, global_rot, body_pose_params, hand_pose_params=None,
            scale_params=None, shape_params=None, expr_params=None, return_keypoints=True,
        ):
            T = body_pose_params.shape[0]
            v = self.base_v[None, :, :].expand(T, -1, -1).clone()
            kp = self.base_kp[None, :, :].expand(T, -1, -1).clone()
            # Leg params 44..49 steer L foot, 50..55 steer R foot, and induce small pelvis shift (testing L8!)
            dl_x = 0.25 * body_pose_params[:, 44]
            dl_y = 0.15 * body_pose_params[:, 45]
            dl_z = 0.25 * body_pose_params[:, 46]
            dr_x = 0.25 * body_pose_params[:, 50]
            dr_y = 0.15 * body_pose_params[:, 51]
            dr_z = 0.25 * body_pose_params[:, 52]
            pelv_coup_x = 0.05 * (body_pose_params[:, 44] + body_pose_params[:, 50])
            v[:, 0:4, 0] = v[:, 0:4, 0] + dl_x[:, None]
            v[:, 0:4, 1] = v[:, 0:4, 1] + dl_y[:, None]
            v[:, 0:4, 2] = v[:, 0:4, 2] + dl_z[:, None]
            v[:, 4:8, 0] = v[:, 4:8, 0] + dr_x[:, None]
            v[:, 4:8, 1] = v[:, 4:8, 1] + dr_y[:, None]
            v[:, 4:8, 2] = v[:, 4:8, 2] + dr_z[:, None]
            v[:, 8:12, 0] = v[:, 8:12, 0] + pelv_coup_x[:, None]
            kp[:, G_MAP[15], 0] = kp[:, G_MAP[15], 0] + dl_x
            kp[:, G_MAP[15], 2] = kp[:, G_MAP[15], 2] + dl_z
            kp[:, G_MAP[16], 0] = kp[:, G_MAP[16], 0] + dr_x
            kp[:, G_MAP[16], 2] = kp[:, G_MAP[16], 2] + dr_z
            return v, kp

    class _ToyBody:
        def __init__(self) -> None:
            self.device = torch.device("cpu")
            self.head = _ToyHead()
            self.mirror_perm = np.array([4, 5, 6, 7, 0, 1, 2, 3, 9, 8, 11, 10], dtype=np.int64)

        def posed(self, g, b, straight_wrists: bool = True):
            with torch.no_grad():
                v, kp = self.head.mhr_forward(
                    None, torch.tensor(g, dtype=torch.float32), torch.tensor(b, dtype=torch.float32),
                )
            return v.numpy().astype(np.float32), kp.numpy().astype(np.float32)

    body = _ToyBody()
    T = 20
    beat_seg = np.linspace(0.0, 1.52, 5)
    t_seg = np.linspace(0.0, 1.52, T)
    g_st = np.zeros((T, 3), np.float32)
    b_st = np.zeros((T, 133), np.float32)
    v_st, _ = body.posed(g_st, b_st)
    shift_st = np.zeros((T, 3), np.float32)
    l_idx = np.array([0, 1, 2, 3])
    r_idx = np.array([4, 5, 6, 7])
    p_idx = np.array([8, 9, 10, 11])

    # 1) Direct L8 test: max_d_tr_xz=0.0 locks pelvis centroid XZ inside optimization (matches v_st within 1e-5 m)
    v_lock, _ = gen4._solve_travel_legs(
        body, g_st, b_st, g_st, b_st, v_st, shift_st,
        l_idx, r_idx, t_seg, beat_seg, (0.60, 0.0),
        iters=25, p_idx=p_idx, max_d_tr_xz=0.0, phrase_first=True,
    )
    pelv_st_xz = v_st[:, p_idx, :][:, :, [0, 2]].mean(axis=1)
    pelv_lock_xz = v_lock[:, p_idx, :][:, :, [0, 2]].mean(axis=1)
    pelv_err = float(np.linalg.norm(pelv_lock_xz - pelv_st_xz, axis=-1).max())
    assert pelv_err <= 1e-5, f"locked-pelvis solve drifted {pelv_err:.6f} m"
    assert np.allclose(v_lock[0], v_st[0], atol=1e-6) and np.allclose(v_lock[-1], v_st[-1], atol=1e-6)

    # 2) Fallback trigger test in realise_squad_formation (M5 + H2):
    # Monkeypatch _solve_travel_legs & helper routines briefly to verify that when the first solve drifts > 8 cm
    # below min(plan_min_d, straight_min_d), realise_squad_formation triggers max_d_tr_xz=0.0 fallback and sets
    # ev["pair_spacing_fallback"] = True, whereas phrase_first=False omits plan_min_pair_dist_m and fallback.
    import mhr_fit as _mhr_fit
    orig_foot_pelv = gen4._foot_and_pelvis_verts
    orig_plan_clips = gen4.plan_travel_clips
    orig_lower_clips = gen4.lower_body_from_clips
    orig_compose = gen4.compose
    orig_fit_seq = _mhr_fit.fit_sequence
    orig_solve = gen4._solve_travel_legs
    solve_calls: list[dict] = []

    try:
        gen4._foot_and_pelvis_verts = lambda _b: (l_idx, r_idx, p_idx)
        gen4.plan_travel_clips = lambda rng, lc, bp, c0, nc, d: [
            {"wid": "clip-00", "m": 0, "f0": 0, "f1": 10, "foot_lift": 0.08, "step": "side", "travel_dir": "R"}
        ] * nc
        gen4.lower_body_from_clips = lambda sp, sw, sb, ts, dth_override=None: (
            np.zeros((len(ts), 25, 3), np.float32),
            np.zeros((len(ts), 3), np.float32),
            np.zeros((len(ts), 133), np.float32),
            np.zeros(len(ts), bool),
        )
        gen4.compose = lambda J_s, arms_s, ref, up=None: np.zeros((len(J_s), 25, 3), np.float32)
        _mhr_fit.fit_sequence = lambda _b, K, G0, B0, free=None: (G0, B0)

        def _fake_solve(
            _b, g_s, b_s, g_st_, b_st_, v_st_, sh_st_, l_i, r_i, t_s, b_sg, delta_xz, **kw
        ):
            solve_calls.append({"delta": delta_xz, "max_d_tr_xz": kw.get("max_d_tr_xz"), "phrase_first": kw.get("phrase_first")})
            L_s = len(t_s)
            r_xz = np.outer(np.linspace(0.0, 1.0, L_s, dtype=np.float32), np.asarray(delta_xz, np.float32))
            v_out = v_st_.copy()
            # On non-locked first pass, pull member inward by 0.12 m so pair distance shrinks by 24 cm (> 8 cm!)
            if kw.get("phrase_first") and kw.get("max_d_tr_xz") not in (0.0, None):
                sgn = 1.0 if delta_xz[0] >= 0 else -1.0
                v_out[1:-1, :, 0] += 0.12 * sgn
            return v_out, r_xz

        gen4._solve_travel_legs = _fake_solve

        beat_t = np.arange(9, dtype=float) * 0.38
        t_out = np.linspace(0.0, float(beat_t[-1]), 60)
        F = len(t_out)
        verts_static = np.broadcast_to(v_st[0:1], (F, 12, 3)).copy()
        g_static = np.zeros((F, 3), np.float32)
        b_static = np.zeros((F, 133), np.float32)
        shift_static = np.zeros((F, 3), np.float32)
        arms = {s: (np.zeros((F, 3)), np.zeros((F, 3)), np.zeros(F)) for s in "LR"}
        flat = [{"pair": ("hand on hip", "hand on hip"), "travel": (i < 4)} for i in range(9)]
        base_plan = [{"wid": "clip-00", "m": 0, "f0": 0, "f1": 10}] * 9

        # Two members moving toward each other from +/-0.70 to +/-0.45 (min pair = 0.90 m)
        ev_pf = {
            "bar": 1, "count_in_bar": 1, "count_start": 0, "count_end": 4, "n_counts": 4,
            "kind": "formation_change", "from_formation": "a", "to_formation": "b",
            "from_coords": [[-0.70, 0.0], [0.70, 0.0]],
            "to_coords": [[-0.45, 0.0], [0.45, 0.0]],
            "min_pair_dist_m": 0.90,
        }
        form_pf = {"n_members": 2, "start_coords": [[-0.70, 0.0], [0.70, 0.0]], "events": [copy.deepcopy(ev_pf)]}
        gen4.realise_squad_formation(
            np.random.default_rng(1), body, [], base_plan, flat, beat_t, t_out,
            arms, {}, verts_static, form_pf, None, g_static=g_static, b_static=b_static, shift_static=shift_static,
            phrase_first=True,
        )
        ev_res = form_pf["events"][0]
        assert ev_res.get("pair_spacing_fallback") is True, f"fallback did not trigger: {ev_res}"
        assert ev_res["rendered_min_pair_dist_m"] >= 0.89, f"fallback did not restore spacing: {ev_res}"
        assert any(c["max_d_tr_xz"] == 0.0 for c in solve_calls), f"fallback never called max_d_tr_xz=0.0: {solve_calls}"

        # Now phrase_first=False: must NOT add plan_min_pair_dist_m or pair_spacing_fallback
        solve_calls.clear()
        form_def = {"n_members": 2, "start_coords": [[-0.70, 0.0], [0.70, 0.0]], "events": [copy.deepcopy(ev_pf)]}
        gen4.realise_squad_formation(
            np.random.default_rng(1), body, [], base_plan, flat, beat_t, t_out,
            arms, {}, verts_static, form_def, None, g_static=g_static, b_static=b_static, shift_static=shift_static,
            phrase_first=False,
        )
        ev_def = form_def["events"][0]
        assert "plan_min_pair_dist_m" not in ev_def, f"phrase_first=False leaked plan_min_pair_dist_m: {ev_def}"
        assert "pair_spacing_fallback" not in ev_def, f"phrase_first=False leaked fallback: {ev_def}"
        assert all(c["phrase_first"] is False for c in solve_calls)
    finally:
        gen4._foot_and_pelvis_verts = orig_foot_pelv
        gen4.plan_travel_clips = orig_plan_clips
        gen4.lower_body_from_clips = orig_lower_clips
        gen4.compose = orig_compose
        _mhr_fit.fit_sequence = orig_fit_seq
        gen4._solve_travel_legs = orig_solve

    print(f"  [PASS] locked-pelvis solve (err={pelv_err:.6f}m), fallback path & phrase_first=False gating")


def test_no_crossed_feet_step_plan() -> None:
    fps = float(gen4.OUT_FPS)
    beat_s = 0.38
    beat_seg = np.arange(5, dtype=float) * beat_s
    t_seg = np.arange(0.0, beat_seg[-1] + 1e-6, 1.0 / fps)
    T = len(t_seg)

    # Exact rotated heel-kick entry/exit geometry (world L_x < R_x, local hip-left L > R)
    n_edge = min(T, max(2, min(5, T // 6)))
    w_in = np.ones(T, np.float64)
    ramp = np.linspace(0.0, 1.0, n_edge, dtype=np.float64)
    ramp = ramp * ramp * (3.0 - 2.0 * ramp)
    w_in[:n_edge] = ramp
    w_in[-n_edge:] = np.minimum(w_in[-n_edge:], ramp[::-1])
    w_in[0] = 0.0
    w_in[-1] = 0.0

    hip_l_start = np.array([0.66, -0.75], dtype=np.float64)
    hip_l_end = np.array([0.76, 0.65], dtype=np.float64)
    face_left = np.zeros((T, 2), dtype=np.float64)
    for f in range(T):
        fl = (1.0 - w_in[f]) * (hip_l_start if f < T // 2 else hip_l_end) + w_in[f] * np.array([1.0, 0.0])
        face_left[f] = fl / np.linalg.norm(fl)

    l_start = np.array([-0.376, -0.273], dtype=np.float64)
    r_start = np.array([-0.116, 0.181], dtype=np.float64)
    l_end = np.array([0.142, 0.162], dtype=np.float64)
    r_end = np.array([0.333, -0.325], dtype=np.float64)

    # M6 #1: Both feet > GROUND_H_M (0.305 vs 0.061, diff > 3 cm) and dx < 0 -> higher foot (L) MUST lead!
    _, _, _, _, cL_both, cR_both, _ = gen4._build_travel_step_plan(
        t_seg, beat_seg, l_start, r_start, 0.305, 0.061, l_end, r_end, 0.061, 0.305,
        (-0.50, 0.0), face_left=face_left, min_foot_sep=0.08, onset_delay=0.0, phrase_first=True,
    )
    mid_c0 = int(np.argmin(np.abs(t_seg - 0.5 * beat_s)))
    assert (not cL_both[mid_c0]) and cR_both[mid_c0], "higher airborne foot (L) must lead when both feet start airborne"

    deltas = [
        (0.0, -0.75),     # pure back
        (0.0, 0.75),      # pure front
        (-0.012, -0.743), # slight-left back (clip-75 s13 m3)
        (0.012, -0.743),  # slight-right back (clip-75 s13 m6)
        (0.324, 0.743),   # diag front-left (m2)
        (-0.324, 0.743),  # diag front-right (m7)
        (0.80, 0.0),      # pure side +x
        (-0.80, 0.0),     # pure side -x
    ]
    max_planted_spd = 0.0
    max_settle_land_spd = 0.0
    for dx, dz in deltas:
        for onset_delay in (0.0, 0.14):
            tL, tR, _, _, cL, cR, root_xz = gen4._build_travel_step_plan(
                t_seg, beat_seg,
                l_start, r_start, 0.305, 0.061,
                l_end, r_end, 0.061, 0.305,
                (dx, dz), face_left=face_left, min_foot_sep=0.08, onset_delay=onset_delay,
                phrase_first=True,
            )
            # Exact pinned endpoints
            assert np.allclose(tL[0], l_start, atol=1e-6) and np.allclose(tR[0], r_start, atol=1e-6)
            assert np.allclose(tL[-1], l_end + np.array([dx, dz]), atol=1e-6)
            assert np.allclose(tR[-1], r_end + np.array([dx, dz]), atol=1e-6)
            assert np.allclose(root_xz[0], [0.0, 0.0], atol=1e-6)
            assert np.allclose(root_xz[-1], [dx, dz], atol=1e-6)

            # H1 + M7: planted-foot frame-to-frame speed <= 0.5 m/s everywhere (incl. 0->1, 3->4, T-2->T-1)
            for f in range(1, T):
                if cL[f] and cL[f - 1]:
                    spd = float(np.linalg.norm(tL[f] - tL[f - 1]) * fps)
                    max_planted_spd = max(max_planted_spd, spd)
                    assert spd <= 0.5, f"planted L speed {spd:.3f} m/s > 0.5 at f={f}"
                if cR[f] and cR[f - 1]:
                    spd = float(np.linalg.norm(tR[f] - tR[f - 1]) * fps)
                    max_planted_spd = max(max_planted_spd, spd)
                    assert spd <= 0.5, f"planted R speed {spd:.3f} m/s > 0.5 at f={f}"
                # Settling-to-planted landing transition (e.g. f=3->4 when R settles before L swings) must NOT snap
                if f <= 6 and (not cR[f - 1]) and cR[f]:
                    spd = float(np.linalg.norm(tR[f] - tR[f - 1]) * fps)
                    max_settle_land_spd = max(max_settle_land_spd, spd)
                    assert spd <= 0.5, f"settling->planted R snap {spd:.3f} m/s > 0.5 at f={f}"

            # Interior double-support frames (k=1..n_cnt-1) and mid-swings stay uncrossed (>= 0.08 m)
            sep = np.sum((tL - tR) * face_left, axis=-1)
            for f in range(1, T - 1):
                if cL[f] and cR[f]:
                    assert float(sep[f]) >= 0.08 - 1e-6, (
                        f"crossed double-support feet at f={f} for delta=({dx},{dz}), delay={onset_delay}: sep={sep[f]:.4f}"
                    )
            for k in range(4):
                sa_k = min(0.34, 0.16 + onset_delay) if k == 0 else 0.16
                sb_k = min(0.90, 0.86 + 0.3 * onset_delay) if k == 0 else 0.86
                f_mid = int(np.argmin(np.abs(t_seg - (k + 0.5 * (sa_k + sb_k)) * beat_s)))
                assert float(sep[f_mid]) >= 0.075, (
                    f"crossed mid-swing k={k} (f={f_mid}) delta=({dx},{dz}), delay={onset_delay}: sep={sep[f_mid]:.4f}"
                )

            # When onset_delay > 0, root_xz stays near 0 during the early-fold hold window
            if onset_delay > 0.0:
                hold_frames = t_seg <= beat_seg[0] + 0.25 * beat_s
                assert float(np.linalg.norm(root_xz[hold_frames], axis=-1).max()) <= 0.03

    # Front-facing normal stance with pure front/back travel: 100% of frames uncrossed & 0 planted speed
    l_norm = np.array([0.14, 0.0], dtype=np.float64)
    r_norm = np.array([-0.14, 0.0], dtype=np.float64)
    for dx, dz in ((0.0, 0.75), (0.0, -0.75), (0.02, -0.70), (-0.02, 0.70)):
        tL, tR, _, _, cL, cR, _ = gen4._build_travel_step_plan(
            t_seg, beat_seg, l_norm, r_norm, 0.0, 0.0, l_norm, r_norm, 0.0, 0.0, (dx, dz),
            phrase_first=True,
        )
        sep_x = tL[:, 0] - tR[:, 0]
        assert float(sep_x.min()) >= 0.08 - 1e-6, f"front/back crossed: delta=({dx},{dz}) min dx={sep_x.min():.4f}"
        for f in range(1, T):
            if cL[f] and cL[f - 1]:
                assert float(np.linalg.norm(tL[f] - tL[f - 1]) * fps) <= 0.5
            if cR[f] and cR[f - 1]:
                assert float(np.linalg.norm(tR[f] - tR[f - 1]) * fps) <= 0.5
    print(
        f"  [PASS] no crossed feet & smooth bell-curve swing "
        f"(planted_max={max_planted_spd:.4f} m/s, settle_land_max={max_settle_land_spd:.4f} m/s)"
    )


def test_no_planted_foot_jump_in_step_plan() -> None:
    """Verify planted-foot speed <= 0.5 m/s (0.0000 m/s) across 600 rotated kick/side/diag combinations."""
    fps = float(gen4.OUT_FPS)
    beat_s = 0.38
    beat_seg = np.arange(5, dtype=float) * beat_s
    t_seg = np.arange(0.0, beat_seg[-1] + 1e-6, 1.0 / fps)
    T = len(t_seg)

    n_edge = min(T, max(2, min(5, T // 6)))
    w_in = np.ones(T, np.float64)
    ramp = np.linspace(0.0, 1.0, n_edge, dtype=np.float64)
    ramp = ramp * ramp * (3.0 - 2.0 * ramp)
    w_in[:n_edge] = ramp
    w_in[-n_edge:] = np.minimum(w_in[-n_edge:], ramp[::-1])
    w_in[0] = 0.0
    w_in[-1] = 0.0

    # Include exact mesh-scale rotated heel-kick poses (clip-75 s13 bar 6 m7 had a 7.37 m/s last-frame pop before fix)
    poses = [
        ("stand", np.array([0.15, 0.0]), np.array([-0.15, 0.0]), 0.0, 0.0, np.array([1.0, 0.0])),
        ("kickL_rot", np.array([-0.435, -0.311]), np.array([-0.067, 0.264]), 0.175, 0.0, np.array([0.662, -0.749])),
        ("kickR_rot", np.array([0.105, 0.252]), np.array([0.385, -0.371]), 0.0, 0.177, np.array([0.763, 0.646])),
        ("kickL_end", np.array([0.061, -0.360]), np.array([-0.089, 0.111]), 0.125, 0.0, np.array([0.955, -0.295])),
        ("kickR_st", np.array([0.064, 0.058]), np.array([-0.318, -0.256]), 0.0, 0.237, np.array([1.0, 0.004])),
    ]
    deltas = [
        (0.0, -0.75), (0.0, 0.75), (-0.012, -0.743), (0.012, -0.743),
        (0.324, 0.743), (-0.324, 0.743), (0.234, 0.03), (-0.234, 0.03),
        (0.80, 0.0), (-0.80, 0.0), (0.60, -0.60), (-0.60, -0.60),
    ]

    max_planted_spd = 0.0
    min_ds_sep = float("inf")
    for n0, l0, r0, ly0, ry0, fl0 in poses:
        for n1, l1, r1, ly1, ry1, fl1 in poses:
            fl = np.zeros((T, 2), dtype=np.float64)
            for f in range(T):
                v = (1.0 - w_in[f]) * (fl0 if f < T // 2 else fl1) + w_in[f] * np.array([1.0, 0.0])
                fl[f] = v / np.linalg.norm(v)
            for dx, dz in deltas:
                for od in (0.0, 0.14):
                    tL, tR, _, _, cL, cR, _ = gen4._build_travel_step_plan(
                        t_seg, beat_seg, l0, r0, ly0, ry0, l1, r1, ly1, ry1, (dx, dz),
                        face_left=fl, min_foot_sep=0.08, onset_delay=od, phrase_first=True,
                    )
                    assert np.allclose(tL[0], l0, atol=1e-6) and np.allclose(tR[0], r0, atol=1e-6)
                    assert np.allclose(tL[-1], l1 + np.array([dx, dz]), atol=1e-6)
                    assert np.allclose(tR[-1], r1 + np.array([dx, dz]), atol=1e-6)
                    for f in range(1, T):
                        if cL[f] and cL[f - 1]:
                            spd = float(np.linalg.norm(tL[f] - tL[f - 1]) * fps)
                            max_planted_spd = max(max_planted_spd, spd)
                            assert spd <= 0.5, f"planted L jump {spd:.3f} m/s at f={f} ({n0}->{n1}, delta=({dx},{dz}), od={od})"
                        if cR[f] and cR[f - 1]:
                            spd = float(np.linalg.norm(tR[f] - tR[f - 1]) * fps)
                            max_planted_spd = max(max_planted_spd, spd)
                            assert spd <= 0.5, f"planted R jump {spd:.3f} m/s at f={f} ({n0}->{n1}, delta=({dx},{dz}), od={od})"
                    # Double-support frames between counts 1..n_cnt-1 stay uncrossed (>= 0.08 m)
                    sep = np.sum((tL - tR) * fl, axis=-1)
                    ds_idx = [f for f in range(n_edge, T - n_edge) if cL[f] and cR[f]]
                    if ds_idx:
                        ds_min = float(sep[ds_idx].min())
                        min_ds_sep = min(min_ds_sep, ds_min)
                        assert ds_min >= 0.08 - 1e-6, (
                            f"crossed double-support sep={ds_min:.4f} ({n0}->{n1}, delta=({dx},{dz}), od={od})"
                        )
    assert max_planted_spd <= 1e-6, f"expected exact 0 planted slip in step plan, got {max_planted_spd:.4f} m/s"
    print(f"  [PASS] no planted-foot jump in step plan (600 combos: max={max_planted_spd:.4f} m/s <= 0.5, ds_min_sep={min_ds_sep:.3f} m)")


def test_onset_window_arms_natural_inv_v_and_spacing() -> None:
    model = _make_toy_model()
    c_v = cg.formation_coords("v_shape", 8, arm_clear=True)
    c_two = cg.formation_coords("two_rows", 8, arm_clear=True)
    c_inv = cg.formation_coords("inv_v", 8, arm_clear=True)
    c_inv_sh = cg.formation_coords("inv_v", 8, x_shift=0.80, arm_clear=True)

    # 1) Onset check catches wide incoming arm on v_shape -> two_rows and inv_v shift
    assert not cg.travel_onset_arm_clear(c_v, c_two, ("low diagonal out", "over face"))
    assert not cg.travel_onset_arm_clear(c_inv, c_inv_sh, ("T side", "T side"))
    assert cg.travel_onset_arm_clear(c_v, c_two, ("hand on hip", "hand on hip"))
    assert not cg.travel_seq_arm_clear(
        c_v, c_two,
        [("hand on hip", "hand on hip")] * 4,
        prev_pair=("low diagonal out", "over face"),
        early_fold=False,
    )
    assert cg.travel_seq_arm_clear(
        c_v, c_two,
        [("hand on hip", "hand on hip")] * 4,
        prev_pair=("low diagonal out", "over face"),
        early_fold=True,
    )

    # 2) _fix_travel_event_arms_arm_clear sets travel_early_fold=True on clashing onset when seq[0] is onset-clear
    bar0 = [
        {"pair": ("hand on hip", "hand on hip"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("T side", "T side"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("T side", "T side"), "move": "hold", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("high diagonal out", "high diagonal out"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("over face", "over face"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("hand on hip", "hand on hip"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("over face", "over face"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("low diagonal out", "over face"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
    ]
    bar1 = [
        {"pair": ("hand on hip", "hand on hip"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("hand on hip", "hand on hip"), "move": "hold", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("hand on hip", "fist at chest"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("hand on hip", "over face"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("hand on hip", "hand on hip"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("T side", "T side"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("T side", "T side"), "move": "hold", "leg": "stand", "leg_side": None, "jump": False},
        {"pair": ("low diagonal out", "low diagonal out"), "move": "snap", "leg": "stand", "leg_side": None, "jump": False},
    ]
    r_onset = [copy.deepcopy(bar0), copy.deepcopy(bar1)]
    cg._fix_travel_event_arms_arm_clear(np.random.default_rng(1), model, r_onset, 8, 12, c_v, c_two)
    assert r_onset[1][0].get("travel_early_fold") is True, "wide incoming low diagonal out must set travel_early_fold"

    # L9: sheet() must mark [early fold] on travel_early_fold count and omit it on regular counts
    sh_txt = gen4.sheet(r_onset, [1, 2])
    assert "[early fold]" in sh_txt, f"sheet() missing [early fold] tag:\n{sh_txt}"
    assert sh_txt.count("[early fold]") == 1

    # Verify arm_track with travel_early_fold folds immediately after beat_t[7] (tight continuity at exact beat_t[7])
    beat_s = 0.40
    beat_t = np.arange(17, dtype=float) * beat_s
    t_sample = np.array([beat_t[7], beat_t[7] + 0.40 * beat_s], dtype=float)
    flat = [c for bar in r_onset for c in bar] + [dict(r_onset[-1][-1], move="hold", jump=False, travel=False)]
    uL, _fL, _ = gen4.arm_track(flat, beat_t, t_sample, {}, "L", [1] * len(flat), _toy_shape_fn)
    u_prev = _toy_shape_fn("low diagonal out", {})["u"]
    u_hip = _toy_shape_fn("hand on hip", {})["u"]
    ang_t0 = float(np.degrees(np.arccos(np.clip(float(uL[0] @ u_prev), -1.0, 1.0))))
    ang_mid = float(np.degrees(np.arccos(np.clip(float(uL[1] @ u_hip), -1.0, 1.0))))
    assert ang_t0 < 1.0, f"arm jumped prematurely at exact t0 ({ang_t0:.2f} deg)"
    assert ang_mid < 2.0, f"early_fold arm not folded by +0.40 beat ({ang_mid:.2f} deg from hand on hip)"

    # 3) H3 + M7: prev_p == cur_seq[0] case where seq passes +-25 deg body check but fails onset check (<1.15m / +-45 deg)
    # Pick a geometry with min_travel_pair_dist < 1.15 m where low diagonal out passes +-25 deg body check but fails onset!
    c_tight_a = [(x * 0.85, z) for x, z in c_two]
    c_tight_b = [(x * 0.85 + 0.80, z) for x, z in c_two]
    wide_p = ("low diagonal out", "low diagonal out")
    assert not cg.travel_onset_arm_clear(c_tight_a, c_tight_b, wide_p), "test setup requires onset_clean == False"
    assert cg.travel_seq_arm_clear(c_tight_a, c_tight_b, [wide_p, ("hand on hip", "hand on hip"), ("over face", "over face"), ("hand on hip", "hand on hip")], prev_pair=wide_p, early_fold=True), (
        "test setup requires seq_body_clean (+-25 deg) == True while onset_clean == False"
    )
    r_same = [copy.deepcopy(bar0), copy.deepcopy(bar1)]
    r_same[0][7]["pair"] = wide_p
    r_same[1][0]["pair"] = wide_p
    r_same[1][0]["move"] = "hold"
    r_same[1][1]["pair"] = ("hand on hip", "hand on hip")
    r_same[1][2]["pair"] = ("over face", "over face")
    r_same[1][3]["pair"] = ("hand on hip", "hand on hip")
    changed_same = cg._fix_travel_event_arms_arm_clear(np.random.default_rng(3), model, r_same, 8, 12, c_tight_a, c_tight_b)
    assert changed_same, "H3 bug: prev_p == cur_seq[0] with failed onset must NOT return unchanged"
    assert r_same[1][0]["pair"] != wide_p, f"H3 bug: step 0 kept clashing prev_p {r_same[1][0]['pair']}"
    assert cg.travel_onset_arm_clear(c_tight_a, c_tight_b, r_same[1][0]["pair"]), "step 0 must be onset-clear"
    assert r_same[1][0].get("travel_early_fold") is True, "replaced step 0 must trigger travel_early_fold"

    # 3b) H3: circle/swing move at c0 with failed onset must not leave circle/swing with travel_early_fold
    r_circ = [copy.deepcopy(bar0), copy.deepcopy(bar1)]
    r_circ[1][0]["move"] = "circle"
    changed_circ = cg._fix_travel_event_arms_arm_clear(np.random.default_rng(4), model, r_circ, 8, 12, c_v, c_two)
    assert changed_circ, "H3 bug: circle at c0 on clashing onset must be rewritten"
    assert r_circ[1][0]["move"] not in ("circle", "swing"), f"move stayed {r_circ[1][0]['move']}"
    assert r_circ[1][0].get("travel_early_fold") is True

    # 4) inv_v travel arms prefer natural folded arms (hand on hip / fist at chest) over stiff up/up
    bar0_inv = copy.deepcopy(bar0)
    bar0_inv[-1]["pair"] = ("T side", "T side")
    bar1_inv = copy.deepcopy(bar1)
    for k in range(4):
        bar1_inv[k]["pair"] = ("T side", "T side") if k < 2 else ("high diagonal out", "high diagonal out")
    r_inv = [bar0_inv, bar1_inv]
    changed = cg._fix_travel_event_arms_arm_clear(np.random.default_rng(1), model, r_inv, 8, 12, c_inv, c_inv_sh)
    assert changed
    chosen_seq = [c["pair"] for c in r_inv[1][:4]]
    assert all(p != ("up", "up") for p in chosen_seq), f"inv_v picked stiff up/up when natural arms were legal: {chosen_seq}"
    assert r_inv[1][0].get("travel_early_fold") is True
    chk = cg.check(model, r_inv)
    assert chk["disallowed_steps"] == 0 and chk["arm_rule_violations"] == 0, chk

    # 5) M1 + M3: inv_v gap, width, delegation, and reachability across n = 4..12
    for n in range(4, 13):
        fits = cg.inv_v_fits_arm_clear(n)
        assert fits == (n <= 8), f"expected inv_v_fits_arm_clear({n}) == {n <= 8}, got {fits}"
        cc_ac = cg.formation_coords("inv_v", n, arm_clear=True)
        arr_ac = np.asarray(cc_ac, float)
        width_ac = float(arr_ac[-1, 0] - arr_ac[0, 0])
        # Strict x-order and mirror symmetry for all n=4..12
        assert all(arr_ac[i, 0] < arr_ac[i + 1, 0] for i in range(n - 1)), f"x order broken at n={n}"
        for m in range(n // 2):
            assert abs(arr_ac[m, 0] + arr_ac[n - 1 - m, 0]) < 1e-6 and abs(arr_ac[m, 1] - arr_ac[n - 1 - m, 1]) < 1e-6
        if fits:
            assert width_ac <= cg.INV_V_MAX_WIDTH_M + 1e-6, f"inv_v width {width_ac:.3f} > cap at n={n}"
            if n <= 7:
                assert width_ac <= cg.LINE_MAX_WIDTH_M + 1e-6, f"inv_v width {width_ac:.3f} > LINE_MAX_WIDTH_M at n={n}"
            min_d = min(float(np.linalg.norm(arr_ac[i + 1] - arr_ac[i])) for i in range(n - 1))
            # Unconditional gap >= 1.14 m for EVERY n where inv_v fits
            assert min_d >= 1.14 - 1e-6, f"inv_v n={n} min_d {min_d:.3f} < 1.14 m"
            if n <= 6:
                # 4-count two_rows <-> inv_v move must fit <= 4 * 0.28 = 1.12 m
                c_two_n = cg.formation_coords("two_rows", n, arm_clear=True)
                d_two = max(math.hypot(cc_ac[i][0] - c_two_n[i][0], cc_ac[i][1] - c_two_n[i][1]) for i in range(n))
                assert d_two <= 4 * cg.TRAVEL_MAX_STEP_M + 1e-6, f"n={n} 4c two_rows<->inv_v {d_two:.3f}m > 1.12m"
            # Reachable from two_rows and v_shape within 8 counts (<= 8 * 0.28 = 2.24 m)
            for src in ("two_rows", "v_shape"):
                c_src = cg.formation_coords(src, n, arm_clear=True)
                max_disp = max(math.hypot(cc_ac[i][0] - c_src[i][0], cc_ac[i][1] - c_src[i][1]) for i in range(n))
                assert max_disp <= 8 * cg.TRAVEL_MAX_STEP_M + 1e-6, f"inv_v unreachable from {src} at n={n}: {max_disp:.3f}m"
        else:
            # When inv_v does not fit (n >= 9), formation_coords delegates to two_rows (same as single_line)
            c_two_n = cg.formation_coords("two_rows", n, arm_clear=True)
            assert cc_ac == c_two_n, f"inv_v(n={n}, arm_clear=True) did not delegate to two_rows"
            # plan_formation(..., arm_clear=True) must never pick inv_v for n >= 9
            bars_t = list(range(1, 9))
            sec_t = {b: ("V", b - 1) for b in bars_t}
            for s_t in range(1, 8):
                r_t = [copy.deepcopy(bar0) for _ in range(8)]
                f_t = cg.plan_formation(
                    np.random.default_rng(s_t), model, r_t, bars_t, sec_t,
                    n_members=n, dur_min=0.45, simplify_arms=False, arm_clear=True, wave="off",
                )
                assert f_t["start_formation"] != "inv_v"
                assert all(e["to_formation"] != "inv_v" for e in f_t["events"])

    # Default arm_clear=False inv_v untouched
    c_inv_def = cg.formation_coords("inv_v", 8, arm_clear=False)
    assert abs(abs(c_inv_def[0][0]) - 3.72) < 0.05

    # 6) M2 + M6 #3: kneel-ending phrase cannot join a travel slot in phrase writer OR plan_formation
    cand_kneel_end = {
        "arms": [("hand on hip", "hand on hip")] * 2 + [("fist at chest", "fist at chest")] * 2,
        "legs": ["stand", "kneel", "kneel", "kneel"],
        "jumps": [False, False, False, False],
        "trail_arm_run": 2, "lead_arm_run": 2,
        "trail_leg_run": 3, "lead_leg_run": 1,
        "is_travel": False,
    }
    cand_travel_next = {
        "arms": [("hand on hip", "hand on hip")] * 4,
        "legs": ["stand", "stand", "stand", "stand"],
        "jumps": [False, False, False, False],
        "trail_arm_run": 4, "lead_arm_run": 4,
        "trail_leg_run": 4, "lead_leg_run": 4,
        "is_travel": True,
    }
    assert not cg._phrase_join_ok(cand_kneel_end, cand_travel_next, model, same_bar=False, check_support=False), (
        "_phrase_join_ok allowed kneel -> travel across bars"
    )
    assert not cg._phrase_join_ok(cand_kneel_end, cand_travel_next, model, same_bar=True, check_support=False), (
        "_phrase_join_ok allowed kneel -> travel within bar"
    )
    kneel_bar_recs = copy.deepcopy(bar0)
    kneel_bar_recs[-1]["leg"] = "kneel"
    assert not cg._can_join_from_recs(kneel_bar_recs, cand_travel_next, model), (
        "_can_join_from_recs allowed kneel -> travel"
    )

    bars_kn = list(range(1, 5))
    sec_kn = {b: ("V", b - 1) for b in bars_kn}
    r_kn = [copy.deepcopy(bar0) for _ in range(4)]
    for k in range(4, 8):
        r_kn[0][k]["leg"] = "kneel"
    f_kn = cg.plan_formation(
        np.random.default_rng(1), model, r_kn, bars_kn, sec_kn,
        n_members=8, dur_min=0.25, fixed_slots=[(1, 0, 4)], simplify_arms=False, arm_clear=True, wave="off",
    )
    assert all(ev["count_start"] != 8 for ev in f_kn["events"]), f"travel started right after kneel: {f_kn['events']}"

    # 7) M3: plan_wave re-checks travel_early_fold unconditionally (force wave onto bar_idx == 1)
    r_w = [copy.deepcopy(bar0), copy.deepcopy(bar1), copy.deepcopy(bar0)]
    r_w[0][0]["jump"] = True  # Make bar 0 ineligible so bar 1 (right before travel) MUST be picked
    # Bar 1 (index 1) has wide count-8 so bar 2 count-1 (c0=16) gets travel_early_fold=True initially
    r_w[1][7]["pair"] = ("T side", "T side")
    r_w[2][0]["pair"] = ("hand on hip", "hand on hip")
    r_w[2][0]["travel_early_fold"] = True
    for k in range(4):
        r_w[2][k]["travel"] = True
    form_w = {
        "n_members": 8,
        "start_formation": "inv_v",
        "start_coords": [list(p) for p in c_inv],
        "events": [{
            "bar": 3, "bar_idx": 2, "count_in_bar": 1, "count_start": 16, "count_end": 20, "n_counts": 4,
            "kind": "unison_shift", "from_formation": "inv_v", "to_formation": "inv_v",
            "from_coords": [list(p) for p in c_inv], "to_coords": [list(p) for p in c_inv_sh],
            "min_pair_dist_m": round(cg.min_travel_pair_dist(c_inv, c_inv_sh), 3),
        }],
        "per_count_coords": [[list(p) for p in c_inv] for _ in range(25)],
    }
    w_res = cg.plan_wave(np.random.default_rng(1), model, r_w, form_w, [1, 2, 3], mode="on")
    assert w_res is not None and w_res["bar_idx"] == 1, f"expected wave on bar_idx=1, got {w_res}"
    exit_p = tuple(r_w[1][7]["pair"])
    exp_early = (not cg.travel_onset_arm_clear(c_inv, c_inv_sh, exit_p)) and (tuple(r_w[2][0]["pair"]) != exit_p)
    assert bool(r_w[2][0].get("travel_early_fold")) == exp_early, (
        f"post-wave travel_early_fold stale: exit={exit_p}, c0={r_w[2][0]['pair']}, flag={r_w[2][0].get('travel_early_fold')}"
    )

    # 8) L5 (2): plan_wave rolls back cleanly if post-wave re-fix of next travel event fails
    r_rb = [copy.deepcopy(bar0), copy.deepcopy(bar1), copy.deepcopy(bar0)]
    r_rb[0][0]["jump"] = True  # only bar 1 is eligible
    for k in range(4):
        r_rb[2][k]["travel"] = True
    # Tight coordinates where every non-narrow onset clashes and bar 2's arm sequence has no legal narrow fix
    c_rb_a = cg.formation_coords("v_shape", 8, arm_clear=True)
    c_rb_b = cg.formation_coords("two_rows", 8, arm_clear=True)
    form_rb = {
        "n_members": 8,
        "start_formation": "v_shape",
        "start_coords": [list(p) for p in c_rb_a],
        "events": [{
            "bar": 3, "bar_idx": 2, "count_in_bar": 1, "count_start": 16, "count_end": 20, "n_counts": 4,
            "kind": "formation_change", "from_formation": "v_shape", "to_formation": "two_rows",
            "from_coords": [list(p) for p in c_rb_a], "to_coords": [list(p) for p in c_rb_b],
            "min_pair_dist_m": round(cg.min_travel_pair_dist(c_rb_a, c_rb_b), 3),
        }],
        "per_count_coords": [[list(p) for p in c_rb_a] for _ in range(25)],
    }
    # Force _fix_travel_event_arms_arm_clear to fail by making bar 2 c0 a wide T-side circle move
    # and blocking replacements via monkeypatching _fix_travel_event_arms_arm_clear
    r_rb[2][0]["pair"] = ("T side", "T side")
    r_rb[2][0]["move"] = "circle"
    r_rb_snap = copy.deepcopy(r_rb)
    orig_fix = cg._fix_travel_event_arms_arm_clear
    rb_calls = [0]

    def _fail_fix(*args, **kwargs):
        rb_calls[0] += 1
        return False

    try:
        cg._fix_travel_event_arms_arm_clear = _fail_fix  # type: ignore[assignment]
        w_rb = cg.plan_wave(np.random.default_rng(1), model, r_rb, form_rb, [1, 2, 3], mode="on")
    finally:
        cg._fix_travel_event_arms_arm_clear = orig_fix  # type: ignore[assignment]
    assert rb_calls[0] >= 1, "rollback test was vacuous: _fix_travel_event_arms_arm_clear was never called"
    assert w_rb is None, f"expected plan_wave rollback (None) on failed travel arm re-fix, got {w_rb}"
    assert form_rb.get("wave") is None, f"formation['wave'] was not cleared on rollback: {form_rb.get('wave')}"
    assert r_rb == r_rb_snap, "routine was not restored identically after plan_wave rollback"

    print(
        f"  [PASS] onset early-fold, prev_p==cur_seq[0], circle/swing, inv_v n=4..12, kneel/wave guards & rollback ({chosen_seq})"
    )


def test_default_path_and_non_travel_bit_identical() -> None:
    model = _make_toy_model()
    bars = list(range(1, 9))
    sec = {b: ("V" if b <= 4 else "C", (b - 1) % 4) for b in bars}
    dur_min = 64 * 0.40 / 60.0

    # 1) Default path (arm_clear=False): never sets travel_early_fold, formation_coords untouched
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
    for s in range(1, 16):
        r = [[{"pair": p, "move": "snap", "leg": "stand", "leg_side": None, "jump": False} for p in pat] for _ in range(8)]
        f = cg.plan_formation(
            np.random.default_rng(s), model, r, bars, sec,
            n_members=8, dur_min=dur_min, simplify_arms=True, arm_clear=False,
        )
        assert "wave" not in f
        assert all("travel_early_fold" not in c for bar in r for c in bar)

    # 2) _build_travel_step_plan(..., phrase_first=False) matches exact default stepping (ignores onset_delay/face_left)
    beat_seg = np.arange(5, dtype=float) * 0.38
    t_seg = np.arange(0.0, beat_seg[-1] + 1e-6, 1.0 / float(gen4.OUT_FPS))
    l0 = np.array([-0.376, -0.273], float)
    r0 = np.array([-0.116, 0.181], float)
    out_a = gen4._build_travel_step_plan(t_seg, beat_seg, l0, r0, 0.305, 0.0, l0, r0, 0.0, 0.0, (-0.32, 0.74), phrase_first=False)
    out_b = gen4._build_travel_step_plan(
        t_seg, beat_seg, l0, r0, 0.305, 0.0, l0, r0, 0.0, 0.0, (-0.32, 0.74),
        onset_delay=0.14, phrase_first=False,
    )
    for arr_a, arr_b in zip(out_a, out_b):
        assert np.array_equal(arr_a, arr_b), "phrase_first=False must ignore onset_delay and stay bit-identical"

    # 3) --wave off with NO travel: arm_track & notation remain untouched
    r_nt = [[{"pair": p, "move": "snap", "leg": "stand", "leg_side": None, "jump": False} for p in pat] for _ in range(8)]
    r_nt_orig = copy.deepcopy(r_nt)
    f_nt = cg.plan_formation(
        np.random.default_rng(2), model, r_nt, bars, sec,
        n_members=8, dur_min=dur_min, fixed_slots=[], simplify_arms=False, arm_clear=True, wave="off",
    )
    assert f_nt["events"] == [] and "wave" not in f_nt
    assert all(
        r_nt[bi][j]["pair"] == r_nt_orig[bi][j]["pair"]
        and r_nt[bi][j]["move"] == r_nt_orig[bi][j]["move"]
        and "travel_early_fold" not in r_nt[bi][j]
        for bi in range(8)
        for j in range(8)
    )
    beat_t = np.arange(65, dtype=float) * 0.40
    t_out = np.arange(-0.3, beat_t[-1], 1.0 / float(gen4.OUT_FPS))
    flat_a = [c for bar in r_nt for c in bar] + [dict(r_nt[-1][-1], move="hold", jump=False, travel=False)]
    flat_b = [c for bar in r_nt_orig for c in bar] + [dict(r_nt_orig[-1][-1], move="hold", jump=False, travel=False)]
    for side in "LR":
        ua, fa, wa = gen4.arm_track(flat_a, beat_t, t_out, {}, side, [1] * len(flat_a), _toy_shape_fn)
        ub, fb, wb = gen4.arm_track(flat_b, beat_t, t_out, {}, side, [1] * len(flat_b), _toy_shape_fn)
        assert np.array_equal(ua, ub) and np.array_equal(fa, fb) and np.array_equal(wa, wb)
    print("  [PASS] default path (arm_clear=False, phrase_first=False) and --wave off non-travel routines bit-identical")


def main() -> None:
    print("Running travel-mesh-fix tests...")
    test_pair_spacing_kept_and_cpu_proxy_agreement()
    test_fallback_path_and_locked_pelvis_solver()
    test_no_crossed_feet_step_plan()
    test_no_planted_foot_jump_in_step_plan()
    test_onset_window_arms_natural_inv_v_and_spacing()
    test_default_path_and_non_travel_bit_identical()
    print("\nALL TRAVEL-MESH-FIX TESTS PASSED.")


if __name__ == "__main__":
    main()
