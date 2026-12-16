"""Measure whether choreography generation changes actually improve physical motion quality (Stage 4 Part 2).

Why this exists:
  Visual checks alone miss subtle foot sliding, join snaps, or bone stretching. Comparing before/after
  renders on the same seed, song, and 8-bar routine quantifies 5 physical/kinematic metrics directly
  on the rendered MHR meshes:
  1. Stance foot slide (m/s, median & p90) using true rest-body sole vertices within 5 cm of floor
  2. Pelvis vertical trajectory (range, crouch dip, jump peak in m)
  3. Join velocity discontinuity across all 15 unit joins (mean & worst-case ratio vs median speed)
  4. Post-synthesis bone-length distortion (CV & max % error across upper/lower arms and legs)
  5. Hold stability (mean vertex speed on calmest 25% frames)
Plus planner hygiene: mean/max join gap, max mirror join gap, zero-graded units.

Also composes a side-by-side BEFORE vs AFTER video & keyframe strip in <KC_MEDIA_ROOT>/posebench/agy/gen_compare/.

usage (sam3d group, PYTHONPATH=<sam-3d-body repo>):
  $env:KC_MEDIA_ROOT="$env:USERPROFILE\\Desktop\\github\\KC-local"
  $env:PYTHONPATH="$env:KC_MEDIA_ROOT\\third_party\\sam-3d-body"
  uv --project services/posebench run --group sam3d python -u services/posebench/gen_metrics.py --seed 1
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from pathlib import Path

import cv2
import numpy as np

from avatar import MHR_L_HIP, MHR_L_SHO, MHR_R_HIP, MHR_R_SHO, MHRBody
from clips import media_root, work_root
from generate import OUT_FPS
from moves import load_sources


def find_body_vertex_sets(body: MHRBody) -> dict:
    """Identify true sole/foot vertices, hip vertices, and limb-bone proxy vertex pairs on the rest mesh."""
    v0, kp0 = body.posed(np.zeros((1, 3)), np.zeros((1, 133)))
    vr, kr = v0[0], kp0[0]
    # Note: in MHR rest pose, y is vertical up (head highest, soles lowest), x is left (+x) / right (-x)
    # Verify vertical axis from shoulders vs hips
    up_v = (kr[MHR_L_SHO] + kr[MHR_R_SHO]) / 2 - (kr[MHR_L_HIP] + kr[MHR_R_HIP]) / 2
    y_axis = int(np.argmax(np.abs(up_v)))
    y_sign = 1.0 if up_v[y_axis] > 0 else -1.0
    h = vr[:, y_axis] * y_sign
    x_v = kr[MHR_L_SHO] - kr[MHR_R_SHO]
    x_axis = int(np.argmax(np.abs(x_v)))
    x_sign = 1.0 if x_v[x_axis] > 0 else -1.0
    lat = vr[:, x_axis] * x_sign

    h_min = float(h.min())
    sole_mask = h <= h_min + 0.04  # bottom 4 cm = actual soles of feet!
    lf_idx = np.where(sole_mask & (lat > 0.02))[0]
    rf_idx = np.where(sole_mask & (lat < -0.02))[0]

    hip_c = (kr[MHR_L_HIP] + kr[MHR_R_HIP]) / 2
    hip_idx = np.argsort(np.linalg.norm(vr - hip_c[None], axis=-1))[:40]

    def nv(pt):
        return int(np.argmin(np.linalg.norm(vr - pt[None], axis=-1)))

    # Limb bone proxies from rest MHR70 keypoints (5,6 sho; 7,8 elb; 9,10 hip; 11,12 kne; 13,14 ank; 41,62 wri)
    # Validate wrist indices by picking vertices furthest outward along arms if needed
    bone_pairs = [
        ("L_upper_arm", nv(kr[5]), nv(kr[7])),
        ("R_upper_arm", nv(kr[6]), nv(kr[8])),
        ("L_thigh", nv(kr[9]), nv(kr[11])),
        ("R_thigh", nv(kr[10]), nv(kr[12])),
        ("L_shin", nv(kr[11]), nv(kr[13])),
        ("R_shin", nv(kr[12]), nv(kr[14])),
    ]
    # Add forearm proxies via hand tips (furthest lateral vertices on left/right in T-like rest pose or kp 41/62)
    for name, elb_k, wri_k in (("L_forearm", 7, 62), ("R_forearm", 8, 41)):
        if wri_k < len(kr) and np.linalg.norm(kr[wri_k] - kr[elb_k]) > 0.15:
            bone_pairs.append((name, nv(kr[elb_k]), nv(kr[wri_k])))
    return {"lf": lf_idx, "rf": rf_idx, "hip": hip_idx, "bones": bone_pairs}


def compute_metrics(track_path: Path, routine_path: Path, vsets: dict) -> dict:
    z = np.load(track_path)
    t_out, v, beat_times = z["t_out"], z["track"], z["beat_times"]
    rt = json.loads(routine_path.read_text(encoding="utf-8"))

    # 1. Stance foot slide (m/s) on true sole vertices while grounded (min y < 0.05m)
    lf, rf = vsets["lf"], vsets["rf"]
    l_pos = v[:, lf].mean(axis=1)
    r_pos = v[:, rf].mean(axis=1)
    l_y = v[:, lf, 1].min(axis=1)
    r_y = v[:, rf, 1].min(axis=1)
    l_spd = np.linalg.norm(np.diff(l_pos[:, [0, 2]], axis=0), axis=-1) * OUT_FPS
    r_spd = np.linalg.norm(np.diff(r_pos[:, [0, 2]], axis=0), axis=-1) * OUT_FPS
    l_g = (l_y[:-1] < 0.05) & (l_y[1:] < 0.05)
    r_g = (r_y[:-1] < 0.05) & (r_y[1:] < 0.05)
    slides = np.concatenate([l_spd[l_g], r_spd[r_g]])
    slide_med = float(np.median(slides)) if len(slides) else 0.0
    slide_p90 = float(np.percentile(slides, 90)) if len(slides) else 0.0

    # 2. Pelvis vertical trajectory
    hip_y = v[:, vsets["hip"], 1].mean(axis=1)
    pelvis_range = float(hip_y.max() - hip_y.min())
    pelvis_dip = float(np.median(hip_y) - hip_y.min())
    pelvis_peak = float(hip_y.max() - np.median(hip_y))

    # 3. Join velocity discontinuity across ALL unit joins (every 4 beats): both absolute m/s & ratio
    v_spd = np.linalg.norm(np.diff(v, axis=0), axis=-1).mean(axis=1) * OUT_FPS
    med_spd = float(np.median(v_spd)) + 1e-6
    join_ratios, join_abs = [], []
    for k in range(1, len(rt["units"])):
        if 4 * k >= len(beat_times):
            break
        jf = int(np.argmin(np.abs(t_out - beat_times[4 * k])))
        if 2 <= jf < len(v_spd) - 2:
            pk = float(np.max(v_spd[jf - 1:jf + 2]))
            join_abs.append(pk)
            join_ratios.append(pk / med_spd)

    # 4. Bone-length distortion across whole track
    cvs, max_errs = [], []
    per_bone = {}
    for bname, a, b in vsets["bones"]:
        L = np.linalg.norm(v[:, b] - v[:, a], axis=-1)
        ref = float(np.median(L)) + 1e-9
        cv = float(np.std(L) / ref)
        me = float(np.max(np.abs(L - ref) / ref) * 100.0)
        cvs.append(cv)
        max_errs.append(me)
        per_bone[bname] = round(me, 2)

    # 5. Hold stability (calmest 25% frames)
    calm = float(np.percentile(v_spd, 25))
    hold_jit = float(np.mean(v_spd[v_spd <= calm]))

    return {
        "stance_slide_med_mps": round(slide_med, 3),
        "stance_slide_p90_mps": round(slide_p90, 3),
        "grounded_samples": len(slides),
        "pelvis_y_range_m": round(pelvis_range, 3),
        "pelvis_crouch_dip_m": round(pelvis_dip, 3),
        "pelvis_jump_peak_m": round(pelvis_peak, 3),
        "join_vel_abs_mean_mps": round(float(np.mean(join_abs)), 3) if join_abs else 0.0,
        "join_vel_abs_max_mps": round(float(np.max(join_abs)), 3) if join_abs else 0.0,
        "join_vel_ratio_mean": round(float(np.mean(join_ratios)), 2) if join_ratios else 1.0,
        "join_vel_ratio_max": round(float(np.max(join_ratios)), 2) if join_ratios else 1.0,
        "bone_len_cv": round(float(np.mean(cvs)), 4),
        "bone_len_max_err_pct": round(float(np.max(max_errs)), 2),
        "per_bone_max_err_pct": per_bone,
        "hold_jitter_mps": round(hold_jit, 3),
        "hold_share": rt["hold_share"],
        "mean_join_gap": rt["mean_join_gap"],
        "max_join_gap": rt.get("max_join_gap"),
        "max_mirror_gap": rt.get("max_mirror_gap"),
        "zero_graded_units": rt.get("zero_graded_units"),
        "distinct_sources": rt["distinct_sources"],
    }


def make_side_by_side(before_mp4: Path, after_mp4: Path, out_mp4: Path, strip_jpg: Path) -> None:
    cap_b = cv2.VideoCapture(str(before_mp4))
    cap_a = cv2.VideoCapture(str(after_mp4))
    n = min(int(cap_b.get(cv2.CAP_PROP_FRAME_COUNT)), int(cap_a.get(cv2.CAP_PROP_FRAME_COUNT)))
    w, h = 640, 360
    tmp = out_mp4.with_suffix(".avi")
    vw = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"MJPG"), OUT_FPS, (w * 2, h))
    picks = {int(n * f) for f in (0.15, 0.38, 0.62, 0.85)}
    strip = []
    for fi in range(n):
        okb, fb = cap_b.read()
        oka, fa = cap_a.read()
        if not okb or not oka:
            break
        fb = cv2.resize(fb, (w, h))
        fa = cv2.resize(fa, (w, h))
        cv2.rectangle(fb, (0, 0), (260, 34), (40, 40, 180), -1)
        cv2.putText(fb, "BEFORE (legacy to_front)", (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.58, (255, 255, 255), 1, cv2.LINE_AA)
        cv2.rectangle(fa, (0, 0), (310, 34), (40, 140, 50), -1)
        cv2.putText(fa, "AFTER (unit root + param blend)", (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.58, (255, 255, 255), 1, cv2.LINE_AA)
        frame = np.hstack([fb, fa])
        vw.write(frame)
        if fi in picks:
            strip.append(frame)
    cap_b.release()
    cap_a.release()
    vw.release()
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp),
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", str(out_mp4)],
        check=True,
    )
    tmp.unlink()
    if strip:
        cv2.imwrite(str(strip_jpg), np.vstack(strip), [cv2.IMWRITE_JPEG_QUALITY, 90])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--bars", type=int, default=8)
    ap.add_argument("--members", type=int, default=5)
    a = ap.parse_args()

    sources = load_sources()
    # Use clip-100 audio (index 2), matching demo-v2
    audio_path = str(media_root() / sources[2][2])
    env = {**os.environ, "KC_MEDIA_ROOT": str(media_root())}

    before_name = f"agy_before_s{a.seed}"
    after_name = f"agy_after_s{a.seed}"
    for name, legacy in ((before_name, True), (after_name, False)):
        cmd = [
            "uv", "--project", "services/posebench", "run", "--group", "sam3d",
            "python", "-u", "services/posebench/generate2.py", audio_path,
            "--members", str(a.members), "--seed", str(a.seed), "--bars", str(a.bars),
            "--out", name, "--save-track",
        ]
        if legacy:
            cmd.append("--legacy")
        print(f"\n>>> Running generate2 ({name}, legacy={legacy})...")
        subprocess.run(cmd, check=True, env=env)

    body = MHRBody()
    vsets = find_body_vertex_sets(body)
    print(f"\nRest sole vertices: L={len(vsets['lf'])}, R={len(vsets['rf'])}, bones={len(vsets['bones'])}")

    gen_root = work_root() / "gen"
    m_before = compute_metrics(gen_root / before_name / "track.npz", gen_root / before_name / "routine.json", vsets)
    m_after = compute_metrics(gen_root / after_name / "track.npz", gen_root / after_name / "routine.json", vsets)

    cmp_dir = work_root() / "agy" / "gen_compare"
    cmp_dir.mkdir(parents=True, exist_ok=True)
    result = {"seed": a.seed, "bars": a.bars, "members": a.members, "before": m_before, "after": m_after}
    (cmp_dir / f"metrics_seed{a.seed}.json").write_text(json.dumps(result, indent=2), encoding="utf-8")

    print("\n=== BEFORE vs AFTER QUANTITATIVE COMPARISON (SAME SEED) ===")
    keys = [
        "stance_slide_med_mps", "stance_slide_p90_mps",
        "pelvis_y_range_m", "pelvis_crouch_dip_m", "pelvis_jump_peak_m",
        "join_vel_abs_mean_mps", "join_vel_abs_max_mps",
        "join_vel_ratio_mean", "join_vel_ratio_max",
        "bone_len_cv", "bone_len_max_err_pct",
        "hold_jitter_mps", "hold_share",
        "mean_join_gap", "max_join_gap", "max_mirror_gap", "zero_graded_units",
    ]
    for k in keys:
        print(f"  {k:24s}: BEFORE={m_before[k]!s:>8s}  ->  AFTER={m_after[k]!s:>8s}")

    make_side_by_side(
        gen_root / before_name / "preview.mp4",
        gen_root / after_name / "preview.mp4",
        cmp_dir / f"before_vs_after_seed{a.seed}.mp4",
        cmp_dir / f"before_vs_after_seed{a.seed}_strip.jpg",
    )
    print(f"\nSaved side-by-side video & strip -> {cmp_dir}")


if __name__ == "__main__":
    main()
