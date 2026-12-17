"""Offline tracklet stitching: turn fragmented tracker IDs into consistent per-member tracks.

Why this exists:
  Online trackers (ByteTrack) break a dancer's track whenever someone crosses in front of them, and
  can even swap dancers inside one tracklet. Linking all fragments globally via min-cost flow (after
  `track_split` cuts suspected intra-tracklet swaps) keeps each squad member in one left-to-right
  slot across the whole window without letting an early wrong join strand later fragments.
"""

from __future__ import annotations

import math
import os
import warnings
from itertools import combinations

import cv2
import numpy as np

STITCH = os.environ.get("KC_STITCH", "flow")  # "greedy" = the earlier stitching, kept for comparison
REID_W = 20  # frames of link cost per unit of appearance distance above REID_MID (negative below: a bonus)
REID_MID = 0.38  # clip-101: same person 8-sample means median 0.33, different people 0.45 (weak, so soft)
LINK_SPEED = 0.5  # box heights per second a dancer can plausibly travel while unseen (walk / formation change)
HANDOVER_OVERLAP = 2  # max frames two linked track ids may both have a box in (tracker ID hand-over)
# Edited solo tutorial videos (n_members == 1) use short crossfade dissolves (~0.1-0.35 s, 4-10 frames at 30 fps)
# between cuts where the outgoing and incoming boxes of the same solo dancer coexist; keep HANDOVER_OVERLAP = 2
# for multi-dancer videos so two dancers' overlapping tracklets still cannot pile onto one member.
SOLO_CROSSFADE_S = 0.35
# A new track id may start up to this long before the old one's last box, as long as they share at most
# HANDOVER_OVERLAP frames: the old id often flickers on for a few frames after the tracker has already switched
# (clip-37: 0.2-0.7 s, no shared frame). Longer than this, the two ids are two people standing together.
HANDOVER_SPAN_S = 1.0
LINK_DIST_W = 80.0  # concave spatial link cost (2D fallback when no floor homography is available)
LINK_SIZE_W = 40.0  # height-ratio link cost (2D fallback)

# Squad-region background rejection (active when n_members >= 2 and floor homography is available).
# Anchored on the 5 standard windows: real back-row dancers sit within y_back + 0.20 m and >= 0.66 * h_squad,
# while background staff/passersby (e.g. clip-75 bar 25-28) sit behind y_back + 0.35 m at <= 0.60 * h_squad.
BG_DEPTH_MARGIN_M = 0.35
BG_SMALL_H_RATIO = 0.62
BG_FAR_DEPTH_M = 1.20
BG_SIDE_MARGIN_M = 0.90
SQUAD_EXTENT_HALF_WIN_S = 2.0  # local rolling-median window (+-2 s) for time-varying squad x-extent
BG_CLUSTER_GAP_STEP = 2.5  # max lateral gap (in squad steps, floor 1.8 m) to belong to the squad cluster
BG_CLUSTER_GAP_FLOOR_M = 1.80
BG_MAX_GROW_STEP = 1.5  # max lateral growth of x_lo_t/x_hi_t beyond global bounds (in squad steps, 0.80..1.50 m)

# Rule-based entrance / exit detection on multi-member clips (before first / after last stable formation).
ENTRANCE_MIN_CLIP_S = 8.0
ENTRANCE_BIN_S = 1.5
ENTRANCE_STEP_S = 0.5
ENTRANCE_STABLE_BINS = 2  # 2 consecutive 1.5 s bins (step 0.5 s) = 2.0 s sustained stable formation
ENTRANCE_MIN_PRES_FRAC = 0.80  # required in-squad count >= 80% of squad size
ENTRANCE_MIN_PRES_TIME_FRAC = 0.80  # >= 80% of frames in a 1.5 s bin meet min_pres (tolerates <=0.3 s drops)
ENTRANCE_MAX_MED_DISP_M = 0.75  # median 1.5 s ground-contact net displacement (m)
ENTRANCE_MAX_P75_DISP_M = 1.05  # p75 1.5 s ground-contact net displacement (m)
ENTRANCE_MAX_TRIM_FRAC = 0.25  # guardrail: never trim more than 25% from either end
ENTRANCE_MIN_TRIM_S = 0.5  # ignore tiny <= 0.5 s edge warmups

# Floor-aware link gates & fps-normalised costs (in seconds of video * fps, comparable to -len(frames)).
FLOOR_ANCHOR_WIN_S = 0.83  # time-based anchor span (~25 f at 30 fps, ~12 f at 15 fps)
FLOOR_WIDE_ANCHOR_S = 1.5  # wider local anchor window resisting brief end-of-tracklet drift
FLOOR_MAX_GAP_S = 20.0
FLOOR_SLOT_RETURN_GAP_S = 45.0  # allow reconnecting to the exact same floor slot after a long occlusion
FLOOR_SLOT_RETURN_DIST_M = 0.75
FLOOR_SLOT_RETURN_DH = 0.16
FLOOR_MAX_DY_M = 1.35
FLOOR_MAX_DX_M = 2.55
FLOOR_MAX_DH = 0.22
FLOOR_KNEEL_DIST_M = 0.45  # allow larger height change (kneel <-> stand) when standing on the same spot
FLOOR_KNEEL_MAX_DH = 0.65
FLOOR_TRACK_INIT_S = 1.0  # cost (seconds) to start a new member path so one dancer is not split across two IDs
HANDOVER_OVERLAP_S = 0.15  # fps-scaled handover overlap (~2f at 15 fps, ~4f at 30 fps)
HANDOVER_SAME_MAX_S = 2.0  # allow longer duplicate-ID handover overlap when boxes clearly track the same person
HANDOVER_SAME_IOU = 0.30  # overlap > ov_tol allowed if boxes track the exact same person
HANDOVER_SAME_FLOOR_M = 0.55
HANDOVER_SAME_DH = 0.18


class _BoxesWithCuts(dict):
    """Dict of `{tid: {fi: box}}` carrying optional swap cuts and floor context so external callers
    (e.g. `members_from_tracks(kp, S["boxes"], S["tids"], ...)`) reuse the exact same stitching."""

    def __init__(
        self,
        data: dict,
        cuts: dict[int, list[int]] | None = None,
        cut_events: list[dict] | None = None,
        floor_H: np.ndarray | None = None,
        img_size: tuple[float, float] | None = None,
        skip_tids: set[int] | None = None,
    ):
        super().__init__(data)
        self.cuts = cuts or {}
        self.cut_events = cut_events or []
        self.floor_H = floor_H
        self.img_size = img_size
        self.skip_tids = skip_tids
        self.trimmed_handover: list[dict[int, set[int]]] | None = None


def _proj_floor(b_arr: np.ndarray, floor_H: np.ndarray, img_size: tuple[float, float]) -> np.ndarray:
    W, Himg = img_size
    pts = np.stack([0.5 * (b_arr[:, 0] + b_arr[:, 2]) / W, b_arr[:, 3] / Himg], axis=1).reshape(-1, 1, 2)
    return cv2.perspectiveTransform(pts.astype(np.float64), floor_H).reshape(-1, 2)


def _main_lateral_cluster(xs: np.ndarray, max_gap: float) -> np.ndarray:
    """Keep the contiguous lateral cluster containing the median x (drops isolated off-stage bystanders)."""
    if len(xs) <= 1:
        return xs
    sx = np.sort(xs)
    splits = np.where(np.diff(sx) > max_gap)[0]
    if len(splits) == 0:
        return sx
    starts = np.concatenate(([0], splits + 1))
    ends = np.concatenate((splits + 1, [len(sx)]))
    mid_idx = len(sx) // 2
    for s, e in zip(starts, ends):
        if s <= mid_idx < e:
            return sx[s:e]
    best = int(np.argmax(ends - starts))
    return sx[starts[best] : ends[best]]


def compute_squad_context(
    boxes: dict[int, dict[int, list]],
    tids: list[int],
    n_members: int,
    n_frames: int,
    floor_H: np.ndarray | None = None,
    img_size: tuple[float, float] | None = None,
    fps: float = 15.0,
) -> dict | None:
    """Estimate per-frame contemporaneous squad height and (when homography exists) time-varying squad floor bounds."""
    if n_members < 2 or img_size is None:
        return None
    W, Himg = float(img_size[0]), float(img_size[1])
    stride = max(1, round(0.10 * fps))
    sample_fis = list(range(0, n_frames, stride))
    h_samples_f: list[int] = []
    h_samples_v: list[float] = []
    core_y: list[float] = []
    frame_pts: list[tuple[int, np.ndarray, np.ndarray]] = []
    by_frame: dict[int, list[list[float]]] = {}
    for tid in tids:
        for fi, bx in boxes[tid].items():
            if fi % stride == 0:
                by_frame.setdefault(fi, []).append(bx)
    for fi in sample_fis:
        bxs = by_frame.get(fi)
        if not bxs:
            continue
        bxs.sort(key=lambda b: -(float(b[3]) - float(b[1])))
        top = bxs[:n_members]
        hs = np.array([(float(b[3]) - float(b[1])) / Himg for b in top], dtype=float)
        h_med = float(np.median(hs))
        h_samples_f.append(fi)
        h_samples_v.append(h_med)
        if floor_H is not None:
            pts = _proj_floor(np.array([b[:4] for b in top], dtype=float), floor_H, (W, Himg))
            core_y.extend(pts[:, 1].tolist())
            frame_pts.append((fi, pts, hs / max(h_med, 1e-4)))
    if not h_samples_f:
        return None
    h_squad = np.interp(np.arange(n_frames, dtype=float), h_samples_f, h_samples_v)
    y_back = float(np.percentile(core_y, 90)) if core_y else None

    x_lo: float | None = None
    x_hi: float | None = None
    x_lo_t: np.ndarray | None = None
    x_hi_t: np.ndarray | None = None
    if frame_pts and y_back is not None:
        # Estimate typical inter-member horizontal spacing from height- and depth-filtered detections.
        adj_gaps: list[float] = []
        filtered_x: list[tuple[int, np.ndarray]] = []
        for fi, pts, rel_h in frame_pts:
            ok = (rel_h >= BG_SMALL_H_RATIO) & (rel_h <= 1.50) & (pts[:, 1] <= y_back + BG_DEPTH_MARGIN_M)
            sub_x = pts[ok, 0] if ok.any() else pts[:, 0]
            filtered_x.append((fi, sub_x))
            if len(sub_x) >= 2:
                adj_gaps.extend(np.diff(np.sort(sub_x)).tolist())
        squad_step = float(np.clip(np.median(adj_gaps), 0.45, 1.50)) if adj_gaps else 0.80
        cluster_gap = max(BG_CLUSTER_GAP_FLOOR_M, BG_CLUSTER_GAP_STEP * squad_step)
        max_grow = min(1.50, max(0.80, BG_MAX_GROW_STEP * squad_step))

        core_x: list[float] = []
        loc_f: list[int] = []
        loc_lo: list[float] = []
        loc_hi: list[float] = []
        for fi, sub_x in filtered_x:
            cl_x = _main_lateral_cluster(sub_x, cluster_gap)
            core_x.extend(cl_x.tolist())
            loc_f.append(fi)
            loc_lo.append(float(cl_x[0]))
            loc_hi.append(float(cl_x[-1]))
        x_lo = float(np.percentile(core_x, 2)) if core_x else None
        x_hi = float(np.percentile(core_x, 98)) if core_x else None
        if x_lo is not None and x_hi is not None:
            loc_f_arr = np.array(loc_f, dtype=float)
            loc_lo_arr = np.array(loc_lo, dtype=float)
            loc_hi_arr = np.array(loc_hi, dtype=float)
            half_w = max(stride, round(SQUAD_EXTENT_HALF_WIN_S * fps))
            smooth_lo = np.empty_like(loc_lo_arr)
            smooth_hi = np.empty_like(loc_hi_arr)
            for k, fk in enumerate(loc_f_arr):
                i0 = int(np.searchsorted(loc_f_arr, fk - half_w, side="left"))
                i1 = int(np.searchsorted(loc_f_arr, fk + half_w, side="right"))
                smooth_lo[k] = float(np.median(loc_lo_arr[i0:i1]))
                smooth_hi[k] = float(np.median(loc_hi_arr[i0:i1]))
            all_f = np.arange(n_frames, dtype=float)
            x_lo_t = np.maximum(np.minimum(np.interp(all_f, loc_f_arr, smooth_lo), x_lo), x_lo - max_grow)
            x_hi_t = np.minimum(np.maximum(np.interp(all_f, loc_f_arr, smooth_hi), x_hi), x_hi + max_grow)

    ctx: dict = {
        "boxes": boxes,
        "tids": tids,
        "floor_H": floor_H,
        "img_size": (W, Himg),
        "h_squad": h_squad,
        "y_back": y_back,
        "x_lo": x_lo,
        "x_hi": x_hi,
        "x_lo_t": x_lo_t,
        "x_hi_t": x_hi_t,
    }
    return ctx


def outside_squad_tids(boxes: dict[int, dict[int, list]], tids: list[int], ctx: dict | None) -> set[int]:
    """Identify raw tracklets that remain strictly outside the squad across their entire lifetime.

    Conservative (uses p10 depth, p90 local height, and time-varying squad x-extent) so mixed
    tracklets or members widening out of an earlier formation are never skipped before
    `detect_tracklet_swaps`.
    """
    if ctx is None or ctx["floor_H"] is None or ctx["y_back"] is None:
        return set()
    H, (W, Himg), h_squad = ctx["floor_H"], ctx["img_size"], ctx["h_squad"]
    y_back, x_lo, x_hi = ctx["y_back"], ctx["x_lo"], ctx["x_hi"]
    x_lo_t, x_hi_t = ctx.get("x_lo_t"), ctx.get("x_hi_t")
    out: set[int] = set()
    for tid in tids:
        bmap = boxes[tid]
        fis = sorted(bmap)
        if not fis:
            continue
        b_arr = np.array([bmap[f][:4] for f in fis], dtype=float)
        pts = _proj_floor(b_arr, H, (W, Himg))
        hs = (b_arr[:, 3] - b_arr[:, 1]) / Himg
        f_clip = np.clip(fis, 0, len(h_squad) - 1)
        h_loc = hs / np.maximum(h_squad[f_clip], 1e-4)
        y_p10 = float(np.percentile(pts[:, 1], 10))
        h_p90 = float(np.percentile(h_loc, 90))
        xl = x_lo_t[f_clip] if x_lo_t is not None else x_lo
        xh = x_hi_t[f_clip] if x_hi_t is not None else x_hi
        if (
            (y_p10 > y_back + BG_DEPTH_MARGIN_M and h_p90 < BG_SMALL_H_RATIO)
            or y_p10 > y_back + BG_FAR_DEPTH_M
            or float(np.max(pts[:, 0] - xl)) < -BG_SIDE_MARGIN_M
            or float(np.min(pts[:, 0] - xh)) > BG_SIDE_MARGIN_M
        ):
            out.add(tid)
    return out


def detect_entrance_exit(
    boxes: dict[int, dict[int, list]],
    tids: list[int],
    n_members: int,
    n_frames: int,
    fps: float,
    ctx: dict | None,
    skip_tids: set[int] | None = None,
) -> tuple[int, int]:
    """Detect entrance (start) and exit (end) segments before the first / after the last stable formation.

    Returns `(active_start, active_end)` frame indices (active frames are `[active_start, active_end)`).
    Solo and short clips are never trimmed.
    """
    if n_members < 2 or n_frames < round(ENTRANCE_MIN_CLIP_S * fps):
        return 0, n_frames
    skip = skip_tids or set()
    floor_H = ctx["floor_H"] if ctx is not None else None
    img_size = ctx["img_size"] if ctx is not None else None
    h_squad = ctx["h_squad"] if ctx is not None else None
    y_back = ctx["y_back"] if ctx is not None else None
    x_lo_t = ctx.get("x_lo_t") if ctx is not None else None
    x_hi_t = ctx.get("x_hi_t") if ctx is not None else None

    has_floor = floor_H is not None and img_size is not None and y_back is not None
    _, Himg = img_size if img_size is not None else (1.0, 1.0)
    in_squad_cnt = np.zeros(n_frames, dtype=int)
    tid_pts: dict[int, tuple[np.ndarray, np.ndarray]] = {}

    for tid in tids:
        if tid in skip:
            continue
        bm = boxes.get(tid)
        if not bm:
            continue
        fis = sorted(bm)
        b_arr = np.array([bm[f][:4] for f in fis], dtype=float)
        if has_floor:
            pts = _proj_floor(b_arr, floor_H, img_size)
            hs = (b_arr[:, 3] - b_arr[:, 1]) / Himg
            f_clip = np.clip(fis, 0, n_frames - 1)
            h_loc = hs / np.maximum(h_squad[f_clip], 1e-4)
            xl = x_lo_t[f_clip] if x_lo_t is not None else ctx["x_lo"]
            xh = x_hi_t[f_clip] if x_hi_t is not None else ctx["x_hi"]
            ok = ~(
                ((pts[:, 1] > y_back + BG_DEPTH_MARGIN_M) & (h_loc < BG_SMALL_H_RATIO))
                | (pts[:, 1] > y_back + BG_FAR_DEPTH_M)
                | (pts[:, 0] < xl - BG_SIDE_MARGIN_M)
                | (pts[:, 0] > xh + BG_SIDE_MARGIN_M)
            )
            ok_fis = np.array([fis[k] for k in range(len(fis)) if ok[k]], dtype=int)
            if len(ok_fis) > 0:
                in_squad_cnt[ok_fis] += 1
                tid_pts[tid] = (ok_fis, pts[ok])
        else:
            fis_arr = np.array(fis, dtype=int)
            in_squad_cnt[fis_arr] += 1
            hs = np.maximum(b_arr[:, 3] - b_arr[:, 1], 1.0)
            h_med = float(np.median(hs))
            cx = 0.5 * (b_arr[:, 0] + b_arr[:, 2]) / h_med
            cy = b_arr[:, 3] / h_med
            tid_pts[tid] = (fis_arr, np.stack([cx, cy], axis=1))

    step = max(1, round(ENTRANCE_STEP_S * fps))
    win = max(6, round(ENTRANCE_BIN_S * fps))
    sub_n = max(3, round(0.45 * fps))
    min_track_obs = max(6, round(0.9 * fps))
    min_pres = max(2, math.ceil(ENTRANCE_MIN_PRES_FRAC * n_members))
    max_med_disp = ENTRANCE_MAX_MED_DISP_M if has_floor else 0.55
    max_p75_disp = ENTRANCE_MAX_P75_DISP_M if has_floor else 0.85

    # Per bin: (f0, f1, cnt_ok, travel_ok). Use the fraction of frames meeting min_pres rather than
    # the per-bin minimum so a brief 1-2 frame missed detection cannot fail three overlapping bins.
    bin_info: list[tuple[int, int, bool, bool]] = []
    for f0 in range(0, n_frames, step):
        f1 = min(n_frames, f0 + win)
        if f1 - f0 < max(4, round(0.8 * fps)):
            continue
        cs = in_squad_cnt[f0:f1]
        cnt_ok = float(np.mean(cs >= min_pres)) >= ENTRANCE_MIN_PRES_TIME_FRAC
        if not cnt_ok:
            bin_info.append((f0, f1, False, False))
            continue
        disps: list[float] = []
        for fis_arr, pts_arr in tid_pts.values():
            i0 = int(np.searchsorted(fis_arr, f0, side="left"))
            i1 = int(np.searchsorted(fis_arr, f1, side="left"))
            if i1 - i0 < min_track_obs:
                continue
            sp = pts_arr[i0:i1]
            q = min(sub_n, max(2, len(sp) // 3))
            xa, ya = float(np.median(sp[:q, 0])), float(np.percentile(sp[:q, 1], 20))
            xb, yb = float(np.median(sp[-q:, 0])), float(np.percentile(sp[-q:, 1], 20))
            disps.append(float(np.hypot(xb - xa, yb - ya)))
        travel_ok = (len(disps) == 0) or (
            float(np.median(disps)) <= max_med_disp and float(np.percentile(disps, 75)) <= max_p75_disp
        )
        bin_info.append((f0, f1, True, travel_ok))

    need = ENTRANCE_STABLE_BINS
    if len(bin_info) < need + 2:
        return 0, n_frames

    # Movement trims an edge only when the squad count is not yet/no longer stably full at that edge;
    # when every member is already present from the start (or through the end), fast collective motion
    # is travelling choreography, not an entrance or exit.
    start_cnt_stable = all(bin_info[k][2] for k in range(need))
    if start_cnt_stable:
        first_idx: int | None = 0
    else:
        first_idx = next(
            (i for i in range(len(bin_info) - need + 1) if all(bin_info[i + k][2] and bin_info[i + k][3] for k in range(need))),
            None,
        )
    end_cnt_stable = all(bin_info[len(bin_info) - 1 - k][2] for k in range(need))
    if end_cnt_stable:
        last_idx: int | None = len(bin_info) - 1
    else:
        last_idx = next(
            (i for i in range(len(bin_info) - 1, need - 2, -1) if all(bin_info[i - k][2] and bin_info[i - k][3] for k in range(need))),
            None,
        )
    if first_idx is None or last_idx is None or first_idx >= last_idx:
        return 0, n_frames

    active_start = 0 if first_idx == 0 else bin_info[first_idx][0]
    active_end = n_frames if last_idx == len(bin_info) - 1 else bin_info[last_idx][1]

    max_trim = int(ENTRANCE_MAX_TRIM_FRAC * n_frames)
    if active_start > max_trim:
        active_start = 0
    if n_frames - active_end > max_trim:
        active_end = n_frames
    min_trim_f = round(ENTRANCE_MIN_TRIM_S * fps)
    if active_start <= min_trim_f:
        active_start = 0
    if n_frames - active_end <= min_trim_f:
        active_end = n_frames
    return active_start, active_end


def filter_boxes_to_range(
    boxes: dict[int, dict[int, list]],
    active_start: int,
    active_end: int,
) -> dict[int, dict[int, list]]:
    """Return a view of `boxes` keeping only frames in `[active_start, active_end)`."""
    return {
        tid: {fi: bx for fi, bx in bm.items() if active_start <= fi < active_end}
        for tid, bm in boxes.items()
    }


def _is_outside_squad_span(span: dict, ctx: dict | None) -> bool:
    """True when a post-split span belongs to a background/off-stage person or clipped edge sliver."""
    if ctx is None:
        return False
    boxes, tids = ctx["boxes"], ctx["tids"]
    W, Himg = ctx["img_size"]
    h_squad = ctx["h_squad"]
    col = span["cols"][0]
    tid = tids[col]
    fis = sorted(span["frames"])
    if not fis:
        return True
    bmap = boxes[tid]
    b_arr = np.array([bmap[f][:4] for f in fis], dtype=float)
    confs = np.array([float(bmap[f][4]) if len(bmap[f]) > 4 else 1.0 for f in fis], dtype=float)
    hs = (b_arr[:, 3] - b_arr[:, 1]) / Himg
    ws = (b_arr[:, 2] - b_arr[:, 0]) / W
    f_clip = np.clip(fis, 0, len(h_squad) - 1)
    h_loc = hs / np.maximum(h_squad[f_clip], 1e-4)
    h_rel_med = float(np.median(h_loc))
    edge_frac = float(np.mean((b_arr[:, 0] <= 6.0) | (b_arr[:, 2] >= W - 6.0)))
    # Clipped narrow sliver pinned to the left/right frame edge on >=90% of frames (partial off-screen person)
    if edge_frac >= 0.90 and float(np.median(ws)) < 0.055:
        return True
    if edge_frac >= 0.85 and float(np.median(ws)) < 0.060 and float(np.median(confs)) < 0.45:
        return True
    if ctx["floor_H"] is not None and ctx["y_back"] is not None:
        pts = _proj_floor(b_arr, ctx["floor_H"], (W, Himg))
        y_gc = float(np.percentile(pts[:, 1], 15))
        if y_gc > ctx["y_back"] + BG_DEPTH_MARGIN_M and h_rel_med < BG_SMALL_H_RATIO:
            return True
        if y_gc > ctx["y_back"] + BG_FAR_DEPTH_M:
            return True
        x_lo_t, x_hi_t = ctx.get("x_lo_t"), ctx.get("x_hi_t")
        xl = x_lo_t[f_clip] if x_lo_t is not None else ctx["x_lo"]
        xh = x_hi_t[f_clip] if x_hi_t is not None else ctx["x_hi"]
        dx_lo = pts[:, 0] - xl
        dx_hi = pts[:, 0] - xh
        # Continuous-exit exemption requires starting or ending inside the global squad bounds,
        # not inside a locally widened edge that a bystander could temporarily pull outward.
        g_lo, g_hi = ctx["x_lo"], ctx["x_hi"]
        starts_or_ends_inside = (
            (pts[0, 0] >= g_lo - BG_SIDE_MARGIN_M and pts[0, 0] <= g_hi + BG_SIDE_MARGIN_M)
            or (pts[-1, 0] >= g_lo - BG_SIDE_MARGIN_M and pts[-1, 0] <= g_hi + BG_SIDE_MARGIN_M)
        )
        if not starts_or_ends_inside and (
            float(np.median(dx_lo)) < -BG_SIDE_MARGIN_M or float(np.median(dx_hi)) > BG_SIDE_MARGIN_M
        ):
            return True
    return False


def _time_window_frames(fis: list[int], is_start: bool, win_s: float, fps: float) -> list[int]:
    """Slice frames within `win_s` seconds of a span's start or end (at least 3 frames when available)."""
    win_f = max(2, round(win_s * fps))
    if is_start:
        sub = [f for f in fis if f - fis[0] <= win_f]
        return sub if len(sub) >= 3 else fis[:3]
    sub = [f for f in fis if fis[-1] - f <= win_f]
    return sub if len(sub) >= 3 else fis[-3:]


def _robust_span_anchor(
    bmap: dict[int, list],
    fis: list[int],
    is_start: bool,
    floor_H: np.ndarray,
    img_size: tuple[float, float],
    fps: float = 30.0,
) -> tuple[np.ndarray, float]:
    """Robust ground-contact `(x, y)` in meters and relative height `h/H` at a span's start or end."""
    _, Himg = img_size
    sub = _time_window_frames(fis, is_start, FLOOR_ANCHOR_WIN_S, fps)
    b_arr = np.array([bmap[f][:4] for f in sub], dtype=float)
    hs = (b_arr[:, 3] - b_arr[:, 1]) / Himg
    h_med = float(np.median(hs))
    keep = np.abs(hs - h_med) <= 0.30 * max(h_med, 1e-6)
    if not keep.any():
        keep = np.ones(len(sub), dtype=bool)
    pts = _proj_floor(b_arr[keep], floor_H, img_size)
    return np.array([float(np.median(pts[:, 0])), float(np.percentile(pts[:, 1], 25))], dtype=float), float(np.median(hs[keep]))


def _box_iou(a: list[float], b: list[float]) -> float:
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    if inter <= 0.0:
        return 0.0
    ua = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    ub = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    return inter / max(ua + ub - inter, 1e-6)


def _is_same_person_handover(
    a_tid: int,
    b_tid: int,
    ov_frames: set[int],
    boxes: dict[int, dict[int, list]],
    floor_H: np.ndarray,
    img_size: tuple[float, float],
) -> bool:
    """True when overlapping frames of two tracklets sit on the exact same dancer (duplicate ID handover)."""
    _, Himg = img_size
    fis = sorted(ov_frames)
    ious: list[float] = []
    dhs: list[float] = []
    ba_list, bb_list = [], []
    for fi in fis:
        ba, bb = boxes[a_tid].get(fi), boxes[b_tid].get(fi)
        if ba is None or bb is None:
            continue
        ious.append(_box_iou(ba, bb))
        ha = max(float(ba[3]) - float(ba[1]), 1.0) / Himg
        hb = max(float(bb[3]) - float(bb[1]), 1.0) / Himg
        dhs.append(abs(ha - hb) / max(ha, hb, 1e-4))
        ba_list.append(ba[:4])
        bb_list.append(bb[:4])
    if not ious:
        return False
    if float(np.median(ious)) >= HANDOVER_SAME_IOU:
        return True
    pa = _proj_floor(np.array(ba_list, dtype=float), floor_H, img_size)
    pb = _proj_floor(np.array(bb_list, dtype=float), floor_H, img_size)
    d_fl = float(np.median(np.linalg.norm(pb - pa, axis=1)))
    return d_fl <= HANDOVER_SAME_FLOOR_M and float(np.median(dhs)) <= HANDOVER_SAME_DH


def greedy_stitch(spans: list[dict], n_members: int, fps: float) -> list[dict]:
    """Earlier stitching: join the closest end->start pair first, then keep the n longest chains."""
    # Greedy global stitching: always join the closest (end of one fragment -> start of a later one)
    # pair first. Dancers hidden behind others in a formation change reappear several seconds later,
    # so long gaps are allowed, with a reach that grows with the gap (up to 2.5 body heights).
    while True:
        best = None
        for a, b in combinations(range(len(spans)), 2):
            A, B = spans[a], spans[b]
            if len(A["frames"] & B["frames"]) > 2:
                continue
            first, second = (A, B) if A["last"] < B["first"] else (B, A)
            gap = second["first"] - first["last"]
            if gap > 20 * fps:  # > 20 s apart: do not guess
                continue
            e, s = np.array(first["end_box"][:4]), np.array(second["start_box"][:4])
            h = max(e[3] - e[1], s[3] - s[1])
            dist = np.linalg.norm((e[:2] + e[2:]) / 2 - (s[:2] + s[2:]) / 2) / h
            reach = min(0.8 + gap / 60.0, 2.5)
            if dist < reach and (best is None or dist < best[0]):
                best = (dist, first, second)
        if best is None:
            break
        _, first, second = best
        first["cols"] += second["cols"]
        if "pieces" in first and "pieces" in second:
            first["pieces"] += second["pieces"]
        first["frames"] |= second["frames"]
        first["last"], first["end_box"] = second["last"], second["end_box"]
        spans.remove(second)
    return sorted(spans, key=lambda s: -len(s["frames"]))[:n_members]


def load_appearance(d) -> dict[int, tuple]:
    """Track column -> (mean descriptor of its first 8 samples, of its last 8), from reid.py."""
    f = d / "appearance.npz"
    if not f.exists():
        return {}
    z = np.load(f)
    by: dict[int, list] = {}
    for (fi, c), x in zip(z["rows"], z["feats"]):
        by.setdefault(int(c), []).append(x)
    out = {}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        for c, xs in by.items():
            xs = np.array(xs)
            out[c] = (np.nanmean(xs[:8], axis=0), np.nanmean(xs[-8:], axis=0))
    return out


def link_tracklets(
    spans: list[dict],
    n_members: int,
    fps: float,
    app: dict | None = None,
    floor_ctx: dict | None = None,
    valid_pose: np.ndarray | None = None,
) -> list[dict]:
    """Choose n member paths through the track fragments together, not one join at a time.

    Offline multi-object tracking as min-cost flow (one unit of flow per member): every fragment can be
    used by one member and is worth its length in frames; a member may go from fragment i to a later
    fragment j when j starts where i ended, allowing for the time in between. When floor homography
    is available (`floor_ctx`), links are gated and scored in pan-/zoom-compensated stage meters and
    normalised box height with fps-scaled penalties so a member's slot stays empty rather than jumping
    across rows or latching onto a stranger.
    """
    import networkx as nx

    from reid import distance as app_distance

    spans = sorted(spans, key=lambda s: s["first"])
    if not spans:
        return []
    span_tol = round(HANDOVER_SPAN_S * fps)
    use_floor = bool(floor_ctx is not None and floor_ctx.get("floor_H") is not None and n_members >= 2)
    if n_members == 1:
        ov_tol = max(HANDOVER_OVERLAP, round(SOLO_CROSSFADE_S * fps))
    elif use_floor:
        ov_tol = max(HANDOVER_OVERLAP, round(HANDOVER_OVERLAP_S * fps))
    else:
        ov_tol = HANDOVER_OVERLAP

    start_anchors: list[tuple[np.ndarray, float]] = []
    end_anchors: list[tuple[np.ndarray, float]] = []
    start_wide: list[tuple[np.ndarray, float]] = []
    end_wide: list[tuple[np.ndarray, float]] = []
    body_anchors: list[tuple[np.ndarray, float]] = []
    shift_cache: dict[tuple[int, int], tuple[np.ndarray, float]] = {}

    if use_floor:
        boxes_f, tids_f = floor_ctx["boxes"], floor_ctx["tids"]
        floor_H, img_size, h_squad = floor_ctx["floor_H"], floor_ctx["img_size"], floor_ctx["h_squad"]
        _, Himg = img_size
        pz_bucket = max(1, round(fps / 3.0))
        pz_tol = max(1, round(0.17 * fps))
        for sp in spans:
            tid = tids_f[sp["cols"][0]]
            fis = sorted(sp["frames"])
            start_anchors.append(_robust_span_anchor(boxes_f[tid], fis, True, floor_H, img_size, fps=fps))
            end_anchors.append(_robust_span_anchor(boxes_f[tid], fis, False, floor_H, img_size, fps=fps))
            # 1.5 s local start/end anchors resist brief end-of-tracklet drift without breaking
            # genuine formation changes over long (>30 s) tracklets.
            sw_fis = _time_window_frames(fis, True, FLOOR_WIDE_ANCHOR_S, fps)
            b_sw = np.array([boxes_f[tid][f][:4] for f in sw_fis], dtype=float)
            p_sw = _proj_floor(b_sw, floor_H, img_size)
            h_sw = (b_sw[:, 3] - b_sw[:, 1]) / Himg
            start_wide.append((
                np.array([float(np.median(p_sw[:, 0])), float(np.percentile(p_sw[:, 1], 25))], dtype=float),
                float(np.median(h_sw)),
            ))
            ew_fis = _time_window_frames(fis, False, FLOOR_WIDE_ANCHOR_S, fps)
            b_ew = np.array([boxes_f[tid][f][:4] for f in ew_fis], dtype=float)
            p_ew = _proj_floor(b_ew, floor_H, img_size)
            h_ew = (b_ew[:, 3] - b_ew[:, 1]) / Himg
            end_wide.append((
                np.array([float(np.median(p_ew[:, 0])), float(np.percentile(p_ew[:, 1], 25))], dtype=float),
                float(np.median(h_ew)),
            ))
            b_all = np.array([boxes_f[tid][f][:4] for f in fis], dtype=float)
            p_all = _proj_floor(b_all, floor_H, img_size)
            h_all = (b_all[:, 3] - b_all[:, 1]) / Himg
            body_anchors.append((
                np.array([float(np.median(p_all[:, 0])), float(np.percentile(p_all[:, 1], 25))], dtype=float),
                float(np.median(h_all)),
            ))

        def get_pan_zoom(f1: int, f2: int) -> tuple[np.ndarray, float]:
            key = (f1 // pz_bucket, f2 // pz_bucket)
            if key in shift_cache:
                return shift_cache[key]
            dxs: list[float] = []
            dys: list[float] = []
            srs: list[float] = []
            for tid in tids_f:
                bm = boxes_f[tid]
                k1 = min((f for f in range(f1 - pz_tol, f1 + pz_tol + 1) if f in bm), key=lambda f: abs(f - f1), default=None)
                if k1 is None:
                    continue
                k2 = min((f for f in range(f2 - pz_tol, f2 + pz_tol + 1) if f in bm), key=lambda f: abs(f - f2), default=None)
                if k2 is None:
                    continue
                b1, b2 = bm[k1], bm[k2]
                h1, h2 = (float(b1[3]) - float(b1[1])) / Himg, (float(b2[3]) - float(b2[1])) / Himg
                if h1 <= 0.05 or h2 <= 0.05:
                    continue
                pts = _proj_floor(np.array([b1[:4], b2[:4]], dtype=float), floor_H, img_size)
                dxs.append(float(pts[1, 0] - pts[0, 0]))
                dys.append(float(pts[1, 1] - pts[0, 1]))
                srs.append(h2 / h1)
            if len(dxs) >= 3:
                res = (np.array([float(np.median(dxs)), float(np.median(dys))], dtype=float), float(np.median(srs)))
            else:
                s1 = float(h_squad[min(max(f1, 0), len(h_squad) - 1)])
                s2 = float(h_squad[min(max(f2, 0), len(h_squad) - 1)])
                res = (np.zeros(2, dtype=float), s2 / max(s1, 1e-4))
            shift_cache[key] = res
            return res

    G = nx.DiGraph()
    G.add_node("S", demand=-n_members)
    G.add_node("T", demand=n_members)
    G.add_edge("S", "T", weight=0, capacity=n_members)  # fewer members than slots is allowed
    # Cap path-init cost relative to clip span so short videos never lose every member
    clip_span_f = max(s["last"] for s in spans) - min(s["first"] for s in spans) + 1
    init_w = min(round(FLOOR_TRACK_INIT_S * fps), round(0.4 * clip_span_f)) if use_floor else 0
    same_span_tol = round(HANDOVER_SAME_MAX_S * fps) if use_floor else span_tol
    for i, a in enumerate(spans):
        G.add_edge(("in", i), ("out", i), weight=-len(a["frames"]), capacity=1)
        G.add_edge("S", ("in", i), weight=init_w, capacity=1)
        G.add_edge(("out", i), "T", weight=0, capacity=1)
        e = np.array(a["end_box"][:4], float)
        he = max(e[3] - e[1], 1.0)
        for j in range(i + 1, len(spans)):
            b = spans[j]
            if b["first"] < a["last"] - same_span_tol or b["last"] <= a["last"] + ov_tol:
                continue  # forbid long overlaps and nested tracklets (allow a short hand-over)
            ov = a["frames"] & b["frames"]
            if (len(ov) > ov_tol or b["first"] < a["last"] - span_tol) and not (
                use_floor
                and len(ov) > 0
                and len(ov) <= same_span_tol
                and _is_same_person_handover(
                    tids_f[a["cols"][-1]], tids_f[b["cols"][0]], ov, boxes_f, floor_H, img_size
                )
            ):
                continue
            # Never immediately re-join two pieces that were just separated at a detected intra-tracklet swap.
            if (a.get("orig_col") is not None and a["orig_col"] == b.get("orig_col")
                    and b.get("piece_idx") == a.get("piece_idx", -99) + 1):
                continue
            gap = max((b["first"] - a["last"]) / fps, 0.0)
            if use_floor:
                if gap > FLOOR_SLOT_RETURN_GAP_S:
                    break
                p1, h1 = end_anchors[i]
                p2, h2 = start_anchors[j]
                shift_xy, srat = get_pan_zoom(a["last"], b["first"])
                dp = (p2 - p1) - shift_xy
                dx, dy = abs(float(dp[0])), abs(float(dp[1]))
                d_fl = float(np.hypot(dx, dy))
                h1_c = h1 * srat
                dh_r = abs(h2 - h1_c) / max(h1_c, h2, 1e-4)
                if gap > FLOOR_MAX_GAP_S:
                    bp1, bh1 = body_anchors[i]
                    bp2, bh2 = body_anchors[j]
                    bdp = (bp2 - bp1) - shift_xy
                    bd_fl = float(np.hypot(bdp[0], bdp[1]))
                    bh1_c = bh1 * srat
                    bdh = abs(bh2 - bh1_c) / max(bh1_c, bh2, 1e-4)
                    if (
                        d_fl > FLOOR_SLOT_RETURN_DIST_M
                        or dh_r > FLOOR_SLOT_RETURN_DH
                        or bd_fl > FLOOR_SLOT_RETURN_DIST_M + 0.25
                        or bdh > FLOOR_SLOT_RETURN_DH
                    ):
                        continue
                else:
                    if dy > min(0.78 + 0.22 * gap, FLOOR_MAX_DY_M):
                        continue
                    if dx > min(0.55 + 1.00 * gap, FLOOR_MAX_DX_M):
                        continue
                    max_dh = FLOOR_KNEEL_MAX_DH if d_fl <= FLOOR_KNEEL_DIST_M else FLOOR_MAX_DH
                    if dh_r > max_dh:
                        continue
                    # Guard against brief end-of-tracklet drift acting as a cross-row bridge across >2 s gaps
                    if gap > 2.0:
                        bp1, bh1 = end_wide[i]
                        bp2, bh2 = start_wide[j]
                        bdp = (bp2 - bp1) - shift_xy
                        bd_fl = float(np.hypot(bdp[0], bdp[1]))
                        bh1_c = bh1 * srat
                        bdh = abs(bh2 - bh1_c) / max(bh1_c, bh2, 1e-4)
                        if abs(float(bdp[1])) > FLOOR_MAX_DY_M + 0.25 or (bd_fl > FLOOR_KNEEL_DIST_M and bdh > FLOOR_MAX_DH + 0.04):
                            continue
                # Cheap inside the dancer's own slot so short fragments reconnect; steep outside so slots stay empty
                # rather than jumping or zig-zagging across adjacent dancers.
                ex_x = max(0.0, dx - 0.35)
                ex_y = max(0.0, dy - 0.40)
                ex_h = max(0.0, dh_r - 0.12)
                ex_d = max(0.0, d_fl - 0.55)
                cost_s = (
                    0.4 * dx + 0.6 * dy + 2.0 * dh_r + 0.04 * gap
                    + 8.0 * ex_x + 10.0 * ex_y + 25.0 * ex_h + 10.0 * (ex_d ** 2)
                )
                w = cost_s * fps + len(ov)  # account for overlapping frames trimmed on handover
            else:
                if gap > FLOOR_MAX_GAP_S:
                    break  # sorted by start: later ones are further away in time
                st = np.array(b["start_box"][:4], float)
                hs = max(st[3] - st[1], 1.0)
                h = 0.5 * (he + hs)
                dist = np.linalg.norm((e[:2] + e[2:]) / 2 - (st[:2] + st[2:]) / 2) / h
                dh_r = abs(hs - he) / max(he, hs)
                reach = 0.8 + LINK_SPEED * gap
                if dist >= reach:
                    continue
                w = LINK_DIST_W * np.sqrt(dist) + LINK_SIZE_W * dh_r + gap
            if app and a.get("track_end", True) and b.get("track_start", True):
                # descriptors are taken at a tracklet's own ends, so a piece cut out of its middle has none
                ea, sb = app.get(a["cols"][-1]), app.get(b["cols"][0])
                if ea is not None and sb is not None:
                    da = app_distance(ea[1], sb[0])
                    if np.isfinite(da):
                        w += REID_W * (da - REID_MID)
            G.add_edge(("out", i), ("in", j), weight=round(w), capacity=1)
    flow = nx.min_cost_flow(G)
    # Never return zero members when spans exist (e.g. a clip where every fragment is shorter than init_w)
    if init_w > 0 and not any(flow["S"].get(("in", i), 0) == 1 for i in range(len(spans))):
        for i in range(len(spans)):
            G["S"][("in", i)]["weight"] = 0
        flow = nx.min_cost_flow(G)
    members = []
    for i, a in enumerate(spans):
        if flow["S"].get(("in", i), 0) != 1:
            continue
        path, k = [a], i
        while True:
            nxt = [node[1] for node, f in flow.get(("out", k), {}).items() if isinstance(node, tuple) and f == 1]
            if not nxt:
                break
            k = nxt[0]
            path.append(spans[k])
        if sum(len(x["frames"]) for x in path) == 0:
            continue
        # Trim any handover overlap so a member has at most one box per frame: prefer the later piece,
        # except when the later piece's pose is NaN at that frame and an earlier overlapping piece has
        # a valid pose. Record losing handover columns so occlusion masking never self-occludes.
        flat_pieces: list[tuple[int, set[int]]] = [
            (col_p, set(fr_p))
            for x in path
            for col_p, fr_p in x.get("pieces", [(x["cols"][0], x["frames"])])
            if fr_p
        ]
        by_frame_idx: dict[int, list[int]] = {}
        for p_idx, (_, fr_p) in enumerate(flat_pieces):
            for fi in fr_p:
                by_frame_idx.setdefault(fi, []).append(p_idx)
        kept_sets: list[set[int]] = [set() for _ in flat_pieces]
        trimmed_cols: dict[int, set[int]] = {}
        for fi, p_list in by_frame_idx.items():
            if len(p_list) == 1:
                kept_sets[p_list[0]].add(fi)
                continue
            winner = p_list[-1]
            if valid_pose is not None:
                for p_idx in reversed(p_list):
                    c_p = flat_pieces[p_idx][0]
                    if 0 <= fi < valid_pose.shape[0] and 0 <= c_p < valid_pose.shape[1] and valid_pose[fi, c_p]:
                        winner = p_idx
                        break
            kept_sets[winner].add(fi)
            for p_idx in p_list:
                if p_idx != winner:
                    trimmed_cols.setdefault(fi, set()).add(flat_pieces[p_idx][0])
        clean_pieces: list[tuple[int, set[int]]] = [
            (flat_pieces[p_idx][0], kept_sets[p_idx])
            for p_idx in range(len(flat_pieces))
            if kept_sets[p_idx]
        ]
        all_fr = set().union(*(fr for _, fr in clean_pieces)) if clean_pieces else set()
        if not all_fr:
            continue
        m = {"cols": [c for c, _ in clean_pieces],
             "pieces": clean_pieces,
             "trimmed_cols": trimmed_cols,
             "frames": all_fr,
             "first": min(all_fr), "last": max(all_fr),
             "start_box": path[0]["start_box"], "end_box": path[-1]["end_box"]}
        members.append(m)
    return sorted(members, key=lambda m: -len(m["frames"]))[:n_members]


def duplicate_frames(
    member_cols: list[list[int]],
    tids: list[int],
    boxes: dict[int, dict[int, list]],
    member_pieces: list[list[tuple[int, set[int]]]] | None = None,
) -> list[int]:
    """Per member, count frames where more than one assigned tracklet piece has a box."""
    out = []
    if member_pieces is not None:
        for pieces in member_pieces:
            seen: set[int] = set()
            dups: set[int] = set()
            for _, fr in pieces:
                for fi in fr:
                    if fi in seen:
                        dups.add(fi)
                    else:
                        seen.add(fi)
            out.append(len(dups))
        return out
    for cols in member_cols:
        seen = set()
        dups = set()
        for c in cols:
            for fi in boxes[tids[c]]:
                if fi in seen:
                    dups.add(fi)
                else:
                    seen.add(fi)
        out.append(len(dups))
    return out


def _stitch_tracks(
    kp3: np.ndarray,
    boxes: dict[int, dict[int, list]],
    tids,
    n_members: int | None,
    fps: float = 15.0,
    app: dict | None = None,
    cuts: dict[int, list[int]] | None = None,
    floor_H: np.ndarray | None = None,
    img_size: tuple[float, float] | None = None,
) -> tuple[np.ndarray, int, list[list[int]], list[list[tuple[int, set[int]]]]]:
    """Split tracklets at swap cuts (when provided/attached), stitch into members, and sort L->R."""
    from track_split import split_spans, stitch_member_array

    F = kp3.shape[0]
    if cuts is None and os.environ.get("KC_SPLIT_SWAPS", "1") != "0":
        cuts = getattr(boxes, "cuts", None)
    if floor_H is None:
        floor_H = getattr(boxes, "floor_H", None)
    if img_size is None:
        img_size = getattr(boxes, "img_size", None)
    skip_tids = getattr(boxes, "skip_tids", None)

    if not any(bool(boxes.get(tid)) for tid in tids):
        raise ValueError("No person detections found in tracks; cannot stitch members.")

    spans = split_spans(boxes, tids, cuts, skip_tids=skip_tids, trim_ends=(n_members != 1))
    if not spans:
        spans = split_spans(boxes, tids, cuts, min_frames=1, skip_tids=skip_tids, trim_ends=False)
    if not spans:
        spans = split_spans(boxes, tids, cuts, min_frames=1, skip_tids=None, trim_ends=False)
    spans.sort(key=lambda s: -len(s["frames"]))
    if n_members is None:
        counts = np.bincount([f for s in spans for f in s["frames"]], minlength=F)
        n_members = int(np.median(counts[counts > 0])) if (counts > 0).any() else 1

    floor_ctx = compute_squad_context(boxes, tids, n_members, F, floor_H=floor_H, img_size=img_size, fps=fps)
    if floor_ctx is not None and n_members >= 2:
        kept_spans = [s for s in spans if not _is_outside_squad_span(s, floor_ctx)]
        if kept_spans:
            spans = kept_spans

    # off by default: on clip-101 an AI review counted 17 vs 18 identity switches without / with it, at the
    # same moments: the swaps happen inside the tracker's own fragments at crossings, before stitching
    use_app = app if os.environ.get("KC_REID", "0") == "1" else None
    valid_pose = ~np.isnan(kp3[:, :, 0, 0]) if kp3.ndim >= 3 else None
    spans = (
        link_tracklets(spans, n_members, fps, use_app, floor_ctx=floor_ctx, valid_pose=valid_pose)
        if STITCH == "flow"
        else greedy_stitch(spans, n_members, fps)
    )
    raw_pieces = [s["pieces"] for s in spans]
    out = stitch_member_array(kp3, raw_pieces)
    xs = [
        np.nanmedian([(boxes[tids[c]][f][0] + boxes[tids[c]][f][2]) / 2 for c, fr in pieces for f in fr])
        for pieces in raw_pieces
    ]
    order = np.argsort(xs)  # number members left to right as seen by the camera
    if isinstance(boxes, _BoxesWithCuts):
        boxes.trimmed_handover = [
            {fi: {tids[c] for c in cs} for fi, cs in spans[i].get("trimmed_cols", {}).items()}
            for i in order
        ]
    return out[:, order], len(spans), [spans[i]["cols"] for i in order], [raw_pieces[i] for i in order]


def members_from_tracks(kp3: np.ndarray, boxes: dict[int, dict[int, list]], tids, n_members: int | None, fps: float = 15.0,
                        app: dict | None = None):
    """Stitch track fragments into members (no time overlap, close in space), keep the n longest."""
    out, M, cols, _ = _stitch_tracks(kp3, boxes, tids, n_members, fps=fps, app=app)
    return out, M, cols
