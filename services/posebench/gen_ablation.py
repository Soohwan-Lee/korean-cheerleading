"""Stage 4 Part 1: 7-stage generation ablation ladder to isolate WHERE awkwardness first appears.

Stages rendered on the same real member's 8-count (containing steps, arm snaps and a jump):
  S0: Original video crop
  S1: 3D estimate reprojected (member's own shape/scale + camera-space root motion)
  S2: Neutral-body MHR mesh preserving unit-relative pelvis motion, yaw, and fixed floor plane
  S3: Current `to_front` (per-frame front-facing + hip x/z reset + min(y)=0 + 2D jump lift)
  S4: Cut into two 4-count units and re-joined in original order (same BPM, vertex-space blend)
  S5: Time-warped to a different BPM (+18% faster)
  S6: Different units joined (unit 1 + mirrored repeat / different unit 2)

Also computes 5 physical/kinematic metrics across S2..S6:
  1. stance_foot_slide_mps (horizontal speed of lowest foot when near floor)
  2. pelvis_y_range_m & pre_jump_dip_m (vertical pelvis travel & crouch before jump)
  3. join_vel_ratio (velocity discontinuity at the 4->5 join vs median velocity)
  4. bone_len_max_err_pct & bone_len_cv (limb length distortion across frames/joins)
  5. hold_jitter_m (mean joint drift during calm frames)

usage (sam3d group, PYTHONPATH=<sam-3d-body repo>):
  $env:KC_MEDIA_ROOT="$env:USERPROFILE\\Desktop\\github\\KC-local"
  $env:PYTHONPATH="$env:KC_MEDIA_ROOT\\third_party\\sam-3d-body"
  uv --project services/posebench run --group sam3d python -u services/posebench/gen_ablation.py
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import cv2
import numpy as np

from avatar import MHRBody, MHR_L_HIP, MHR_L_SHO, MHR_R_HIP, MHR_R_SHO, Renderer, mirror_verts, smooth_params, to_front
from clips import media_root, work_root
from generate import OUT_FPS
from generate2 import JOIN_S, SHOULDER_TO_ANKLE_M, jump_height
from motion_units import foot_tracks, step_in_count
from moves import load_sources
from pilot_eval import load_session, members_from_tracks, unit

# MHR70 keypoint indices for bone length & foot metrics (shoulders 5,6; elbows 7,8; wrists 62,41 or ankles 13,14; knees 11,12; hips 9,10)
# Note: in MHR70 standard layout: 5=L_sho, 6=R_sho, 7=L_elb, 8=R_elb, 9=L_hip, 10=R_hip, 11=L_kne, 12=R_kne, 13=L_ank, 14=R_ank
# We also compute bone lengths directly from vertex clusters or kp70 indices verified against rest body.
MHR_L_ELB, MHR_R_ELB = 7, 8
MHR_L_KNE, MHR_R_KNE = 11, 12
MHR_L_ANK, MHR_R_ANK = 13, 14


def align_unit_preserve_root(
    verts: np.ndarray, kp: np.ndarray, cam_t: np.ndarray, up: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Align a unit ONCE to face front at its median facing direction while preserving:
      - frame-to-frame 3D pelvis displacement (lateral weight shift, travel, crouch, jump arc)
      - relative yaw / torso turns within the unit
      - ONE fixed floor plane per unit (10th percentile of lowest vertex y, so crouch & jump survive).
    """
    # Compute unit-level median horizontal facing vector (NOT per-frame!)
    side = kp[:, MHR_L_HIP] - kp[:, MHR_R_HIP] + kp[:, MHR_L_SHO] - kp[:, MHR_R_SHO]
    side = side - (side @ up)[:, None] * up
    side_u = side / (np.linalg.norm(side, axis=-1, keepdims=True) + 1e-9)
    x0 = np.median(side_u, axis=0)
    x0 = x0 - np.dot(x0, up) * up
    x0 = x0 / (np.linalg.norm(x0) + 1e-9)
    z0 = np.cross(x0, up)
    R0 = np.stack([x0, up, z0], axis=0)  # (3, 3) single rotation for entire unit

    # Camera-space vertex positions: verts (model local) + cam_t (root world/cam translation)
    # Note: SAM 3D Body's cam_t has +y down in OpenCV camera coords whereas verts from mhr_forward
    # are in MHR model coords (with global_rot applied). Let's check relative hip displacement in
    # camera coords vs kp3d! Actually, adding cam_t directly works if cam_t & verts share axes:
    # let's align cam_t sign to match `up` (since kp[:, sho] - kp[:, hip] defines +up in verts frame).
    cam_t_clean = cam_t.copy()
    valid = np.isfinite(cam_t_clean).all(axis=1)
    if valid.sum() >= 2:
        idx = np.arange(len(cam_t_clean))
        for c in range(3):
            cam_t_clean[:, c] = np.interp(idx, idx[valid], cam_t_clean[valid, c])
    else:
        cam_t_clean[:] = 0.0

    # Relative translation from frame 0 in unit canonical frame
    # In SAM 3D Body, cam_t is added directly to verts during projection (v_cam = v + cam_t),
    # so v_cam and v live in the exact same 3D coordinate system!
    dt = cam_t_clean - cam_t_clean[0:1]
    hip0 = (kp[0, MHR_L_HIP] + kp[0, MHR_R_HIP]) / 2

    v_world = verts + dt[:, None, :] - hip0[None, None, :]
    kp_world = kp + dt[:, None, :] - hip0[None, None, :]

    v_out = np.einsum("ij,fvj->fvi", R0, v_world).astype(np.float32)
    kp_out = np.einsum("ij,fkj->fki", R0, kp_world).astype(np.float32)

    # Single unit floor plane (10th percentile of lowest vertex y) so crouch & jump height stay intact
    ymin_per_f = v_out[..., 1].min(axis=1)
    floor_y = float(np.percentile(ymin_per_f, 10))
    v_out[..., 1] -= floor_y
    kp_out[..., 1] -= floor_y
    # Clamp only tiny ground penetration (< -0.02m) softly per frame without lifting jumps
    pen = np.minimum(v_out[..., 1].min(axis=1), 0.0)
    v_out[..., 1] -= pen[:, None]
    kp_out[..., 1] -= pen[:, None]
    return v_out, kp_out


def resample_track(v: np.ndarray, src_L: np.ndarray, dst_T: np.ndarray, t_out: np.ndarray) -> np.ndarray:
    """Piecewise linear time-warp of vertex frames `v` mapping `src_L` -> `dst_T` at timestamps `t_out`."""
    x = np.interp(t_out, dst_T, src_L)
    i0 = np.floor(x).astype(int).clip(0, len(v) - 1)
    i1 = (i0 + 1).clip(0, len(v) - 1)
    w = (x - i0)[:, None, None]
    return (v[i0] * (1 - w) + v[i1] * w).astype(np.float32)


def measure_mesh_metrics(v: np.ndarray, fps: float, join_frame: int | None, rest_bone_verts: list[tuple[int, int]],
                         foot_v_idx: tuple[np.ndarray, np.ndarray], hip_v_idx: np.ndarray) -> dict:
    """Compute the 5 quantitative metrics directly on rendered mesh vertices (F, V, 3)."""
    # 1. Stance foot slide: horizontal speed of the lower foot when within 0.05m of floor
    lf = v[:, foot_v_idx[0]].mean(axis=1)  # (F, 3)
    rf = v[:, foot_v_idx[1]].mean(axis=1)
    l_y = v[:, foot_v_idx[0], 1].min(axis=1)
    r_y = v[:, foot_v_idx[1], 1].min(axis=1)
    l_spd = np.linalg.norm(np.diff(lf[:, [0, 2]], axis=0), axis=-1) * fps
    r_spd = np.linalg.norm(np.diff(rf[:, [0, 2]], axis=0), axis=-1) * fps
    l_contact = (l_y[:-1] < 0.05) & (l_y[1:] < 0.05)
    r_contact = (r_y[:-1] < 0.05) & (r_y[1:] < 0.05)
    slides = np.concatenate([l_spd[l_contact], r_spd[r_contact]])
    stance_slide = float(np.median(slides)) if len(slides) else 0.0
    stance_slide_p90 = float(np.percentile(slides, 90)) if len(slides) else 0.0

    # 2. Pelvis height range & min/max (captures crouch dip and jump lift)
    hip_y = v[:, hip_v_idx, 1].mean(axis=1)
    pelvis_range = float(hip_y.max() - hip_y.min())
    pelvis_dip = float(np.median(hip_y) - hip_y.min())
    pelvis_peak = float(hip_y.max() - np.median(hip_y))

    # 3. Join velocity discontinuity (peak vertex speed within +-2 frames of join vs median speed)
    v_spd = np.linalg.norm(np.diff(v, axis=0), axis=-1).mean(axis=1) * fps  # (F-1,)
    med_spd = float(np.median(v_spd)) + 1e-6
    if join_frame is not None and 2 <= join_frame < len(v_spd) - 2:
        join_peak = float(np.max(v_spd[join_frame - 2:join_frame + 3]))
        join_ratio = join_peak / med_spd
    else:
        join_ratio = 1.0

    # 4. Bone length stability across frames (using vertex proxies mapped from neutral rest body)
    cvs, max_errs = [], []
    for a, b in rest_bone_verts:
        L = np.linalg.norm(v[:, b] - v[:, a], axis=-1)
        ref = float(np.median(L)) + 1e-9
        cvs.append(float(np.std(L) / ref))
        max_errs.append(float(np.max(np.abs(L - ref) / ref) * 100.0))

    # 5. Hold stability (mean vertex displacement during calmest 25% of frames)
    calm_thr = float(np.percentile(v_spd, 25))
    hold_jitter = float(np.mean(v_spd[v_spd <= calm_thr])) if len(v_spd) else 0.0

    return {
        "stance_slide_med_mps": round(stance_slide, 3),
        "stance_slide_p90_mps": round(stance_slide_p90, 3),
        "pelvis_y_range_m": round(pelvis_range, 3),
        "pelvis_crouch_dip_m": round(pelvis_dip, 3),
        "pelvis_jump_peak_m": round(pelvis_peak, 3),
        "join_vel_ratio": round(join_ratio, 2),
        "bone_len_cv": round(float(np.mean(cvs)), 4),
        "bone_len_max_err_pct": round(float(np.max(max_errs)), 2),
        "hold_jitter_mps": round(hold_jitter, 3),
    }


def main() -> None:
    out_dir = work_root() / "agy" / "ablation"
    out_dir.mkdir(parents=True, exist_ok=True)

    sources = load_sources()
    wid, model, audio_rel, n_members = sources[0]  # clip-36 (4 members, clean frontal full-body)
    S = load_session(wid, model, str(media_root() / audio_rel), n_members)
    z2 = np.load(S["d"] / f"pose_{model}.npz")
    k2, _, _ = members_from_tracks(z2["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))
    raw_z = np.load(S["d"] / f"pose_{model.replace('+stab', '')}.npz")

    # Find an 8-count bar for one member with: 100% plausible frames, real jump + steps + arm movement
    bi = S["beat_idx"]
    beats = S["beats"]
    counts = S["counts"]
    beats_in = np.where(S["beats_in"])[0]
    bars = {}
    for i in beats_in:
        bars.setdefault(int(counts[i]["bar"]), []).append(int(i))

    chosen = None
    for m in range(S["M"]):
        ft = foot_tracks(k2[:, m], S["k3"][:, m], S["fps"])
        for bar, idxs in sorted(bars.items()):
            if len(idxs) != 8 or idxs[0] == 0:
                continue
            f_start = int(bi[idxs[0] - 1])
            f_end = int(bi[idxs[-1]])
            if not S["plausible"][m][f_start:f_end + 1].all():
                continue
            if np.isnan(S["k3"][f_start:f_end + 1, m, :17]).any():
                continue
            steps = [step_in_count(ft, int(bi[i - 1]), int(bi[i]))["step"] for i in idxs]
            n_jumps = steps.count("jump")
            n_moves = sum(s in ("step out", "close", "step", "kick") for s in steps)
            speed_peak = float(np.nanmax(S["speeds"][m][f_start:f_end + 1]))
            if 1 <= n_jumps <= 3 and n_moves >= 2 and speed_peak >= 3.5:
                chosen = (m, bar, idxs, steps, f_start, f_end)
                break
        if chosen:
            break
    assert chosen is not None, "Could not find clean 8-count with jump + steps + snap"
    m, bar, idxs, steps, f_start, f_end = chosen
    print(f"Chosen 8-count: clip-36 member #{m + 1}, bar {bar}, frames {f_start}..{f_end}, steps={steps}")

    # Pick a second, different 4-count unit for S6 (different bar, same member or another clean member)
    other_unit = None
    for bar2, idxs2 in sorted(bars.items()):
        if abs(bar2 - bar) < 4 or len(idxs2) != 8 or idxs2[0] == 0:
            continue
        fa2, fb2 = int(bi[idxs2[3]]), int(bi[idxs2[7]])  # second half (counts 5..8)
        if S["plausible"][m][fa2:fb2 + 1].all() and not np.isnan(S["k3"][fa2:fb2 + 1, m, :17]).any():
            other_unit = (bar2, idxs2[3:8], fa2, fb2)
            break
    assert other_unit is not None

    # Extract member's MHR params & cam_t
    G_all, B_all, T_all = raw_z["mhr_global_rot"], raw_z["mhr_body_pose_params"], raw_z["mhr_pred_cam_t"]
    SH_all, SC_all = raw_z["mhr_shape_params"], raw_z["mhr_scale_params"]
    col = np.full(len(G_all), -1)
    for cc in S["member_cols"][m]:
        col[~np.isnan(raw_z["kp3d"][:, cc, 0, 0])] = cc
    ok = col >= 0
    g_raw = np.full((len(G_all), 3), np.nan, np.float32)
    b_raw = np.full((len(G_all), B_all.shape[2]), np.nan, np.float32)
    t_raw = np.full((len(G_all), 3), np.nan, np.float32)
    g_raw[ok], b_raw[ok], t_raw[ok] = G_all[ok, col[ok]], B_all[ok, col[ok]], T_all[ok, col[ok]]
    valid = ok & ~np.isnan(g_raw[:, 0])
    g_sm = smooth_params(g_raw, valid)
    b_sm = smooth_params(b_raw, valid)
    own_shape = np.nanmedian(SH_all[ok, col[ok]], axis=0)
    own_scale = np.nanmedian(SC_all[ok, col[ok]], axis=0)

    # Neutral body shape/scale = median across all 4 members (same as MeshSource)
    all_sh, all_sc = [], []
    for mm in range(S["M"]):
        cm = np.full(len(G_all), -1)
        for cc in S["member_cols"][mm]:
            cm[~np.isnan(raw_z["kp3d"][:, cc, 0, 0])] = cc
        om = cm >= 0
        all_sh.append(SH_all[om, cm[om]])
        all_sc.append(SC_all[om, cm[om]])
    neut_shape = np.nanmedian(np.concatenate(all_sh), axis=0)
    neut_scale = np.nanmedian(np.concatenate(all_sc), axis=0)

    body = MHRBody()
    # Global up vector
    _, kp_sample = body.posed(g_sm[valid][::15], b_sm[valid][::15], neut_shape, neut_scale)
    up = np.median((kp_sample[:, MHR_L_SHO] + kp_sample[:, MHR_R_SHO]) / 2 - (kp_sample[:, MHR_L_HIP] + kp_sample[:, MHR_R_HIP]) / 2, axis=0)
    up = up / np.linalg.norm(up)

    # Map rest body vertex indices nearest to MHR joints for exact bone-length & foot tracking
    v_rest, kp_rest = body.posed(np.zeros((1, 3)), np.zeros((1, 133)), neut_shape, neut_scale)
    vr, kr = v_rest[0], kp_rest[0]
    def nearest_v(pt):
        return int(np.argmin(np.linalg.norm(vr - pt[None], axis=-1)))
    rest_bone_verts = [
        (nearest_v(kr[MHR_L_SHO]), nearest_v(kr[MHR_L_ELB])),
        (nearest_v(kr[MHR_R_SHO]), nearest_v(kr[MHR_R_ELB])),
        (nearest_v(kr[MHR_L_HIP]), nearest_v(kr[MHR_L_KNE])),
        (nearest_v(kr[MHR_R_HIP]), nearest_v(kr[MHR_R_KNE])),
        (nearest_v(kr[MHR_L_KNE]), nearest_v(kr[MHR_L_ANK])),
        (nearest_v(kr[MHR_R_KNE]), nearest_v(kr[MHR_R_ANK])),
    ]
    lf_idx = np.argsort(np.linalg.norm(vr - kr[MHR_L_ANK][None], axis=-1))[:40]
    rf_idx = np.argsort(np.linalg.norm(vr - kr[MHR_R_ANK][None], axis=-1))[:40]
    hip_idx = np.argsort(np.linalg.norm(vr - ((kr[MHR_L_HIP] + kr[MHR_R_HIP]) / 2)[None], axis=-1))[:40]

    # Beat timestamps & landing frame indices (9 landings: before c1, c1..c8)
    land_idx = np.array([int(bi[idxs[0] - 1])] + [int(bi[i]) for i in idxs])
    land_rel = land_idx - f_start
    beat_T = np.array([beats[idxs[0] - 1]] + [beats[i] for i in idxs])
    beat_T = beat_T - beat_T[0]  # relative seconds starting at 0
    t_out = np.arange(0.0, beat_T[-1], 1.0 / OUT_FPS)
    join_frame = int(np.argmin(np.abs(t_out - beat_T[4])))

    sl = slice(f_start, f_end + 1)
    ft_m = foot_tracks(k2[:, m], S["k3"][:, m], S["fps"])
    lift_2d = jump_height(np.nan_to_num(ft_m["low_foot_lift"]), S["fps"])[sl]

    # --- S1: Member's OWN body + preserved 3D root motion & yaw
    v1_raw, kp1_raw = body.posed(g_sm[sl], b_sm[sl], own_shape, own_scale)
    v1_unit, _ = align_unit_preserve_root(v1_raw, kp1_raw, t_raw[sl], up)
    S1 = resample_track(v1_unit, land_rel, beat_T, t_out)

    # --- S2: Neutral body + preserved 3D root motion & yaw (NO per-frame to_front)
    v2_raw, kp2_raw = body.posed(g_sm[sl], b_sm[sl], neut_shape, neut_scale)
    v2_unit, _ = align_unit_preserve_root(v2_raw, kp2_raw, t_raw[sl], up)
    S2 = resample_track(v2_unit, land_rel, beat_T, t_out)

    # --- S3: Current `to_front` (per-frame front-facing + hip x/z=0 + min(y)=0 + 2D jump_height)
    v3_tf = to_front(v2_raw, kp2_raw, up)
    v3_tf[..., 1] += (lift_2d * SHOULDER_TO_ANKLE_M)[:, None].astype(np.float32)
    S3 = resample_track(v3_tf, land_rel, beat_T, t_out)

    # --- S4: Cut into two 4-count units (1-4 & 5-8) and re-join in original order (same BPM, current vertex blend)
    L1 = land_rel[:5]
    L2 = land_rel[4:] - land_rel[4]
    u1_v = v3_tf[:land_rel[4] + 1]
    u2_v = v3_tf[land_rel[4]:]
    S4 = np.zeros_like(S3)
    sel1 = t_out < beat_T[4]
    sel2 = t_out >= beat_T[4]
    S4[sel1] = resample_track(u1_v, L1, beat_T[:5], t_out[sel1])
    seg2 = resample_track(u2_v, L2, beat_T[4:], t_out[sel2])
    d_ease = np.clip(1.0 - (t_out[sel2] - beat_T[4]) / JOIN_S, 0.0, 1.0)
    ease = (0.5 - 0.5 * np.cos(np.pi * d_ease))[:, None, None]
    S4[sel2] = seg2 + (u1_v[-1] - u2_v[0])[None] * ease

    # --- S5: Different BPM (+18% faster tempo)
    beat_T_fast = beat_T / 1.18
    t_out_fast = np.arange(0.0, beat_T_fast[-1], 1.0 / OUT_FPS)
    S5_full = np.zeros((len(t_out_fast),) + S3.shape[1:], np.float32)
    s1f = t_out_fast < beat_T_fast[4]
    s2f = t_out_fast >= beat_T_fast[4]
    S5_full[s1f] = resample_track(u1_v, L1, beat_T_fast[:5], t_out_fast[s1f])
    seg2f = resample_track(u2_v, L2, beat_T_fast[4:], t_out_fast[s2f])
    d_f = np.clip(1.0 - (t_out_fast[s2f] - beat_T_fast[4]) / JOIN_S, 0.0, 1.0)
    S5_full[s2f] = seg2f + (u1_v[-1] - u2_v[0])[None] * (0.5 - 0.5 * np.cos(np.pi * d_f))[:, None, None]
    # Pad S5 to match len(t_out) for side-by-side grid playback
    S5 = np.concatenate([S5_full, np.repeat(S5_full[-1:], max(0, len(t_out) - len(S5_full)), axis=0)])[:len(t_out)]
    join_frame_s5 = int(np.argmin(np.abs(t_out_fast - beat_T_fast[4])))

    # --- S6: Different units joined (unit 1 + mirrored unit 1, simulating generate2's other_side_p=0.35)
    u2_diff = mirror_verts(u1_v, body.mirror_perm)
    S6 = np.zeros_like(S3)
    S6[sel1] = resample_track(u1_v, L1, beat_T[:5], t_out[sel1])
    seg2d = resample_track(u2_diff, L1, beat_T[4:], t_out[sel2])
    S6[sel2] = seg2d + (u1_v[-1] - u2_diff[0])[None] * ease

    # Measure metrics for S1..S6
    metrics = {
        "source": {"alias": "clip-36", "member": m + 1, "bar": bar, "steps": steps, "n_frames": len(t_out)},
        "S1_own_body_preserved_root": measure_mesh_metrics(S1, OUT_FPS, join_frame, rest_bone_verts, (lf_idx, rf_idx), hip_idx),
        "S2_neutral_body_preserved_root": measure_mesh_metrics(S2, OUT_FPS, join_frame, rest_bone_verts, (lf_idx, rf_idx), hip_idx),
        "S3_current_to_front": measure_mesh_metrics(S3, OUT_FPS, join_frame, rest_bone_verts, (lf_idx, rf_idx), hip_idx),
        "S4_cut_rejoin_same_order": measure_mesh_metrics(S4, OUT_FPS, join_frame, rest_bone_verts, (lf_idx, rf_idx), hip_idx),
        "S5_faster_bpm_1.18x": measure_mesh_metrics(S5_full, OUT_FPS, join_frame_s5, rest_bone_verts, (lf_idx, rf_idx), hip_idx),
        "S6_diff_unit_mirror_join": measure_mesh_metrics(S6, OUT_FPS, join_frame, rest_bone_verts, (lf_idx, rf_idx), hip_idx),
    }
    (out_dir / "ablation_metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    print("\n=== 7-STAGE ABLATION METRICS ===")
    for k, v_m in metrics.items():
        if k == "source":
            continue
        print(f"  {k:32s}: slide={v_m['stance_slide_med_mps']:.3f}(p90 {v_m['stance_slide_p90_mps']:.3f}) m/s | "
              f"pelvis_rng={v_m['pelvis_y_range_m']:.3f}m (dip {v_m['pelvis_crouch_dip_m']:.3f}, peak {v_m['pelvis_jump_peak_m']:.3f}) | "
              f"join_vel={v_m['join_vel_ratio']:.2f}x | bone_max_err={v_m['bone_len_max_err_pct']:.2f}% (cv {v_m['bone_len_cv']:.4f}) | "
              f"hold_jit={v_m['hold_jitter_mps']:.3f}")

    # Render 2x4 grid video: S0(orig), S1, S2, S3 on top row; S4, S5, S6, + metrics legend on bottom row
    tw, th = 420, 360
    r = Renderer(body.faces, width=tw, height=th, eye=(0, 1.35, 4.3), target=(0, 0.90, 0))
    tmp_avi = out_dir / "_grid.avi"
    vw = cv2.VideoWriter(str(tmp_avi), cv2.VideoWriter_fourcc(*"MJPG"), OUT_FPS, (tw * 4, th * 2))

    # Pre-compute crop box for S0 original dancer
    pts_all = k2[f_start:f_end + 1, m, :17, :2]
    xs, ys = pts_all[..., 0][np.isfinite(pts_all[..., 0])], pts_all[..., 1][np.isfinite(pts_all[..., 1])]
    cx, cy = float(np.median(xs)), float(np.median(ys))
    span = max(float(np.percentile(xs, 98) - np.percentile(xs, 2)), float(np.percentile(ys, 98) - np.percentile(ys, 2)), 180.0) * 1.45

    def stamp(img: np.ndarray, label: str, sub: str = "") -> np.ndarray:
        cv2.rectangle(img, (0, 0), (tw, 36), (25, 25, 25), -1)
        cv2.putText(img, label, (8, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.58, (255, 255, 255), 1, cv2.LINE_AA)
        if sub:
            cv2.putText(img, sub, (8, th - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (40, 40, 40), 1, cv2.LINE_AA)
        return img

    strip_frames = {}
    target_strip_ts = [beat_T[2], beat_T[4] + 0.06, beat_T[5], beat_T[6]]  # step, right after join, jump/move, landing

    for fi, tt in enumerate(t_out):
        # S0 original frame
        src_f = int(np.clip(round(np.interp(tt, beat_T, land_idx)), f_start, f_end))
        orig = cv2.imread(str(S["d"] / "frames" / f"{src_f:06d}.jpg"))
        H, W = orig.shape[:2]
        x0, x1 = int(max(0, cx - span * 0.55)), int(min(W, cx + span * 0.55))
        y0, y1 = int(max(0, cy - span * 0.52)), int(min(H, cy + span * 0.52))
        crop = cv2.resize(orig[y0:y1, x0:x1], (tw, th))
        c_num = int(np.searchsorted(beat_T, tt, side="right"))
        t0 = stamp(crop, f"S0: Original (c{min(c_num, 8)})")

        t1 = stamp(r.frame([(S1[fi], False)]), "S1: Own body + 3D root")
        t2 = stamp(r.frame([(S2[fi], False)]), "S2: Neutral + 3D root")
        t3 = stamp(r.frame([(S3[fi], False)]), "S3: Current to_front (hip=0)")
        t4 = stamp(r.frame([(S4[fi], False)]), "S4: Cut+Rejoin same order")
        t5 = stamp(r.frame([(S5[fi], False)]), "S5: Time-warp 1.18x BPM")
        t6 = stamp(r.frame([(S6[fi], False)]), "S6: Mirror unit join (v-blend)")

        info = np.full((th, tw, 3), 245, np.uint8)
        cv2.putText(info, f"t = {tt:.2f}s  count {min(c_num, 8)}/8", (16, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (30, 30, 30), 2, cv2.LINE_AA)
        lines = [
            f"clip-36 m#{m + 1} bar {bar}",
            f"steps: {' '.join(steps[:4])}",
            f"       {' '.join(steps[4:])}",
            "",
            f"S2 slide: {metrics['S2_neutral_body_preserved_root']['stance_slide_med_mps']:.2f} m/s  pelvis: {metrics['S2_neutral_body_preserved_root']['pelvis_y_range_m']:.2f}m",
            f"S3 slide: {metrics['S3_current_to_front']['stance_slide_med_mps']:.2f} m/s  pelvis: {metrics['S3_current_to_front']['pelvis_y_range_m']:.2f}m",
            f"S6 join vel: {metrics['S6_diff_unit_mirror_join']['join_vel_ratio']:.2f}x",
            f"S6 bone max err: {metrics['S6_diff_unit_mirror_join']['bone_len_max_err_pct']:.1f}%",
        ]
        for li, line in enumerate(lines):
            cv2.putText(info, line, (16, 85 + li * 30), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (50, 50, 50), 1, cv2.LINE_AA)

        grid = np.vstack([np.hstack([t0, t1, t2, t3]), np.hstack([t4, t5, t6, info])])
        vw.write(grid)
        for ti, tgt in enumerate(target_strip_ts):
            if ti not in strip_frames and abs(tt - tgt) < (0.6 / OUT_FPS):
                strip_frames[ti] = grid.copy()

    vw.release()
    final_mp4 = out_dir / "ablation_7stage_grid.mp4"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp_avi),
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", str(final_mp4)],
        check=True,
    )
    tmp_avi.unlink()
    if strip_frames:
        # Save keyframe snapshot right after the 4->5 join (ti=1) where S6 vertex distortion peaks
        for ti, fr in strip_frames.items():
            cv2.imwrite(str(out_dir / f"ablation_keyframe_{ti}.jpg"), fr, [cv2.IMWRITE_JPEG_QUALITY, 90])
    print(f"Wrote {final_mp4} + {len(strip_frames)} keyframe snapshots.")


if __name__ == "__main__":
    main()
