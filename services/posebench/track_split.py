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
# When the tracker lost a dancer for a few frames inside one tracklet, they may have moved meanwhile: each missing
# frame allows this much extra motion (box heights per second, as pilot_eval.LINK_SPEED) before a jump counts.
GAP_SPEED = 0.5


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
) -> tuple[dict[int, list[int]], list[dict]]:
    """Detect intra-tracklet ID swaps and return `(cuts_by_col, events)`.

    `cuts_by_col[col]` is a sorted list of frame indices where a new sub-tracklet begins.
    """
    has_frames = bool(use_colour and frames_dir is not None and frames_dir.exists())
    img_cache: dict[int, np.ndarray | None] = {}

    def get_img(fi: int) -> np.ndarray | None:
        if fi not in img_cache:
            if len(img_cache) > 48:
                img_cache.clear()
            img_cache[fi] = cv2.imread(str(frames_dir / f"{fi:06d}.jpg"))
        return img_cache[fi]

    cuts_by_col: dict[int, list[int]] = {}
    events: list[dict] = []

    for c, tid in enumerate(tids):
        fr = sorted(boxes[tid])
        if len(fr) < MIN_PIECE_FRAMES:
            continue
        b_arr = np.array([boxes[tid][f][:4] for f in fr], dtype=float)
        cx = 0.5 * (b_arr[:, 0] + b_arr[:, 2])
        cy = 0.5 * (b_arr[:, 1] + b_arr[:, 3])
        h = b_arr[:, 3] - b_arr[:, 1]

        if kp_rtmw is not None and c < kp_rtmw.shape[1]:
            tc, sho_m, hip_m = _torso_anchors(kp_rtmw[fr, c])
        else:
            tc = sho_m = hip_m = None

        raw_hits: list[tuple[int, float, dict]] = []
        for i in range(1, len(fr)):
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

        if kept:
            cuts_by_col[c] = [fr[h_item[0]] for h_item in kept]
            events.extend(h_item[2] for h_item in kept)

    return cuts_by_col, events


def split_spans(
    boxes: dict[int, dict[int, list]],
    tids: list[int],
    cuts_by_col: dict[int, list[int]] | None = None,
    min_frames: int = MIN_PIECE_FRAMES,
) -> list[dict]:
    """Partition each tracklet at `cuts_by_col[col]` into spans for `link_tracklets`."""
    cuts_by_col = cuts_by_col or {}
    spans: list[dict] = []
    for c, tid in enumerate(tids):
        fr = sorted(boxes[tid])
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
