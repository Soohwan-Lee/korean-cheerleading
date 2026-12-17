"""Cut ByteTrack tracklets where they swap between dancers, before offline relinking.

ByteTrack keeps a single track id when two dancers overlap closely (multi-row shows, crossings),
switching from one person to another inside one fragment. Offline relinking (`pilot_eval.link_tracklets`)
cannot fix an intra-tracklet swap until the mixed fragment is cut at the swap frame.

Three cheap, explainable post-detection cues (no re-detection, no 3D pose rerun):
1. Box centre / height jump relative to box height, verified over a ±WIN_HALF sample window so
   single-frame detector blips (box shrinks/expands for 1 frame then snaps back) are not cut.
2. 2D torso-centroid continuity break from RTMW-x (`[L_SHO, R_SHO, L_HIP, R_HIP]` midpoint, immune
   to left/right shoulder flips during turns).
3. Torso HSV colour histogram change (Bhattacharyya distance, computed lazily only on corroborated
   spatial-shift candidates so normal clips read only a few dozen frames).

Thresholds are anchored above the 99.9th percentile of normal frame-to-frame motion on clip-54
(30 fps, 17,917 member steps, good tracking):
  dc (1-step / ±3 win) p99.9 = 0.199 / 0.213 -> BOX_JUMP_STEP=0.35, BOX_JUMP_WIN=0.30
  dk (1-step / ±3 win) p99.9 = 0.161 / 0.221 -> KP_BREAK_STEP=0.30, KP_BREAK_WIN=0.26
  dh (1-step / ±3 win) p99.9 = 0.277 / 0.297 -> SIZE_JUMP_STEP=0.32, SIZE_JUMP_WIN=0.30
  torso colour Bhatt normal p99 = 0.421 (clip-75) / 0.490 (clip-54) -> COLOUR_BHATT_THR=0.48
"""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

TORSO_JOINTS = (5, 6, 11, 12)  # L_SHO, R_SHO, L_HIP, R_HIP (COCO-17)
KP_MIN_SCORE = 0.40
WIN_HALF = 3  # samples on each side of a candidate step to reject 1-frame glitches
NMS_GAP = 2  # samples: merge multiple triggers inside one transition into its strongest step
MIN_PIECE_FRAMES = 5  # tiny transition fragments stay unassigned
MAX_TRIM_END = 8  # max decaying partial-crop frames trimmed from a tracklet's very start/end

# Thresholds (box-height normalised) justified on clip-54 p99.9 normal motion
BOX_JUMP_STEP = 0.35
BOX_JUMP_WIN = 0.30
KP_BREAK_STEP = 0.30
KP_BREAK_WIN = 0.26
SIZE_JUMP_STEP = 0.32
SIZE_JUMP_WIN = 0.30
DRIFT_BOX_WIN = 0.38
DRIFT_KP_WIN = 0.32
COLOUR_BHATT_THR = 0.48
# Multi-frame Kalman-drift row swap thresholds (front/mid <-> back row swaps taking 5-12 frames):
# requires a sustained floor-depth jump, an opposite-sign box-height change (farther = smaller,
# closer = larger), feet shift (rejects kneels), and torso/hip/scale confirmation (rejects
# leg-only occlusions), plus bounce-back rejection for temporary occlusions.
ROW_DRIFT_DY_M = 1.35
ROW_DRIFT_DH = 0.22
ROW_DRIFT_FEET_H = 0.20
ROW_DRIFT_BODY_H = 0.14
ROW_DRIFT_PARTNER_SLOT_M = 0.90  # require a second person near old/new slot or overlapping in 2D
ROW_DRIFT_PARTNER_IOU = 0.25
# When the tracker lost a dancer for a few frames inside one tracklet, they may have moved meanwhile: each missing
# frame allows this much extra motion (box heights per second, as pilot_eval.LINK_SPEED) before a jump counts.
GAP_SPEED = 0.5


def clean_tracklet_frames(bmap: dict[int, list], min_frames: int = MIN_PIECE_FRAMES) -> list[int]:
    """Return sorted frame indices with decaying partial-crop/occlusion slivers trimmed from both ends.

    ByteTrack frequently keeps a dying tracklet alive for 1-5 frames on a tiny low-confidence sliver
    as a dancer enters/exits occlusion or a frame edge. Trimming those end slivers prevents broken
    start/end anchors and stops dying tails from triggering spurious swap cuts.
    """
    fr = sorted(bmap)
    if len(fr) < min_frames + 2:
        return fr
    hs = np.array([max(float(bmap[f][3]) - float(bmap[f][1]), 1.0) for f in fr], dtype=float)
    confs = np.array([float(bmap[f][4]) if len(bmap[f]) > 4 else 1.0 for f in fr], dtype=float)

    lo = 0
    hi = len(fr)
    # Local reference height near each end (skipping the first/last 2 frames that may be slivers)
    ref_lo = float(np.median(hs[min(2, len(fr) - 1) : min(18, len(fr))]))
    ref_hi = float(np.median(hs[max(0, len(fr) - 18) : max(1, len(fr) - 2)]))

    while lo < min(MAX_TRIM_END, hi - min_frames):
        r = hs[lo] / max(ref_lo, 1.0)
        if r < 0.45 or (r < 0.62 and confs[lo] < 0.45):
            lo += 1
        else:
            break
    while hi > max(len(fr) - MAX_TRIM_END, lo + min_frames):
        r = hs[hi - 1] / max(ref_hi, 1.0)
        if r < 0.45 or (r < 0.62 and confs[hi - 1] < 0.45):
            hi -= 1
        else:
            break
    return fr[lo:hi]


def _project_feet(b_arr: np.ndarray, floor_H: np.ndarray, img_size: tuple[float, float]) -> np.ndarray:
    W, Himg = img_size
    pts = np.stack([0.5 * (b_arr[:, 0] + b_arr[:, 2]) / W, b_arr[:, 3] / Himg], axis=1).reshape(-1, 1, 2)
    return cv2.perspectiveTransform(pts.astype(np.float64), floor_H).reshape(-1, 2)


def _box_iou_2d(a: list[float], b: list[float]) -> float:
    x0, y0 = max(float(a[0]), float(b[0])), max(float(a[1]), float(b[1]))
    x1, y1 = min(float(a[2]), float(b[2])), min(float(a[3]), float(b[3]))
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    if inter <= 0.0:
        return 0.0
    ua = max(0.0, float(a[2]) - float(a[0])) * max(0.0, float(a[3]) - float(a[1]))
    ub = max(0.0, float(b[2]) - float(b[0])) * max(0.0, float(b[3]) - float(b[1]))
    return inter / max(ua + ub - inter, 1e-6)


def _has_row_drift_partner(
    tid: int,
    fi: int,
    xa: float,
    ya: float,
    xb: float,
    yb: float,
    boxes: dict[int, dict[int, list]],
    tids: list[int],
    tid_ranges: dict[int, tuple[int, int]],
    skip_tids: set[int] | None,
    floor_H: np.ndarray,
    img_size: tuple[float, float],
    half_trans: int,
    w_long: int,
    fps: float,
) -> bool:
    """True when another non-skipped tracklet is involved in a crossing/swap at `fi`.

    Requires either 2D box overlap during the transition window or another tracklet occupying
    the old slot `(xa, ya)` after the transition / the new slot `(xb, yb)` before it, so a
    single dancer walking forward alone is never falsely cut.
    """
    pad = max(2, round(0.10 * fps))
    a0, a1 = fi - half_trans - w_long, fi - half_trans
    b0, b1 = fi + half_trans, fi + half_trans + w_long
    m0, m1 = fi - half_trans - pad, fi + half_trans + pad
    self_bm = boxes[tid]
    for otid in tids:
        if otid == tid or (skip_tids and otid in skip_tids):
            continue
        rng = tid_ranges.get(otid)
        if rng is None or rng[1] < a0 or rng[0] > b1:
            continue
        obm = boxes[otid]
        for mf in range(m0, m1 + 1):
            if mf in obm and mf in self_bm and _box_iou_2d(self_bm[mf], obm[mf]) >= ROW_DRIFT_PARTNER_IOU:
                return True
        ob_fr = [f for f in range(b0, b1 + 1) if f in obm]
        if len(ob_fr) >= 2:
            opb = _project_feet(np.array([obm[f][:4] for f in ob_fr], dtype=float), floor_H, img_size)
            oxb, oyb = float(np.median(opb[:, 0])), float(np.percentile(opb[:, 1], 25))
            if float(np.hypot(oxb - xa, oyb - ya)) <= ROW_DRIFT_PARTNER_SLOT_M:
                return True
        oa_fr = [f for f in range(a0, a1 + 1) if f in obm]
        if len(oa_fr) >= 2:
            opa = _project_feet(np.array([obm[f][:4] for f in oa_fr], dtype=float), floor_H, img_size)
            oxa, oya = float(np.median(opa[:, 0])), float(np.percentile(opa[:, 1], 25))
            if float(np.hypot(oxa - xb, oya - yb)) <= ROW_DRIFT_PARTNER_SLOT_M:
                return True
    return False


def _torso_anchors(kp_track: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(N, 25, 3) -> symmetric torso centre, shoulder midpoint, hip midpoint (immune to L/R flips)."""
    kt = kp_track[:, TORSO_JOINTS]
    ok = (kt[:, :, 2] >= KP_MIN_SCORE) & np.isfinite(kt[:, :, 0]) & np.isfinite(kt[:, :, 1])
    both_sho = ok[:, 0] & ok[:, 1]
    both_hip = ok[:, 2] & ok[:, 3]
    sho_m = np.where(both_sho[:, None], 0.5 * (kt[:, 0, :2] + kt[:, 1, :2]), np.nan)
    hip_m = np.where(both_hip[:, None], 0.5 * (kt[:, 2, :2] + kt[:, 3, :2]), np.nan)
    tc = np.where((both_sho & both_hip)[:, None], 0.5 * (sho_m + hip_m), np.nan)
    return tc, sho_m, hip_m


def _anchor_dist(
    a_tc: np.ndarray, a_sho: np.ndarray, a_hip: np.ndarray,
    b_tc: np.ndarray, b_sho: np.ndarray, b_hip: np.ndarray,
) -> float:
    """Distance between two torso poses using the same anatomical anchor on both sides."""
    if np.isfinite(a_tc[0]) and np.isfinite(b_tc[0]):
        return float(np.linalg.norm(b_tc - a_tc))
    if np.isfinite(a_sho[0]) and np.isfinite(b_sho[0]):
        return float(np.linalg.norm(b_sho - a_sho))
    if np.isfinite(a_hip[0]) and np.isfinite(b_hip[0]):
        return float(np.linalg.norm(b_hip - a_hip))
    return float("nan")


def _med_pt(arr: np.ndarray) -> np.ndarray:
    ok = np.isfinite(arr[:, 0])
    return np.median(arr[ok], axis=0) if ok.any() else np.array([np.nan, np.nan])


def _torso_hist(img: np.ndarray, box: list[float], k: np.ndarray | None = None) -> np.ndarray | None:
    """Compact HSV (12x4 HS + 4 V) histogram of the shrunk torso polygon (fallback: box upper-middle)."""
    H, W = img.shape[:2]
    if k is not None and np.all(k[TORSO_JOINTS, 2] >= 0.35) and np.isfinite(k[TORSO_JOINTS, :2]).all():
        pts = k[[5, 6, 12, 11], :2]
        ctr = pts.mean(0)
        poly = np.round(ctr + 0.8 * (pts - ctr)).astype(np.int32)
        x0, y0 = max(0, int(poly[:, 0].min())), max(0, int(poly[:, 1].min()))
        x1, y1 = min(W, int(poly[:, 0].max()) + 1), min(H, int(poly[:, 1].max()) + 1)
        if x1 - x0 >= 6 and y1 - y0 >= 6:
            mask = np.zeros((y1 - y0, x1 - x0), np.uint8)
            cv2.fillConvexPoly(mask, poly - np.array([x0, y0]), 1)
            if mask.sum() >= 30:
                hsv = cv2.cvtColor(img[y0:y1, x0:x1], cv2.COLOR_BGR2HSV)
                px = hsv[mask.astype(bool)]
                hs = np.histogram2d(px[:, 0], px[:, 1], bins=[12, 4], range=[[0, 180], [0, 256]])[0].ravel()
                v = np.histogram(px[:, 2], bins=4, range=(0, 256))[0]
                feat = np.concatenate([hs, v]).astype(np.float32)
                return feat / max(float(feat.sum()), 1.0)
    bw, bh = box[2] - box[0], box[3] - box[1]
    x0, x1 = max(0, int(box[0] + 0.25 * bw)), min(W, int(box[2] - 0.25 * bw))
    y0, y1 = max(0, int(box[1] + 0.18 * bh)), min(H, int(box[1] + 0.52 * bh))
    if x1 - x0 < 6 or y1 - y0 < 6:
        return None
    hsv = cv2.cvtColor(img[y0:y1, x0:x1], cv2.COLOR_BGR2HSV)
    px = hsv.reshape(-1, 3)
    hs = np.histogram2d(px[:, 0], px[:, 1], bins=[12, 4], range=[[0, 180], [0, 256]])[0].ravel()
    v = np.histogram(px[:, 2], bins=4, range=(0, 256))[0]
    feat = np.concatenate([hs, v]).astype(np.float32)
    return feat / max(float(feat.sum()), 1.0)


def _bhattacharyya(a: np.ndarray | None, b: np.ndarray | None) -> float:
    if a is None or b is None:
        return float("nan")
    bc = float(np.sqrt(np.clip(a, 0.0, None) * np.clip(b, 0.0, None)).sum())
    return float(np.sqrt(max(0.0, 1.0 - bc)))


def detect_tracklet_swaps(
    boxes: dict[int, dict[int, list]],
    tids: list[int],
    kp_rtmw: np.ndarray | None = None,
    frames_dir: Path | None = None,
    use_colour: bool = True,
    fps: float = 30.0,
    floor_H: np.ndarray | None = None,
    img_size: tuple[float, float] | None = None,
    skip_tids: set[int] | None = None,
    n_members: int | None = None,
) -> tuple[dict[int, list[int]], list[dict]]:
    """Detect intra-tracklet ID swaps and return `(cuts_by_col, events)`.

    `cuts_by_col[col]` is a sorted list of frame indices where a new sub-tracklet begins.
    """
    solo = n_members == 1
    has_frames = bool(use_colour and frames_dir is not None and frames_dir.exists())
    has_floor = (not solo) and floor_H is not None and img_size is not None
    img_cache: dict[int, np.ndarray | None] = {}

    def get_img(fi: int) -> np.ndarray | None:
        if fi not in img_cache:
            if len(img_cache) > 48:
                img_cache.clear()
            img_cache[fi] = cv2.imread(str(frames_dir / f"{fi:06d}.jpg"))
        return img_cache[fi]

    cuts_by_col: dict[int, list[int]] = {}
    events: list[dict] = []
    min_track_len = MIN_PIECE_FRAMES if solo else max(2 * MIN_PIECE_FRAMES, round(0.6 * fps))
    w_long = max(7, round(0.55 * fps))
    half_trans = max(2, round(0.15 * fps))
    win_sanity = max(5, round(0.67 * fps))
    tid_ranges: dict[int, tuple[int, int]] = {}
    if has_floor:
        for tid in tids:
            bm = boxes.get(tid)
            if bm:
                tid_ranges[tid] = (min(bm), max(bm))
    clean_fr_by_col: dict[int, list[int]] = {}
    fxy_by_col: dict[int, np.ndarray] = {}

    for c, tid in enumerate(tids):
        if skip_tids and tid in skip_tids:
            continue
        fr = sorted(boxes[tid]) if solo else clean_tracklet_frames(boxes[tid], min_frames=MIN_PIECE_FRAMES)
        if len(fr) < min_track_len:
            continue
        b_arr = np.array([boxes[tid][f][:4] for f in fr], dtype=float)
        cx = 0.5 * (b_arr[:, 0] + b_arr[:, 2])
        cy = 0.5 * (b_arr[:, 1] + b_arr[:, 3])
        y0_arr = b_arr[:, 1]
        y1_arr = b_arr[:, 3]
        h = y1_arr - y0_arr
        fxy = _project_feet(b_arr, floor_H, img_size) if has_floor else None
        if fxy is not None:
            clean_fr_by_col[c] = fr
            fxy_by_col[c] = fxy

        if kp_rtmw is not None and c < kp_rtmw.shape[1]:
            tc, sho_m, hip_m = _torso_anchors(kp_rtmw[fr, c])
        else:
            tc = sho_m = hip_m = None

        raw_hits: list[tuple[int, float, dict]] = []
        # For squad clips, require at least MIN_PIECE_FRAMES on both sides so dying ends do not emit cuts
        i_start = 1 if solo else MIN_PIECE_FRAMES
        i_end = len(fr) if solo else len(fr) - MIN_PIECE_FRAMES + 1
        for i in range(i_start, i_end):
            hm = 0.5 * (h[i - 1] + h[i])
            dc = float(np.hypot(cx[i] - cx[i - 1], cy[i] - cy[i - 1]) / max(hm, 1.0))
            dh = float(abs(h[i] - h[i - 1]) / max(h[i - 1], h[i], 1.0))
            dk = float("nan")
            if tc is not None:
                d_raw = _anchor_dist(tc[i - 1], sho_m[i - 1], hip_m[i - 1], tc[i], sho_m[i], hip_m[i])
                if np.isfinite(d_raw):
                    dk = d_raw / max(hm, 1.0)
            allow = GAP_SPEED * (fr[i] - fr[i - 1] - 1) / fps  # motion the dancer may have made while unseen
            dc = max(dc - allow, 0.0)
            if np.isfinite(dk):
                dk = max(dk - allow, 0.0)
            dk_ok = np.isfinite(dk)
            if max(dc, dh, dk if dk_ok else 0.0) < 0.16:
                continue

            lo, hi = max(0, i - WIN_HALF), min(len(fr), i + WIN_HALF)
            ha_w = float(np.median(h[lo:i]))
            hb_w = float(np.median(h[i:hi]))
            hm_w = 0.5 * (ha_w + hb_w)
            dc_w = float(np.hypot(np.median(cx[i:hi]) - np.median(cx[lo:i]),
                                  np.median(cy[i:hi]) - np.median(cy[lo:i])) / max(hm_w, 1.0))
            dh_w = float(abs(hb_w - ha_w) / max(ha_w, hb_w, 1.0))
            dk_w = float("nan")
            if tc is not None:
                d_raw_w = _anchor_dist(_med_pt(tc[lo:i]), _med_pt(sho_m[lo:i]), _med_pt(hip_m[lo:i]),
                                       _med_pt(tc[i:hi]), _med_pt(sho_m[i:hi]), _med_pt(hip_m[i:hi]))
                if np.isfinite(d_raw_w):
                    dk_w = d_raw_w / max(hm_w, 1.0)
            dkw_ok = np.isfinite(dk_w)

            reason: str | None = None
            d_col = float("nan")

            # Cue 1: sustained large box centre jump (not contradicted by steady torso keypoints)
            if dc >= BOX_JUMP_STEP and dc_w >= BOX_JUMP_WIN and (not dkw_ok or dk_w >= 0.18):
                reason = "box_jump"
            # Cue 2: sustained 2D torso-centroid continuity break with box motion
            elif dk_ok and dk >= KP_BREAK_STEP and dkw_ok and dk_w >= KP_BREAK_WIN and (dc >= 0.16 or dc_w >= 0.20):
                reason = "kp_break"
            # Cue 3: front/back overlap swap (sustained box height + centre jump + sustained torso shift)
            elif (dh >= SIZE_JUMP_STEP and dh_w >= SIZE_JUMP_WIN and (dc >= 0.18 or dc_w >= 0.22)
                  and dk_ok and dk >= 0.19 and dkw_ok and dk_w >= 0.20):
                reason = "size_kp_swap"
            # Cue 4: multi-frame overlap drift (both box & torso shift markedly across ±3 samples)
            elif dc_w >= DRIFT_BOX_WIN and dkw_ok and dk_w >= DRIFT_KP_WIN and (dc >= 0.18 or (dk_ok and dk >= 0.18)):
                reason = "sustained_swap"
            # Cue 5: torso colour histogram change on corroborated spatial jumps (requires box move dc>=0.18
            # so stage lighting flashes on unmoving boxes do not trigger false cuts)
            elif has_frames and dc >= 0.18 and (
                (dc_w >= 0.22 and dkw_ok and dk_w >= 0.18)
                or (dh >= 0.30 and dh_w >= 0.28 and (not dkw_ok or dk_w >= 0.12))
            ):
                hs_a, hs_b = [], []
                for k_idx in range(lo, i):
                    fi_k = fr[k_idx]
                    im = get_img(fi_k)
                    if im is not None:
                        hh = _torso_hist(im, boxes[tid][fi_k], kp_rtmw[fi_k, c] if kp_rtmw is not None else None)
                        if hh is not None:
                            hs_a.append(hh)
                for k_idx in range(i, hi):
                    fi_k = fr[k_idx]
                    im = get_img(fi_k)
                    if im is not None:
                        hh = _torso_hist(im, boxes[tid][fi_k], kp_rtmw[fi_k, c] if kp_rtmw is not None else None)
                        if hh is not None:
                            hs_b.append(hh)
                if hs_a and hs_b:
                    ma = np.mean(hs_a, axis=0)
                    ma /= max(float(ma.sum()), 1.0)
                    mb = np.mean(hs_b, axis=0)
                    mb /= max(float(mb.sum()), 1.0)
                    d_col = _bhattacharyya(ma, mb)
                    if np.isfinite(d_col) and d_col >= COLOUR_BHATT_THR:
                        reason = "colour_swap"

            if reason is not None:
                # When floor homography is available, reject sharp-cue false cuts where the dancer stays on
                # the exact same floor spot and height over +-0.33 s (e.g. fast arm turn / brief blip).
                if fxy is not None:
                    lo_s, hi_s = max(0, i - win_sanity), min(len(fr), i + win_sanity)
                    p_a = np.array([float(np.median(fxy[lo_s:i, 0])), float(np.percentile(fxy[lo_s:i, 1], 25))])
                    p_b = np.array([float(np.median(fxy[i:hi_s, 0])), float(np.percentile(fxy[i:hi_s, 1], 25))])
                    ha_s, hb_s = float(np.median(h[lo_s:i])), float(np.median(h[i:hi_s]))
                    if float(np.linalg.norm(p_b - p_a)) < 0.50 and abs(hb_s - ha_s) / max(ha_s, hb_s, 1.0) < 0.14:
                        continue
                score = max(dc, dk if dk_ok else 0.0, dh * 0.8)
                raw_hits.append((i, score, {
                    "tid": tid, "col": c, "prev_frame": fr[i - 1], "frame": fr[i], "reason": reason,
                    "dc": round(dc, 3), "dh": round(dh, 3),
                    "dk": round(dk, 3) if dk_ok else None,
                    "dc_w": round(dc_w, 3), "dh_w": round(dh_w, 3),
                    "dk_w": round(dk_w, 3) if dkw_ok else None,
                    "d_col": round(d_col, 3) if np.isfinite(d_col) else None,
                }))

        # Local non-maximum suppression within NMS_GAP samples so one transition produces one cut
        kept: list[tuple[int, float, dict]] = []
        for hit in raw_hits:
            if kept and hit[0] - kept[-1][0] <= NMS_GAP:
                if hit[1] > kept[-1][1]:
                    kept[-1] = hit
            else:
                kept.append(hit)

        # Cue 6: sustained multi-frame Kalman-drift row swap (front/mid <-> back row slide over 5-12 frames)
        if fxy is not None and len(fr) >= 2 * (w_long + half_trans):
            long_hits: list[tuple[int, float, dict, tuple[float, float, float], tuple[float, float, float]]] = []
            for i in range(w_long + half_trans, len(fr) - w_long - half_trans + 1):
                # Skip if already near a sharp cut
                if any(abs(i - k_item[0]) <= w_long for k_item in kept):
                    continue
                # Transition gap should not span a huge missing-frame jump (handled by sharp cues / gap)
                if (fr[i + half_trans] - fr[i - half_trans]) > round(0.8 * fps):
                    continue
                a_sl = slice(i - half_trans - w_long, i - half_trans)
                b_sl = slice(i + half_trans, i + half_trans + w_long)
                ya = float(np.percentile(fxy[a_sl, 1], 25))
                yb = float(np.percentile(fxy[b_sl, 1], 25))
                xa = float(np.median(fxy[a_sl, 0]))
                xb = float(np.median(fxy[b_sl, 0]))
                ha = float(np.median(h[a_sl]))
                hb = float(np.median(h[b_sl]))
                hm_l = max(0.5 * (ha + hb), 1.0)
                dy_f = yb - ya
                d_fl = float(np.hypot(xb - xa, dy_f))
                dh_l = abs(hb - ha) / max(ha, hb, 1.0)
                if not (abs(dy_f) >= ROW_DRIFT_DY_M and dh_l >= ROW_DRIFT_DH and dy_f * (hb - ha) < 0):
                    continue
                # Reject kneels (feet stay planted: small y1 shift)
                feet_shift = abs(float(np.median(y1_arr[b_sl])) - float(np.median(y1_arr[a_sl]))) / hm_l
                if feet_shift < ROW_DRIFT_FEET_H:
                    continue
                # Confirm body shift or perspective torso-length scaling (separates raised-step row swaps from leg occlusions)
                body_ok = False
                d_body = float("nan")
                if sho_m is not None and hip_m is not None:
                    ha_p, hb_p = _med_pt(hip_m[a_sl]), _med_pt(hip_m[b_sl])
                    sa_p, sb_p = _med_pt(sho_m[a_sl]), _med_pt(sho_m[b_sl])
                    cands_b = []
                    if np.isfinite(ha_p[0]) and np.isfinite(hb_p[0]):
                        cands_b.append(float(np.linalg.norm(hb_p - ha_p)) / hm_l)
                    if np.isfinite(sa_p[0]) and np.isfinite(sb_p[0]):
                        cands_b.append(float(np.linalg.norm(sb_p - sa_p)) / hm_l)
                    if cands_b:
                        d_body = max(cands_b)
                        if d_body >= ROW_DRIFT_BODY_H:
                            body_ok = True
                    tl_a = np.linalg.norm(hip_m[a_sl] - sho_m[a_sl], axis=1)
                    tl_b = np.linalg.norm(hip_m[b_sl] - sho_m[b_sl], axis=1)
                    if np.isfinite(tl_a).any() and np.isfinite(tl_b).any():
                        tla, tlb = float(np.nanmedian(tl_a)), float(np.nanmedian(tl_b))
                        dtl = (tlb - tla) / max(tla, tlb, 1.0)
                        if abs(dtl) >= ROW_DRIFT_BODY_H and dtl * (hb - ha) > 0:
                            body_ok = True
                else:
                    d_body = float(np.hypot(
                        float(np.median(cx[b_sl])) - float(np.median(cx[a_sl])),
                        float(np.median(y0_arr[b_sl])) - float(np.median(y0_arr[a_sl])),
                    )) / hm_l
                    body_ok = d_body >= ROW_DRIFT_BODY_H
                if not body_ok:
                    continue
                score = abs(dy_f) * dh_l
                long_hits.append((
                    i,
                    score,
                    {
                        "tid": tid, "col": c, "prev_frame": fr[i - 1], "frame": fr[i], "reason": "row_drift_swap",
                        "dc": round(d_fl, 3), "dh": round(dh_l, 3),
                        "dk": round(d_body, 3) if np.isfinite(d_body) else None,
                        "dc_w": round(abs(dy_f), 3), "dh_w": round(dh_l, 3), "dk_w": round(feet_shift, 3), "d_col": None,
                    },
                    (xa, ya, ha),
                    (xb, yb, hb),
                ))
            kept_long: list[tuple[int, float, dict, tuple[float, float, float], tuple[float, float, float]]] = []
            for hit in long_hits:
                if kept_long and hit[0] - kept_long[-1][0] <= w_long:
                    if hit[1] > kept_long[-1][1]:
                        kept_long[-1] = hit
                else:
                    kept_long.append(hit)
            # Require second-person crossing/occupancy evidence so a solo dancer walking forward is not cut
            kept_long = [
                h_item for h_item in kept_long
                if _has_row_drift_partner(
                    tid, fr[h_item[0]], h_item[3][0], h_item[3][1], h_item[4][0], h_item[4][1],
                    boxes, tids, tid_ranges, skip_tids, floor_H, img_size, half_trans, w_long, fps,
                )
            ]
            # Drop bounce-back pairs (temporary leg occlusion that drops box bottom and returns within ~3.5 s)
            bounce_gap = round(3.5 * fps)
            filtered_long: list[tuple[int, float, dict]] = []
            k_i = 0
            while k_i < len(kept_long):
                if k_i + 1 < len(kept_long):
                    h1, h2 = kept_long[k_i], kept_long[k_i + 1]
                    if (fr[h2[0]] - fr[h1[0]]) <= bounce_gap:
                        xa1, ya1, ha1 = h1[3]
                        xb2, yb2, hb2 = h2[4]
                        if np.hypot(xb2 - xa1, yb2 - ya1) <= 0.55 and abs(hb2 - ha1) / max(ha1, hb2, 1.0) <= 0.16:
                            k_i += 2
                            continue
                filtered_long.append((kept_long[k_i][0], kept_long[k_i][1], kept_long[k_i][2]))
                k_i += 1
            if filtered_long:
                kept.extend(filtered_long)
                kept.sort(key=lambda x: x[0])

        if kept:
            cuts_by_col[c] = [fr[h_item[0]] for h_item in kept]
            events.extend(h_item[2] for h_item in kept)

    # Reciprocal partner-swap pass: when one tracklet of an exchanging pair is cut sharply while its
    # partner drifted across the crossing just below single-tracklet thresholds, cut the partner at
    # the same moment if their before/after floor positions cleanly swap.
    if has_floor and cuts_by_col:
        w_loc = max(5, round(0.4 * fps))
        near_gap = max(3, round(0.35 * fps))
        align_tol = max(3, round(0.2 * fps))
        partner_cuts: list[tuple[int, int, dict]] = []
        for c_a, f_list in list(cuts_by_col.items()):
            fra = clean_fr_by_col.get(c_a)
            fxya = fxy_by_col.get(c_a)
            if fra is None or fxya is None:
                continue
            for f_cut in f_list:
                try:
                    ia = fra.index(f_cut)
                except ValueError:
                    continue
                lo_a, hi_a = max(0, ia - w_loc), min(len(fra), ia + w_loc)
                if ia - lo_a < 3 or hi_a - ia < 3:
                    continue
                pa_pre = np.array([float(np.median(fxya[lo_a:ia, 0])), float(np.percentile(fxya[lo_a:ia, 1], 25))])
                pa_post = np.array([float(np.median(fxya[ia:hi_a, 0])), float(np.percentile(fxya[ia:hi_a, 1], 25))])
                da_self = float(np.linalg.norm(pa_post - pa_pre))
                if da_self < 0.65:
                    continue
                for c_b, frb in clean_fr_by_col.items():
                    if c_b == c_a:
                        continue
                    if any(abs(fc - f_cut) <= near_gap for fc in cuts_by_col.get(c_b, [])):
                        continue
                    ib = int(np.searchsorted(frb, f_cut))
                    if ib < MIN_PIECE_FRAMES or len(frb) - ib < MIN_PIECE_FRAMES:
                        continue
                    if abs(frb[ib] - f_cut) > align_tol:
                        continue
                    lo_b, hi_b = max(0, ib - w_loc), min(len(frb), ib + w_loc)
                    if ib - lo_b < 3 or hi_b - ib < 3:
                        continue
                    fxyb = fxy_by_col[c_b]
                    pb_pre = np.array([float(np.median(fxyb[lo_b:ib, 0])), float(np.percentile(fxyb[lo_b:ib, 1], 25))])
                    pb_post = np.array([float(np.median(fxyb[ib:hi_b, 0])), float(np.percentile(fxyb[ib:hi_b, 1], 25))])
                    db_self = float(np.linalg.norm(pb_post - pb_pre))
                    d_ab = float(np.linalg.norm(pb_post - pa_pre))
                    d_ba = float(np.linalg.norm(pa_post - pb_pre))
                    if (
                        db_self >= 0.65
                        and max(d_ab, d_ba) <= 0.55
                        and (d_ab + d_ba) <= 0.5 * (da_self + db_self)
                    ):
                        partner_cuts.append((
                            c_b,
                            frb[ib],
                            {
                                "tid": tids[c_b], "col": c_b, "prev_frame": frb[ib - 1], "frame": frb[ib],
                                "reason": "partner_swap", "dc": round(db_self, 3), "dh": 0.0, "dk": None,
                                "dc_w": round(max(d_ab, d_ba), 3), "dh_w": 0.0, "dk_w": None, "d_col": None,
                            },
                        ))
        for c_b, f_b, ev in partner_cuts:
            existing = cuts_by_col.setdefault(c_b, [])
            if any(abs(fc - f_b) <= near_gap for fc in existing):
                continue
            existing.append(f_b)
            existing.sort()
            events.append(ev)

    return cuts_by_col, events


def split_spans(
    boxes: dict[int, dict[int, list]],
    tids: list[int],
    cuts_by_col: dict[int, list[int]] | None = None,
    min_frames: int = MIN_PIECE_FRAMES,
    skip_tids: set[int] | None = None,
    trim_ends: bool = True,
) -> list[dict]:
    """Partition each tracklet at `cuts_by_col[col]` into spans for `link_tracklets`."""
    cuts_by_col = cuts_by_col or {}
    spans: list[dict] = []
    for c, tid in enumerate(tids):
        if skip_tids and tid in skip_tids:
            continue
        fr = clean_tracklet_frames(boxes[tid], min_frames=min_frames) if trim_ends else sorted(boxes[tid])
        if len(fr) < min_frames:
            continue
        cut_set = set(cuts_by_col.get(c, ()))
        pieces: list[list[int]] = []
        cur: list[int] = []
        for f in fr:
            if f in cut_set and cur:
                pieces.append(cur)
                cur = [f]
            else:
                cur.append(f)
        if cur:
            pieces.append(cur)
        for p_idx, pfr in enumerate(pieces):
            if len(pfr) < min_frames:
                continue  # tiny pieces around a crossing stay unassigned
            sb = np.median([boxes[tid][f][:4] for f in pfr[:3]], axis=0).tolist()
            eb = np.median([boxes[tid][f][:4] for f in pfr[-3:]], axis=0).tolist()
            spans.append({
                "cols": [c],
                "pieces": [(c, set(pfr))],
                "frames": set(pfr),
                "first": pfr[0],
                "last": pfr[-1],
                "start_box": sb,
                "end_box": eb,
                "orig_col": c,
                "piece_idx": p_idx,
                # the tracklet's appearance descriptors belong to its first / last frames only
                "track_start": p_idx == 0,
                "track_end": p_idx == len(pieces) - 1,
            })
    return spans


def stitch_member_array(arr: np.ndarray, member_pieces: list[list[tuple[int, set[int]]]]) -> np.ndarray:
    """Copy per-frame pose array `(F, T, ...)` into `(F, M, ...)` using each member's `(col, frames)` pieces."""
    out = np.full((arr.shape[0], len(member_pieces)) + arr.shape[2:], np.nan, dtype=np.float32)
    for m, pieces in enumerate(member_pieces):
        for c, fr in pieces:
            if not fr:
                continue
            idx = np.fromiter(fr, dtype=np.intp, count=len(fr))
            ok = ~np.isnan(arr[idx, c, 0, 0])
            out[idx[ok], m] = arr[idx[ok], c]
    return out
