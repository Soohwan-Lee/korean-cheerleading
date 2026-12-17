"""Load a posebench window into a beat-aligned session dict and recompute derived pose features.

Why this exists:
  Evaluation, canonical decoding, sheet export, move mining, and generation all start from the same
  stitched, occlusion-masked, beat-aligned squad tensor `S`. Splitting session loading and `derive(S)`
  out of `pilot_eval.py` lets those tools load a window without pulling in the grading layer, and
  lets self-tests perturb `S["k3"]` and recompute derived features cleanly.
"""

from __future__ import annotations

import json
import os
import re
import warnings

import cv2
import numpy as np

from clips import media_root, work_root
from geom3d import (
    L_ELB,
    L_HIP,
    L_SHO,
    L_WRI,
    R_ELB,
    R_HIP,
    R_SHO,
    R_WRI,
    angle,
    covered_by_bodies,
    fuse_2d_inplane,
    mirrored,
    segment_dirs,
)
from hit_timing import fill_short_glitches, hit_offsets, plausibility, wrist_speed
from track_stitch import (
    _BoxesWithCuts,
    _stitch_tracks,
    compute_squad_context,
    detect_entrance_exit,
    duplicate_frames,
    filter_boxes_to_range,
    load_appearance,
    outside_squad_tids,
)


def _load_window_floor_homography(wid: str) -> np.ndarray | None:
    """Load optional 3x3 image->stage floor homography from `<KC_MEDIA_ROOT>/library/<vid>/analysis.json`."""
    vid = re.sub(r"_\d+-\d+(?:_f\d+(?:\.\d+)?)?$", "", wid)
    ap = media_root() / "library" / vid / "analysis.json"
    if not ap.exists():
        return None
    try:
        doc = json.loads(ap.read_text(encoding="utf-8"))
        floor = doc.get("floor")
        if not floor or "imagePoints" not in floor or "stagePoints" not in floor:
            return None
        H, _ = cv2.findHomography(
            np.asarray(floor["imagePoints"], dtype=np.float64),
            np.asarray(floor["stagePoints"], dtype=np.float64),
        )
        return H
    except (OSError, ValueError, KeyError, cv2.error):
        return None


def load_audio(path: str) -> dict:
    """The analyzer's `audio` block, from a library analysis.json or a `kc-analyze audio` output."""
    with open(path, encoding="utf-8") as fh:
        an = json.loads(fh.read())
    return an.get("audio", an)


def load_session(wid: str, model: str, audio_path: str, n_members: int | None = None) -> dict:
    """Members' 3D poses on the beat grid: stitched members (occluded frames NaN), body-frame segment
    directions, wrist speeds, hit offsets and the frame where the group lands on every beat."""
    d = work_root() / wid
    z = np.load(d / f"pose_{model}.npz")
    tr = json.loads((d / "tracks.json").read_text())
    fps = float(tr["fps"])
    t0 = float(tr["frames"][0]["t"])
    t = t0 + np.arange(len(tr["frames"])) / fps
    tids = [int(x) for x in z["tids"]]
    raw_boxes: dict[int, dict[int, list]] = {tid: {} for tid in tids}
    for fi, f in enumerate(tr["frames"]):
        for r in f["boxes"]:
            raw_boxes[int(r[5])][fi] = r
    img_size: tuple[float, float] | None = (float(tr["size"][0]), float(tr["size"][1])) if "size" in tr else None
    floor_H = _load_window_floor_homography(wid) if (n_members is None or n_members >= 2) else None
    est_n = n_members
    if est_n is None:
        counts_f = np.bincount([fi for bm in raw_boxes.values() for fi in bm], minlength=len(tr["frames"]))
        est_n = int(np.median(counts_f[counts_f > 0])) if (counts_f > 0).any() else 1
    squad_ctx = compute_squad_context(
        raw_boxes, tids, est_n, len(tr["frames"]), floor_H=floor_H, img_size=img_size, fps=fps
    )
    skip_tids = outside_squad_tids(raw_boxes, tids, squad_ctx)

    n_frames_tot = len(tr["frames"])
    if os.environ.get("KC_TRIM_EDGES", "1") != "0":
        active_start, active_end = detect_entrance_exit(
            raw_boxes, tids, est_n, n_frames_tot, fps, squad_ctx, skip_tids
        )
    else:
        active_start, active_end = 0, n_frames_tot
    work_boxes = raw_boxes
    if active_start > 0 or active_end < n_frames_tot:
        trimmed = filter_boxes_to_range(raw_boxes, active_start, active_end)
        if any(bool(bm) for bm in trimmed.values()):
            work_boxes = trimmed
        else:
            active_start, active_end = 0, n_frames_tot

    rt = d / "pose_rtmw-x.npz"
    rtmw_kp = None
    if rt.exists():
        zr = np.load(rt)
        if "tids" not in zr.files or [int(x) for x in zr["tids"]] == tids:
            rtmw_kp = zr["kp"]
    if os.environ.get("KC_SPLIT_SWAPS", "1") != "0":
        from track_split import detect_tracklet_swaps
        cuts, cut_events = detect_tracklet_swaps(
            work_boxes,
            tids,
            rtmw_kp,
            frames_dir=d / "frames",
            fps=fps,
            floor_H=floor_H,
            img_size=img_size,
            skip_tids=skip_tids,
            n_members=est_n,
        )
    else:
        cuts, cut_events = {}, []
    boxes = _BoxesWithCuts(
        work_boxes,
        cuts=cuts,
        cut_events=cut_events,
        floor_H=floor_H,
        img_size=img_size,
        skip_tids=skip_tids,
    )
    app = load_appearance(d)
    k3, M, member_cols, member_pieces = _stitch_tracks(
        z["kp3d"],
        boxes,
        tids,
        n_members,
        fps=fps,
        app=app,
        cuts=cuts,
        floor_H=floor_H,
        img_size=img_size,
    )
    # Visibility, per joint: a joint covered by the body of a dancer in front (feet lower = closer to the
    # camera) is hidden; the 3D model still returns it, but as a guess, so it is not graded. The front
    # dancer's body is their skeleton drawn thick (torso, limbs, head), not their box: a box also covers
    # the gaps beside their arms and legs, where the dancer behind is in plain view. Only hidden joints
    # are dropped (an arm on the free side is still graded); a hidden torso drops the whole member.
    from track_split import stitch_member_array
    kp2_all = z["kp"]  # loaded once (indexing the npz itself decompresses the array again every time)
    k2m = stitch_member_array(kp2_all, member_pieces)
    col_of = {tid: i for i, tid in enumerate(tids)}
    trimmed_handover = getattr(boxes, "trimmed_handover", None) or [{} for _ in member_pieces]
    hidden = np.zeros(k3.shape[:3], bool)
    for fi in range(k3.shape[0]):
        present = [tid for tid in tids if fi in boxes[tid]]
        own = []  # the track each member is at this frame
        for pieces in member_pieces:
            mine = [tids[c] for c, fr in pieces if fi in fr]
            own.append(mine[0] if mine else None)
        if len(present) < 2:
            continue
        cov = covered_by_bodies(k2m[fi, :, :17, :2], kp2_all[fi, [col_of[t_] for t_ in present], :17, :2])
        feet = np.array([boxes[t_][fi][3] for t_ in present])
        present_arr = np.array(present)
        for m, tid in enumerate(own):
            if tid is None:
                continue
            not_self = present_arr != tid
            self_trimmed = trimmed_handover[m].get(fi)
            if self_trimmed:
                not_self = not_self & ~np.isin(present_arr, list(self_trimmed))
            front = (feet >= boxes[tid][fi][3]) & not_self
            hidden[fi, m, :17] = cov[m][:, front].any(-1)
    # Phantom elbow bend: where an independent 2D model (pose_crosscheck.py) sees the arm straight at the
    # member's full reach, the arm cannot be bent, so a 3D bend there is an estimation error: the elbow is
    # put back on the shoulder-wrist line (keeping where the hand is). Elsewhere the 3D arm is kept.
    straightened = np.zeros((k3.shape[0], k3.shape[1]), float)
    xc = d / f"xcheck_{model}.npz"
    elbow2d = reach2d = None
    st = None
    if xc.exists() and rtmw_kp is not None:
        # recomputed on this session's own member stitching, so member slots always line up (the cached
        # file follows whatever stitching was current when it was written)
        from pose_crosscheck import straight_arms_2d
        st, elbow2d, reach2d = straight_arms_2d(stitch_member_array(rtmw_kp, member_pieces))
    elif xc.exists():
        xz = np.load(xc)
        st = xz["straight"]
        if xz["elbow2d"].shape[:2] == k3.shape[:2]:
            elbow2d, reach2d = xz["elbow2d"], (xz["reach"] if "reach" in xz.files else None)
    if st is not None and st.shape[:2] == k3.shape[:2]:
        for j, (s_, e_, w_) in enumerate(((L_SHO, L_ELB, L_WRI), (R_SHO, R_ELB, R_WRI))):
            fm = st[..., j]
            up = np.linalg.norm(k3[..., e_, :] - k3[..., s_, :], axis=-1)
            lo = np.linalg.norm(k3[..., w_, :] - k3[..., e_, :], axis=-1)
            share = (up / np.maximum(up + lo, 1e-9))[..., None]
            fixed = k3[..., s_, :] + (k3[..., w_, :] - k3[..., s_, :]) * share
            k3[..., e_, :] = np.where(fm[..., None], fixed, k3[..., e_, :])
            straightened += fm / 2
    fused = None
    if os.environ.get("KC_FUSE2D", "0") == "1" and rtmw_kp is not None:
        k2r = stitch_member_array(rtmw_kp, member_pieces)
        k2r[np.isnan(k3[:, :, 0, 0])] = np.nan
        k3, fused = fuse_2d_inplane(k3, k2r)
    occluded = hidden[:, :, [L_SHO, R_SHO, L_HIP, R_HIP]].sum(-1) >= 2
    hidden[occluded] = True
    k3[hidden] = np.nan
    S = {"app": app, "d": d, "t": t, "t0": t0, "fps": fps, "k3": k3, "M": M, "member_cols": member_cols,
         "member_pieces": member_pieces, "track_cuts": cut_events, "_rtmw_kp": rtmw_kp,
         "dup_frames": duplicate_frames(member_cols, tids, boxes, member_pieces), "tids": tids,
         "boxes": boxes, "occluded": occluded, "hidden": hidden, "straightened": straightened,
         "elbow2d": elbow2d, "reach2d": reach2d, "fused2d": fused, "audio": load_audio(audio_path),
         "active_range": (active_start, active_end),
         "trim_start_s": round(active_start / fps, 3),
         "trim_end_s": round((n_frames_tot - active_end) / fps, 3)}
    return derive(S)


def derive(S: dict) -> dict:
    """Everything measured from the members' 3D poses S["k3"] on the beat grid. Call again after changing
    k3 (the self-test plants known errors this way)."""
    t, t0, fps, k3, M, audio = S["t"], S["t0"], S["fps"], S["k3"], S["M"], S["audio"]
    if M <= 0:
        raise ValueError("Cannot derive session features with M=0 members (no people detected).")
    beats = np.array(audio["beats"], float)
    counts = audio["counts"]
    beat_s = float(np.median(np.diff(beats)))
    beats_in = (beats >= t[0] + beat_s) & (beats <= t[-1] - beat_s)

    dirs = [segment_dirs(k3[:, m]) for m in range(M)]
    mdirs = [mirrored(x) for x in dirs]
    speeds = [wrist_speed(k3[:, m], fps) for m in range(M)]
    plaus = [plausibility(k3[:, m]) for m in range(M)]
    fills = [fill_short_glitches(k3[:, m], plaus[m]["ok"]) for m in range(M)]
    k3_fill = np.stack([f_[0] for f_ in fills], axis=1) if M else k3

    # --- noise floor: frame-to-frame direction change while the hands are still (holds)
    still = []
    for m in range(M):
        s = speeds[m]
        calm = max(0.3, float(np.nanpercentile(s, 15))) if np.isfinite(s).any() else 0.3
        for name in ("L upper arm", "R upper arm", "L forearm", "R forearm"):
            a = angle(dirs[m][name][1:], dirs[m][name][:-1])
            ok = (s[1:] < calm) & (s[:-1] < calm) & ~np.isnan(a)
            still.append(a[ok])
    still = np.concatenate(still) if still else np.array([])
    noise = float(np.median(still) * 1.4826 / np.sqrt(2)) if len(still) else float("nan")

    # --- hit timing per member, then sample poses where the group actually lands (beat + group offset):
    # comparing at the bare beat time catches arms mid-snap whenever the whole team hits a little late
    offsets = np.stack([hit_offsets(speeds[m], t, beats, beat_s) for m in range(M)], axis=1)  # (B, M)
    with np.errstate(all="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        group_off = np.nanmedian(offsets, axis=1)
        # the group's lateness against the beat is steady over a few counts: a rolling median over
        # +-3 counts keeps one member's sudden movement from moving everyone's grading moment
        gw = np.array([np.nanmedian(offsets[max(0, b - 3):b + 4]) if np.isfinite(offsets[max(0, b - 3):b + 4]).any()
                       else np.nan for b in range(len(group_off))])
        group_off = np.where(np.isfinite(gw), gw, group_off)
    land = beats + np.clip(np.nan_to_num(group_off), -0.4 * beat_s, 0.4 * beat_s)
    beat_idx = np.clip(np.round((land - t0) * fps).astype(int), 0, len(t) - 1)
    # holds: the group's hands are (nearly) still at the landing frame -> grade angles; otherwise only timing
    with np.errstate(all="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        gspeed = np.nanmedian(np.stack(speeds, axis=1), axis=1)
    hold_thr = float(np.nanpercentile(gspeed, 40))
    is_hold = gspeed[beat_idx] <= hold_thr
    S.update({"beats": beats, "counts": counts, "beat_s": beat_s, "beats_in": beats_in, "dirs": dirs, "mdirs": mdirs,
              "speeds": speeds, "plausible": [p_["ok"] for p_ in plaus], "plaus": plaus,
              "k3_fill": k3_fill, "filled": [f_[1] for f_ in fills], "noise": noise, "offsets": offsets, "group_off": group_off, "beat_idx": beat_idx,
              "is_hold": is_hold})
    return S
