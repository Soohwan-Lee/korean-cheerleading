"""Row-aware floor formation symmetry check per 8-count bar.

Projects each stitched member's bounding-box foot point onto the stage floor (meters) using the
homography from `<KC_MEDIA_ROOT>/library/<video_id>/analysis.json`, clusters members into depth
rows along stage y (front-to-back) per 8-count bar, mirrors within each row about the formation's
centre line, and reports:
  - which mirrored pairs hold within noise-justified (x, y) tolerances,
  - the worst offender (member, direction, offset in meters), and
  - whether the formation in that bar is symmetric, broken_symmetry, or asymmetric.

Data justification (measured across clip-54, clip-75, clip-76, clip-37):
  - ROW_GAP_M = 0.50 m: single-row / shallow-arc squads have adjacent y-gaps <= 0.49 m
    (clip-54: 177/178 <= 0.45 m; clip-76: 233/233 <= 0.49 m), while multi-row formations
    separate at >= 0.50 m (clip-75 front-to-mid 0.50-0.65 m, mid-to-back 1.27-2.20 m;
    clip-37 between-row 0.51-1.68 m).
  - Tolerances are set from each window's standing member spread (within-bar std of members with
    net drift < 0.30 m): 3 * sqrt(2) * median(std) with physical floors (TOL_X_FLOOR = 0.35 m,
    TOL_Y_FLOOR = 0.45 m) for mirrored pairs, and 3 * median(std_x) (floor 0.25 m) for a centre
    member.

usage:
  uv run python formation_check.py <window_id> [--analysis PATH] [--out PATH] [--gap 0.50]
"""

from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path

import cv2
import numpy as np

from clips import load_role_exempt, media_root, work_root
from geom3d import L_ANK, L_KNE, R_ANK, R_KNE
from notation import source_row
from pilot_eval import load_session

SCHEMA = "kc-formation-sym-v1"

# 1D depth clustering threshold (meters) separating distinct front/mid/back rows.
ROW_GAP_M = 0.50

# Standing-spread estimation & motion thresholds (meters).
STANDING_DRIFT_MAX_M = 0.30  # net start->end displacement below which a member counts as standing
MOVING_BAR_DRIFT_M = 0.55  # median member drift above which a bar is flagged as a formation transition

# Noise-derived tolerance parameters: tol = max(floor, SIGMA_MULT * sqrt(2) * standing_std_median).
SIGMA_MULT = 3.0
TOL_X_FLOOR_M = 0.35
TOL_Y_FLOOR_M = 0.45
TOL_CENTER_X_FLOOR_M = 0.25

# Maximum tolerance-normalized 2D mirror discrepancy (`hypot(dx/tol_x, dy/tol_y)`) for two members
# in the same row to be paired as mirrored partners (beyond this they stay unpaired so missing
# dancers or intentional asymmetry do not pull the centre line off-axis).
PAIR_MATCH_MAX_NORM = 1.8
CENTER_MATCH_MAX_NORM = 1.5
# Gentle centre-line prior weight (in tolerance units per tol_x away from the local prior)
# to break ties when a depth-split row leaves symmetric candidates off-axis, plus a stronger
# weight when one or more squad members are missing so an untracked outer dancer cannot pull xc.
CENTRE_PRIOR_W = 0.35
CENTRE_PRIOR_MISS_W = 1.0
CENTRE_NEIGHBOUR_RADIUS = 2  # +-2 bars: steadies xc against missing dancers while tracking handheld pans
# Same-side guard: two members both clearly on the same side of the centre line cannot mirror each other.
SAME_SIDE_GUARD_M = 0.20

# Ground-contact frame filter: jumps and leg lifts only push homography-projected feet toward +y
# (farther back). Keep frames within `ground_band_m = max(GROUND_BAND_FLOOR_M, SIGMA_MULT * std_y_p50)`
# of a member's 10th-percentile depth when at least GROUND_MIN_FRAC of frames lie in that band.
GROUND_BAND_FLOOR_M = 0.40
GROUND_MIN_FRAC = 0.25

# Cross-row depth-broken pair recovery: if two unpaired members in adjacent rows mirror each other
# laterally within tol_x and differ in depth by at most this much, treat them as a depth-broken pair
# rather than unrelated asymmetric solos (never pairs true multi-row mismatches like 2.8 m apart).
CROSS_ROW_MAX_DY_M = 0.90

# Minimum observed frames for a member to be included in a bar, and minimum observed members per bar.
MIN_MEMBER_BAR_FRAMES = 3
MIN_BAR_MEMBERS = 3

# Formation-level symmetry classification thresholds.
SYM_PAIR_COVERAGE_MIN = 0.65  # share of observed members covered by pairs/centre to call formation symmetric
SYM_PAIR_HOLD_MIN = 0.50  # at least half of mirrored pairs must hold for broken_symmetry (else asymmetric)

# Kneel-bar keypoint floor-point alignment: max plausible `(box_bottom - support_kp_y) / box_h`
# when calibrating the standing offset from 2D ankle/knee joints to the bounding-box ground plane.
KNEEL_PAD_MAX_BOX_FRAC = 0.40
KNEEL_KP_MIN_SCORE = 0.3  # minimum 2D keypoint score to trust a knee/ankle support joint
KNEEL_MIN_OBS_COUNTS = 2  # minimum observed leg counts for a member to vote on a bar's kneel status
KNEEL_MIN_OBS_MEMBERS = 2  # minimum members with observed leg counts to call a bar a kneel bar


def video_id_from_window(wid: str) -> str:
    """Strip the `_SSS-EEE[_fNN]` posebench window suffix to recover the library video ID."""
    return re.sub(r"_\d+-\d+(?:_f\d+(?:\.\d+)?)?$", "", wid)


def load_floor_homography(analysis_path: Path) -> tuple[np.ndarray, dict]:
    """Read `floor.imagePoints -> floor.stagePoints` from analysis.json and compute 3x3 homography."""
    doc = json.loads(analysis_path.read_text(encoding="utf-8"))
    floor = doc.get("floor")
    if not floor or "imagePoints" not in floor or "stagePoints" not in floor:
        raise ValueError(f"Missing floor homography in {analysis_path}")
    img_pts = np.asarray(floor["imagePoints"], dtype=np.float64)
    stg_pts = np.asarray(floor["stagePoints"], dtype=np.float64)
    H, _ = cv2.findHomography(img_pts, stg_pts)
    if H is None:
        raise ValueError(f"cv2.findHomography failed on {analysis_path}")
    return H, floor


def project_members_to_floor(S: dict, H: np.ndarray, width: float, height: float) -> np.ndarray:
    """Project stitched member box bottom-centres onto stage floor -> `(F, M, 2)` float64 in meters."""
    F = len(S["t"])
    M = S["M"]
    xy = np.full((F, M, 2), np.nan, dtype=np.float64)
    tids = S["tids"]
    boxes = S["boxes"]
    for m, pieces in enumerate(S["member_pieces"]):
        frame_pts: dict[int, list[tuple[float, float]]] = {}
        for col, frames in pieces:
            bmap = boxes[tids[col]]
            for fi in frames:
                bx = bmap.get(fi)
                if bx is None:
                    continue
                nx = 0.5 * (float(bx[0]) + float(bx[2])) / width
                ny = float(bx[3]) / height
                frame_pts.setdefault(fi, []).append((nx, ny))
        if not frame_pts:
            continue
        fis = sorted(frame_pts)
        pts = np.array(
            [[np.mean([p[0] for p in frame_pts[fi]]), np.mean([p[1] for p in frame_pts[fi]])] for fi in fis],
            dtype=np.float64,
        ).reshape(-1, 1, 2)
        proj = cv2.perspectiveTransform(pts, H).reshape(-1, 2)
        xy[fis, m] = proj
    return xy


def _kneel_bars_from_observed(bar_member_legs: dict[int, dict[str, list[str]]]) -> set[int]:
    """Return bars where a strict majority of members with >=2 observed leg counts kneel on >=half of them."""
    kneel_bars: set[int] = set()
    for b, mdict in bar_member_legs.items():
        obs_members = [legs for legs in mdict.values() if len(legs) >= KNEEL_MIN_OBS_COUNTS]
        if len(obs_members) < KNEEL_MIN_OBS_MEMBERS:
            continue
        kneeling_members = sum(1 for legs in obs_members if sum(lg == "kneel" for lg in legs) * 2 >= len(legs))
        if kneeling_members * 2 > len(obs_members):
            kneel_bars.add(b)
    return kneel_bars


def kneel_bars_from_member_legs(
    member_legs: dict[str, list[dict]],
    role_exempt: set[str] | None = None,
    exclude_bars: set[int] | None = None,
) -> set[int]:
    """Return bars where strictly more than half of observed non-exempt members spend >= half their observed counts kneeling."""
    exempt = set(role_exempt or ())
    skip_bars = set(exclude_bars or ())
    bar_member_legs: dict[int, dict[str, list[str]]] = {}
    for mid, recs in member_legs.items():
        if str(mid) in exempt:
            continue
        for rec in recs:
            if rec.get("phase") in ("entrance", "exit"):
                continue
            b = int(rec["bar"])
            if b in skip_bars:
                continue
            lg = rec.get("leg")
            if lg in (None, "unknown"):
                continue
            bar_member_legs.setdefault(b, {}).setdefault(str(mid), []).append(str(lg))
    return _kneel_bars_from_observed(bar_member_legs)


def kneel_bars_from_sheet_counts(
    counts: list[dict],
    role_exempt: set[str] | None = None,
    exclude_bars: set[int] | None = None,
) -> set[int]:
    """Same majority-kneel rule as `kneel_bars_from_member_legs`, reading `kc-sheet-v1` count cells."""
    exempt = set(role_exempt or ())
    skip_bars = set(exclude_bars or ())
    bar_member_legs: dict[int, dict[str, list[str]]] = {}
    for cnt in counts:
        if cnt.get("phase") in ("entrance", "exit"):
            continue
        b = int(cnt["bar"])
        if b in skip_bars:
            continue
        cells = cnt.get("cells") or {}
        for mid, cell in cells.items():
            if str(mid) in exempt:
                continue
            lg = cell.get("leg")
            if lg in (None, "unknown"):
                continue
            bar_member_legs.setdefault(b, {}).setdefault(str(mid), []).append(str(lg))
    return _kneel_bars_from_observed(bar_member_legs)


def _load_cached_kneel_bars(
    wid: str,
    role_exempt: set[str] | None = None,
    exclude_bars: set[int] | None = None,
) -> set[int]:
    """Load existing leg labels from cached posebench `<wid>_canon.json` or library `sheet.json`."""
    canon_p = work_root() / "notation" / f"{wid}_canon.json"
    if canon_p.exists():
        try:
            doc = json.loads(canon_p.read_text(encoding="utf-8"))
            members = doc.get("members")
            if isinstance(members, dict) and members:
                return kneel_bars_from_member_legs(members, role_exempt=role_exempt, exclude_bars=exclude_bars)
        except (OSError, json.JSONDecodeError, KeyError, TypeError):
            pass
    sheet_p = media_root() / "library" / video_id_from_window(wid) / "sheet.json"
    if sheet_p.exists():
        try:
            sheet = json.loads(sheet_p.read_text(encoding="utf-8"))
            if sheet.get("window") == wid:
                counts = sheet.get("counts")
                if isinstance(counts, list) and counts:
                    return kneel_bars_from_sheet_counts(counts, role_exempt=role_exempt, exclude_bars=exclude_bars)
        except (OSError, json.JSONDecodeError, KeyError, TypeError):
            pass
    return set()


def _load_session_k2(S: dict) -> np.ndarray | None:
    """Load member-stitched 2D keypoints `(F, M, K, 3)` for a posebench session when available."""
    d = S.get("d")
    if d is None:
        return None
    d = Path(d)
    raw_tids = S.get("tids")
    expected_tids = [int(x) for x in raw_tids] if raw_tids is not None else None
    kp_raw: np.ndarray | None = None

    model = S.get("model")
    p = (d / f"pose_{model}.npz") if model else None
    if p is not None and p.exists():
        with np.load(p) as z:
            tids_ok = expected_tids is None or "tids" not in z.files or [int(x) for x in z["tids"]] == expected_tids
            if tids_ok and "kp" in z.files:
                kp_raw = np.array(z["kp"])

    if kp_raw is None and expected_tids is not None:
        for cand in sorted(d.glob("pose_*+stab.npz")):
            with np.load(cand) as z:
                if "tids" not in z.files or [int(x) for x in z["tids"]] != expected_tids:
                    continue
                if "kp" in z.files:
                    kp_raw = np.array(z["kp"])
                    break

    if kp_raw is None:
        return None
    pieces = S.get("member_pieces")
    if pieces is not None:
        from track_split import stitch_member_array

        return stitch_member_array(kp_raw, pieces)
    k2 = np.full((kp_raw.shape[0], S["M"], kp_raw.shape[2], 3), np.nan, np.float32)
    for m, cols in enumerate(S.get("member_cols", [])):
        for c in cols:
            has = ~np.isnan(kp_raw[:, c, 0, 0])
            k2[has, m] = kp_raw[has, c]
    return k2


def _hidden_at(hidden: np.ndarray | None, fi: int, m: int) -> np.ndarray | bool | None:
    """Slice optional `S['hidden']` mask (`(F, M, K)` or `(F, M)`) for frame `fi` and member `m`."""
    if hidden is None:
        return None
    if hidden.ndim >= 2 and 0 <= fi < hidden.shape[0] and 0 <= m < hidden.shape[1]:
        return hidden[fi, m]
    return None


def kneel_support_point_2d(
    kp_frame: np.ndarray,
    hidden_frame: np.ndarray | bool | None = None,
    *,
    min_score: float = KNEEL_KP_MIN_SCORE,
) -> tuple[float, float] | None:
    """2D `(x, y)` ground-contact point in pixels from knee/ankle keypoints (`L_KNE, R_KNE, L_ANK, R_ANK`).

    When a dancer kneels (even with one boot stretched forward toward the camera), the supporting
    knee sits at or below the tucked ankle (`max_knee_y >= min_ankle_y` in image coordinates), so
    taking `max_knee_y` ignores a stretched-forward boot that drags the bounding-box bottom down.
    When standing (both ankles below both knees), uses `max_ankle_y`. Horizontal `x` is the mean
    of all valid knee/ankle keypoints. Requires keypoint score `>= min_score` and respects optional
    `hidden_frame` occlusion masks (scalar frame mask or per-joint `(K,)` mask).
    """
    if kp_frame.ndim != 2 or kp_frame.shape[0] <= max(L_KNE, R_KNE, L_ANK, R_ANK) or kp_frame.shape[1] < 3:
        return None
    hid_k = np.zeros(2, dtype=bool)
    hid_a = np.zeros(2, dtype=bool)
    if hidden_frame is not None:
        h_arr = np.asarray(hidden_frame, dtype=bool)
        if h_arr.ndim == 0:
            if bool(h_arr):
                return None
        elif h_arr.ndim == 1 and h_arr.shape[0] > max(L_KNE, R_KNE, L_ANK, R_ANK):
            hid_k = h_arr[[L_KNE, R_KNE]]
            hid_a = h_arr[[L_ANK, R_ANK]]
    kne = kp_frame[[L_KNE, R_KNE]]
    ank = kp_frame[[L_ANK, R_ANK]]
    ok_k = np.isfinite(kne[:, 0]) & np.isfinite(kne[:, 1]) & np.isfinite(kne[:, 2]) & (kne[:, 2] >= min_score) & ~hid_k
    ok_a = np.isfinite(ank[:, 0]) & np.isfinite(ank[:, 1]) & np.isfinite(ank[:, 2]) & (ank[:, 2] >= min_score) & ~hid_a
    if not ok_k.any() and not ok_a.any():
        return None
    pts = np.concatenate([kne[ok_k, :2], ank[ok_a, :2]], axis=0)
    px = float(np.mean(pts[:, 0]))
    if ok_k.any() and ok_a.any():
        max_k = float(np.max(kne[ok_k, 1]))
        min_a = float(np.min(ank[ok_a, 1]))
        max_a = float(np.max(ank[ok_a, 1]))
        py = max_k if max_k >= min_a else max_a
        return px, py
    if ok_k.any():
        return px, float(np.max(kne[ok_k, 1]))
    return px, float(np.max(ank[ok_a, 1]))


def _estimate_kp_box_pad_y(
    S: dict,
    k2: np.ndarray,
    bars_map: dict[int, list[int]],
    kneel_bars: set[int],
) -> float:
    """Median standing vertical offset `box_bottom - support_kp_y` (pixels) across non-kneel bars.

    Aligns 2D knee/ankle keypoints onto the same calibrated ground plane as standing bounding-box
    bottoms without depending on any kneeling bounding box.
    """
    boxes = S.get("boxes")
    tids = S.get("tids")
    pieces = S.get("member_pieces")
    if not boxes or not tids or not pieces:
        return 0.0
    hidden = S.get("hidden")
    n_frames, M = k2.shape[0], min(S["M"], k2.shape[1])
    diffs: list[float] = []
    for bar, fis in bars_map.items():
        if bar in kneel_bars:
            continue
        for fi in fis:
            if fi < 0 or fi >= n_frames:
                continue
            for m in range(M):
                sp = kneel_support_point_2d(k2[fi, m], hidden_frame=_hidden_at(hidden, fi, m))
                if sp is None:
                    continue
                bx = None
                for col, frames in pieces[m]:
                    if fi in frames:
                        bx = boxes[tids[col]].get(fi)
                        if bx is not None:
                            break
                if bx is None:
                    continue
                bh = float(bx[3]) - float(bx[1])
                if bh <= 10.0:
                    continue
                d = float(bx[3]) - sp[1]
                if 0.0 <= d <= KNEEL_PAD_MAX_BOX_FRAC * bh:
                    diffs.append(d)
    return float(np.median(diffs)) if diffs else 0.0


def project_kneel_floor_points(
    S: dict,
    H: np.ndarray,
    width: float,
    height: float,
    k2: np.ndarray,
    bars_map: dict[int, list[int]],
    kneel_bars: set[int],
    base_xy: np.ndarray,
    *,
    pad_y: float | None = None,
) -> np.ndarray:
    """Return a copy of `base_xy` whose frames inside `kneel_bars` use 2D knee/ankle floor projection.

    Non-kneel bars are never touched (bit-identical to `base_xy`). Within each kneel bar, if a member
    has `>= MIN_MEMBER_BAR_FRAMES` valid 2D support frames, only those frames are kept (remaining
    frames in that bar are set to NaN so `base_xy` is never mixed with 2D support points); otherwise
    the member falls back to `base_xy` for the whole bar.
    """
    xy_k = base_xy.copy()
    if not kneel_bars:
        return xy_k
    y_off = _estimate_kp_box_pad_y(S, k2, bars_map, kneel_bars) if pad_y is None else float(pad_y)
    hidden = S.get("hidden")
    n_frames = min(xy_k.shape[0], k2.shape[0])
    M = min(xy_k.shape[1], k2.shape[1])
    for b in sorted(kneel_bars):
        fis = bars_map.get(b)
        if not fis:
            continue
        f0, f1 = max(0, min(fis)), min(n_frames, max(fis) + 1)
        if f0 >= f1:
            continue
        for m in range(M):
            fis_ok: list[int] = []
            pts_norm: list[tuple[float, float]] = []
            for fi in range(f0, f1):
                sp = kneel_support_point_2d(k2[fi, m], hidden_frame=_hidden_at(hidden, fi, m))
                if sp is None:
                    continue
                fis_ok.append(fi)
                pts_norm.append((sp[0] / width, (sp[1] + y_off) / height))
            if len(fis_ok) >= MIN_MEMBER_BAR_FRAMES:
                xy_k[f0:f1, m] = np.nan
                pts = np.array(pts_norm, dtype=np.float64).reshape(-1, 1, 2)
                xy_k[fis_ok, m] = cv2.perspectiveTransform(pts, H).reshape(-1, 2)
    return xy_k


def edge_excluded_bars(S: dict) -> set[int]:
    """Return leading/trailing bar numbers where >=50% of landing frames lie outside `S['active_range']`."""
    n_frames = len(S["t"])
    a0, a1 = S.get("active_range", (0, n_frames))
    if a0 <= 0 and a1 >= n_frames:
        return set()
    bar_runs: list[tuple[int, list[int]]] = []
    for i, c in enumerate(S["counts"]):
        if not S["beats_in"][i]:
            continue
        b = int(c["bar"])
        fi = int(S["beat_idx"][i])
        if bar_runs and bar_runs[-1][0] == b:
            bar_runs[-1][1].append(fi)
        else:
            bar_runs.append((b, [fi]))
    excl: set[int] = set()
    for b, fis in bar_runs:
        if sum(fi < a0 for fi in fis) * 2 >= len(fis):
            excl.add(b)
        else:
            break
    for b, fis in reversed(bar_runs):
        if sum(fi >= a1 for fi in fis) * 2 >= len(fis):
            excl.add(b)
        else:
            break
    return excl


def bars_from_session(
    S: dict,
    exclude_bars: set[int] | None = None,
    exclude_edges: bool = True,
) -> dict[int, list[int]]:
    """Map 8-count bar number -> list of landing frame indices inside the window.

    When `exclude_edges` is True, whole entrance/exit bars (leading/trailing bars with >=50% counts
    outside `S['active_range']`) and any bars in `exclude_bars` are omitted, and remaining boundary
    counts outside `active_range` are dropped so trimmed edges never bias noise or centre-line priors.
    """
    n_frames = len(S["t"])
    a0, a1 = S.get("active_range", (0, n_frames))
    trimmed = exclude_edges and (a0 > 0 or a1 < n_frames)
    skip_bars = (edge_excluded_bars(S) if trimmed else set()) | (set(exclude_bars) if exclude_bars else set())
    bars: dict[int, list[int]] = {}
    for i, c in enumerate(S["counts"]):
        if not S["beats_in"][i]:
            continue
        b = int(c["bar"])
        if b in skip_bars:
            continue
        fi = int(S["beat_idx"][i])
        if trimmed and (fi < a0 or fi >= a1):
            continue
        bars.setdefault(b, []).append(fi)
    return bars


def estimate_standing_noise(
    xy: np.ndarray,
    bars: dict[int, list[int]],
    exempt_ids: set[int] | None = None,
) -> dict:
    """Measure within-bar (x, y) spread of standing members (net drift < STANDING_DRIFT_MAX_M)
    and derive symmetry tolerances from it."""
    M = xy.shape[1]
    skip = exempt_ids or set()
    std_x: list[float] = []
    std_y: list[float] = []
    for fis in bars.values():
        f0, f1 = min(fis), max(fis) + 1
        span = f1 - f0
        min_obs = max(5, int(0.5 * span))
        sub = xy[f0:f1]
        for m in range(M):
            if (m + 1) in skip:
                continue
            ok = np.where(np.isfinite(sub[:, m, 0]))[0]
            if len(ok) < min_obs:
                continue
            pts = sub[ok, m]
            q = max(1, len(ok) // 4)
            drift = float(np.linalg.norm(np.median(pts[-q:], axis=0) - np.median(pts[:q], axis=0)))
            if drift < STANDING_DRIFT_MAX_M:
                std_x.append(float(np.std(pts[:, 0])))
                std_y.append(float(np.std(pts[:, 1])))

    if std_x:
        sx50, sx75 = float(np.percentile(std_x, 50)), float(np.percentile(std_x, 75))
        sy50, sy75 = float(np.percentile(std_y, 50)), float(np.percentile(std_y, 75))
    else:
        sx50 = sx75 = sy50 = sy75 = 0.10

    tol_x = max(TOL_X_FLOOR_M, SIGMA_MULT * math.sqrt(2.0) * sx50)
    tol_y = max(TOL_Y_FLOOR_M, SIGMA_MULT * math.sqrt(2.0) * sy50)
    tol_center_x = max(TOL_CENTER_X_FLOOR_M, SIGMA_MULT * sx50)
    return {
        "standing_member_bars": len(std_x),
        "std_x_p50_m": round(sx50, 3),
        "std_x_p75_m": round(sx75, 3),
        "std_y_p50_m": round(sy50, 3),
        "std_y_p75_m": round(sy75, 3),
        "tol_x_m": round(tol_x, 3),
        "tol_y_m": round(tol_y, 3),
        "tol_center_x_m": round(tol_center_x, 3),
    }


def cluster_rows_by_depth(pts: list[tuple[int, float, float]], gap_m: float = ROW_GAP_M) -> list[list[tuple[int, float, float]]]:
    """1D gap clustering on stage depth `y` (front-to-back); each row is sorted left-to-right by `x`."""
    if not pts:
        return []
    by_y = sorted(pts, key=lambda p: (p[2], p[1]))
    rows: list[list[tuple[int, float, float]]] = [[by_y[0]]]
    for p in by_y[1:]:
        if p[2] - rows[-1][-1][2] > gap_m:
            rows.append([p])
        else:
            rows[-1].append(p)
    return [sorted(r, key=lambda p: p[1]) for r in rows]


def _match_row_about_xc(
    row: list[tuple[int, float, float]],
    xc: float,
    tol_x: float,
    tol_y: float,
    tol_cx: float,
    max_norm: float = PAIR_MATCH_MAX_NORM,
) -> tuple[float, list[tuple[int, int]], int | None, list[int]]:
    """Optimal mirror pairing within a single row about vertical line `x = xc`.

    Costs are in tolerance units (`hypot(dx / tol_x, dy / tol_y)`):
      - pair with a mirror partner on the opposite side of `xc` (if cost < max_norm),
      - the single centre member of the row (at most one per row, cost = |x - xc| / tol_cx), or
      - left unpaired (penalty = max_norm), handling missing/occluded or intentionally asymmetric dancers.
    Exact bitmask DP (rows have <= ~12 dancers).
    """
    n = len(row)
    memo: dict[tuple[int, bool], tuple[float, list[tuple[int, int]], int | None, list[int]]] = {}

    def solve(mask: int, has_center: bool) -> tuple[float, list[tuple[int, int]], int | None, list[int]]:
        if mask == 0:
            return 0.0, [], None, []
        key = (mask, has_center)
        if key in memo:
            return memo[key]

        i = (mask & -mask).bit_length() - 1
        rest = mask ^ (1 << i)

        # Option 1: leave i unpaired
        c1, p1, ctr1, u1 = solve(rest, has_center)
        best = (c1 + max_norm, p1, ctr1, [i] + u1)

        # Option 2: assign i as the row's centre member
        dc_norm = abs(row[i][1] - xc) / tol_cx
        if not has_center and dc_norm <= CENTER_MATCH_MAX_NORM:
            c2, p2, _, u2 = solve(rest, True)
            if c2 + dc_norm < best[0]:
                best = (c2 + dc_norm, p2, i, u2)

        # Option 3: pair i with j > i on the opposite side of xc
        xi, yi = row[i][1], row[i][2]
        for j in range(i + 1, n):
            if not (rest & (1 << j)):
                continue
            xj, yj = row[j][1], row[j][2]
            if (xi - xc) * (xj - xc) > SAME_SIDE_GUARD_M * SAME_SIDE_GUARD_M:
                continue
            dx = (xi - xc) + (xj - xc)
            dy = yi - yj
            pcost = math.hypot(dx / tol_x, dy / tol_y)
            if pcost < max_norm:
                c3, p3, ctr3, u3 = solve(rest ^ (1 << j), has_center)
                if c3 + pcost < best[0]:
                    best = (c3 + pcost, [(i, j)] + p3, ctr3, u3)

        memo[key] = best
        return best

    return solve((1 << n) - 1, False)


def fit_centre_line(
    rows: list[list[tuple[int, float, float]]],
    tol_x: float,
    tol_y: float,
    tol_cx: float,
    max_norm: float = PAIR_MATCH_MAX_NORM,
    xc_prior: float | None = None,
    prior_weight: float = CENTRE_PRIOR_W,
) -> tuple[float, list[tuple[list[tuple[int, int]], int | None, list[int]]]]:
    """Find the formation centre line `x = xc` minimizing total tolerance-normalized row-wise mirror
    matching cost (steadied by `xc_prior` from neighbouring bars when given, else the squad's
    horizontal midpoint), then refine `xc` as the median of matched pair midpoints and centre-member
    positions."""
    all_x = [p[1] for row in rows for p in row]
    if not all_x:
        return 0.0, []
    x_ref = xc_prior if xc_prior is not None else 0.5 * (min(all_x) + max(all_x))

    cands: set[float] = {round(xc_prior, 4)} if xc_prior is not None else set()
    for row in rows:
        for i in range(len(row)):
            cands.add(round(row[i][1], 4))
            for j in range(i + 1, len(row)):
                cands.add(round(0.5 * (row[i][1] + row[j][1]), 4))

    best_cost = float("inf")
    best_xc = x_ref
    best_match: list[tuple[list[tuple[int, int]], int | None, list[int]]] = []
    for xc in sorted(cands):
        tot = prior_weight * abs(xc - x_ref) / tol_x
        cur: list[tuple[list[tuple[int, int]], int | None, list[int]]] = []
        for row in rows:
            c, pairs, ctr, unp = _match_row_about_xc(row, xc, tol_x, tol_y, tol_cx, max_norm=max_norm)
            tot += c
            cur.append((pairs, ctr, unp))
        if tot < best_cost - 1e-6:
            best_cost = tot
            best_xc = xc
            best_match = cur

    mids: list[float] = []
    for row, (pairs, ctr, _) in zip(rows, best_match, strict=True):
        for i, j in pairs:
            mids.append(0.5 * (row[i][1] + row[j][1]))
        if ctr is not None:
            mids.append(row[ctr][1])
    xc_ref = float(np.median(mids)) if mids else best_xc
    final_match = [_match_row_about_xc(row, xc_ref, tol_x, tol_y, tol_cx, max_norm=max_norm)[1:] for row in rows]
    return xc_ref, final_match


def _blame_pair_member(
    row: list[tuple[int, float, float]],
    i_left: int,
    i_right: int,
    axis: str,
) -> tuple[int, int, bool]:
    """Given a failing mirrored pair `(row[i_left], row[i_right])`, identify which member deviates
    more from the row's own spacing (x) or depth line (y). Returns `(blamed_id, partner_id, ambiguous)`."""
    L, R = row[i_left], row[i_right]
    n = len(row)
    if axis == "x":
        if n <= 2:
            return L[0], R[0], True
        gaps = [row[k + 1][1] - row[k][1] for k in range(n - 1)]
        med_gap = float(np.median(gaps))

        def x_irregularity(idx: int) -> float:
            if 0 < idx < n - 1:
                expected = 0.5 * (row[idx - 1][1] + row[idx + 1][1])
                return abs(row[idx][1] - expected)
            adj = (row[1][1] - row[0][1]) if idx == 0 else (row[-1][1] - row[-2][1])
            return abs(adj - med_gap)

        err_l = x_irregularity(i_left)
        err_r = x_irregularity(i_right)
        if abs(err_l - err_r) < 0.08:
            return L[0], R[0], True
        return (L[0], R[0], False) if err_l > err_r else (R[0], L[0], False)

    # axis == "y": compare deviation from the row's median depth (excluding self when row has >= 3)
    if n <= 2:
        return L[0], R[0], True
    med_y = float(np.median([p[2] for p in row]))
    err_l = abs(L[2] - med_y)
    err_r = abs(R[2] - med_y)
    if abs(err_l - err_r) < 0.06:
        return L[0], R[0], True
    return (L[0], R[0], False) if err_l > err_r else (R[0], L[0], False)


def _direction_ko(axis: str, signed_offset: float) -> str:
    if axis == "x":
        return "왼쪽" if signed_offset < 0 else "오른쪽"
    return "앞쪽" if signed_offset < 0 else "뒤쪽"


def _direction_en(axis: str, signed_offset: float) -> str:
    if axis == "x":
        return "left" if signed_offset < 0 else "right"
    return "front" if signed_offset < 0 else "back"


def ground_contact_xy(
    sub_member_xy: np.ndarray,
    ok: np.ndarray,
    band_m: float = GROUND_BAND_FLOOR_M,
    min_frac: float = GROUND_MIN_FRAC,
) -> tuple[float, float]:
    """Estimate one member's floor `(x, y)` from ground-contact frames only.

    Because jumps and leg lifts raise the bounding-box bottom off the floor plane (pushing projected
    `y` farther back toward `+y`), ground-contact frames cluster near the 10th-percentile depth
    `y_base`. Retain all frames within `y_base + band_m` when at least `min_frac` of observed frames
    sit in that band; otherwise fall back to all frames (avoiding brief walk-in outliers before a
    dancer stands on a raised tier).
    """
    pts = sub_member_xy[ok]
    if len(pts) < 4:
        return float(np.median(pts[:, 0])), float(np.median(pts[:, 1]))
    y_base = float(np.percentile(pts[:, 1], 10))
    gc = pts[pts[:, 1] <= y_base + band_m]
    if len(gc) >= max(MIN_MEMBER_BAR_FRAMES, math.ceil(min_frac * len(pts))):
        return float(np.median(gc[:, 0])), float(np.median(gc[:, 1]))
    return float(np.median(pts[:, 0])), float(np.median(pts[:, 1]))


def _extract_bar_positions(
    fis: list[int],
    xy: np.ndarray,
    ground_band_m: float,
    exempt_ids: set[int] | None = None,
) -> tuple[list[tuple[int, float, float]], list[tuple[int, float, float]], list[int], float, bool]:
    """Extract ground-contact `(member_id, x, y)` per observed member (judged and all), missing non-exempt IDs, and bar drift."""
    M = xy.shape[1]
    skip = exempt_ids or set()
    f0, f1 = min(fis), max(fis) + 1
    sub = xy[f0:f1]
    all_pts: list[tuple[int, float, float]] = []
    judged_pts: list[tuple[int, float, float]] = []
    drifts: list[float] = []
    observed_ids: set[int] = set()
    for m in range(M):
        mid = m + 1
        ok = np.where(np.isfinite(sub[:, m, 0]))[0]
        if len(ok) >= MIN_MEMBER_BAR_FRAMES:
            observed_ids.add(mid)
            gx, gy = ground_contact_xy(sub[:, m], ok, band_m=ground_band_m)
            pt = (mid, gx, gy)
            all_pts.append(pt)
            if mid not in skip:
                judged_pts.append(pt)
                q = max(1, len(ok) // 4)
                drifts.append(float(np.linalg.norm(np.median(sub[ok[-q:], m], axis=0) - np.median(sub[ok[:q], m], axis=0))))
    missing = [m + 1 for m in range(M) if (m + 1) not in skip and (m + 1) not in observed_ids]
    med_drift = float(np.median(drifts)) if drifts else 0.0
    moving = med_drift >= MOVING_BAR_DRIFT_M
    return judged_pts, all_pts, missing, med_drift, moving


def _format_offender_ko(member: int, partner: int | None, ambiguous: bool, direction: str, dist_m: float) -> str:
    if ambiguous and partner is not None:
        return f"대형 대칭이 깨졌어요: {member}·{partner}번 쌍이 {direction}으로 {dist_m:.1f} m"
    return f"대형 대칭이 깨졌어요: {member}번이 {direction}으로 {dist_m:.1f} m"


def evaluate_bar(
    bar: int,
    fis: list[int],
    xy: np.ndarray,
    t: np.ndarray,
    noise: dict,
    gap_m: float = ROW_GAP_M,
    xc_prior: float | None = None,
    ground_band_m: float | None = None,
    exempt_ids: set[int] | None = None,
) -> dict:
    """Evaluate row-aware floor symmetry for a single 8-count bar.

    Role-exempt members (`exempt_ids`) are kept visible in `rows` (so the floor map still renders them)
    but excluded from centre-line fitting, symmetry pairs, coverage, missing counts, and offender blame.
    """
    f0, f1 = min(fis), max(fis) + 1
    band_m = ground_band_m if ground_band_m is not None else max(GROUND_BAND_FLOOR_M, SIGMA_MULT * noise["std_y_p50_m"])
    pts, all_pts, missing, med_drift, moving = _extract_bar_positions(
        fis, xy, ground_band_m=band_m, exempt_ids=exempt_ids
    )
    fi_mid = int(fis[len(fis) // 2])
    base = {
        "bar": int(bar),
        "t_start": round(float(t[f0]), 3),
        "t_end": round(float(t[min(f1 - 1, len(t) - 1)]), 3),
        "fi_mid": fi_mid,
        "n_observed": len(pts),
        "missing_members": missing,
        "median_drift_m": round(med_drift, 3),
        "moving": moving,
    }
    if len(pts) < MIN_BAR_MEMBERS:
        return {
            **base,
            "centre_x_m": None,
            "verdict": "insufficient_data",
            "is_symmetric_formation": False,
            "rows": [],
            "pairs": [],
            "centers": [],
            "unpaired": [],
            "worst_offender": None,
        }

    tol_x = noise["tol_x_m"]
    tol_y = noise["tol_y_m"]
    tol_cx = noise["tol_center_x_m"]

    rows = cluster_rows_by_depth(pts, gap_m=gap_m)
    all_rows = rows if not exempt_ids else cluster_rows_by_depth(all_pts, gap_m=gap_m)
    prior_w = CENTRE_PRIOR_MISS_W if (xc_prior is not None and missing) else CENTRE_PRIOR_W
    xc, match = fit_centre_line(
        rows,
        tol_x,
        tol_y,
        tol_cx,
        max_norm=PAIR_MATCH_MAX_NORM,
        xc_prior=xc_prior,
        prior_weight=prior_w,
    )

    rows_out: list[dict] = [
        {
            "row": ri,
            "y_median_m": round(float(np.median([p[2] for p in row])), 3),
            "members": [{"id": p[0], "x_m": round(p[1], 3), "y_m": round(p[2], 3)} for p in row],
        }
        for ri, row in enumerate(all_rows)
    ]
    pairs_out: list[dict] = []
    centers_out: list[dict] = []
    unpaired_raw: list[tuple[int, tuple[int, float, float]]] = []
    offenders: list[tuple[float, dict]] = []

    for ri, (row, (pairs, ctr, unp)) in enumerate(zip(rows, match, strict=True)):
        for i_l, i_r in pairs:
            L, R = row[i_l], row[i_r]
            dx = (L[1] - xc) + (R[1] - xc)
            dy = L[2] - R[2]
            holds_x = abs(dx) <= tol_x
            holds_y = abs(dy) <= tol_y
            holds = holds_x and holds_y
            pairs_out.append({
                "row": ri,
                "cross_row": False,
                "left": L[0],
                "right": R[0],
                "dx_m": round(dx, 3),
                "dy_m": round(dy, 3),
                "err_2d_m": round(math.hypot(dx, dy), 3),
                "holds": holds,
                "holds_x": holds_x,
                "holds_y": holds_y,
            })
            if not holds:
                rx = abs(dx) / tol_x
                ry = abs(dy) / tol_y
                axis = "x" if rx >= ry else "y"
                blamed, partner, amb = _blame_pair_member(row, i_l, i_r, axis)
                signed = dx if axis == "x" else (dy if blamed == L[0] else -dy)
                direction = _direction_ko(axis, signed)
                offenders.append((
                    max(rx, ry),
                    {
                        "kind": "pair",
                        "row": ri,
                        "member": blamed,
                        "partner": partner,
                        "blame_ambiguous": amb,
                        "axis": axis,
                        "offset_m": round(abs(signed), 3),
                        "direction": _direction_en(axis, signed),
                        "direction_ko": direction,
                        "dx_m": round(dx, 3),
                        "dy_m": round(dy, 3),
                        "message_ko": _format_offender_ko(blamed, partner, amb, direction, abs(signed)),
                    },
                ))
        if ctr is not None:
            C = row[ctr]
            dc = C[1] - xc
            holds_c = abs(dc) <= tol_cx
            centers_out.append({
                "row": ri,
                "member": C[0],
                "dx_m": round(dc, 3),
                "holds": holds_c,
            })
            if not holds_c:
                direction = _direction_ko("x", dc)
                offenders.append((
                    abs(dc) / tol_cx,
                    {
                        "kind": "center",
                        "row": ri,
                        "member": C[0],
                        "partner": None,
                        "blame_ambiguous": False,
                        "axis": "x",
                        "offset_m": round(abs(dc), 3),
                        "direction": _direction_en("x", dc),
                        "direction_ko": direction,
                        "dx_m": round(dc, 3),
                        "dy_m": 0.0,
                        "message_ko": _format_offender_ko(C[0], None, False, direction, abs(dc)),
                    },
                ))
        for ui in unp:
            unpaired_raw.append((ri, row[ui]))

    # Check if two unpaired members in adjacent rows actually mirror each other in x (e.g. one
    # member stepped > ROW_GAP_M behind their partner, splitting a 2-person row into two singletons).
    used_unp: set[int] = set()
    for a in range(len(unpaired_raw)):
        if a in used_unp:
            continue
        ra, pa = unpaired_raw[a]
        best_b: tuple[float, int] | None = None
        for b in range(a + 1, len(unpaired_raw)):
            if b in used_unp:
                continue
            rb, pb = unpaired_raw[b]
            if abs(ra - rb) != 1:
                continue
            if (pa[1] - xc) * (pb[1] - xc) > 0:
                continue
            dx = (pa[1] - xc) + (pb[1] - xc)
            dy = abs(pa[2] - pb[2])
            if abs(dx) <= tol_x and dy <= CROSS_ROW_MAX_DY_M:
                score = abs(dx) + dy
                if best_b is None or score < best_b[0]:
                    best_b = (score, b)
        if best_b is not None:
            b = best_b[1]
            rb, pb = unpaired_raw[b]
            used_unp.add(a)
            used_unp.add(b)
            L, R = (pa, pb) if pa[1] < pb[1] else (pb, pa)
            dx = (L[1] - xc) + (R[1] - xc)
            dy = L[2] - R[2]
            holds_x = abs(dx) <= tol_x
            holds_y = abs(dy) <= tol_y
            holds = holds_x and holds_y
            pairs_out.append({
                "row": min(ra, rb),
                "cross_row": True,
                "left": L[0],
                "right": R[0],
                "dx_m": round(dx, 3),
                "dy_m": round(dy, 3),
                "err_2d_m": round(math.hypot(dx, dy), 3),
                "holds": holds,
                "holds_x": holds_x,
                "holds_y": holds_y,
            })
            if not holds:
                # Blame whichever member stood alone in its row (the one that broke out of the shared row).
                l_row = ra if L[0] == pa[0] else rb
                r_row = rb if L[0] == pa[0] else ra
                if len(rows[l_row]) < len(rows[r_row]):
                    blamed, partner, amb = L[0], R[0], False
                elif len(rows[r_row]) < len(rows[l_row]):
                    blamed, partner, amb = R[0], L[0], False
                else:
                    blamed, partner, amb = L[0], R[0], True
                signed = dy if blamed == L[0] else -dy
                direction = _direction_ko("y", signed)
                offenders.append((
                    abs(dy) / tol_y,
                    {
                        "kind": "pair",
                        "row": min(ra, rb),
                        "member": blamed,
                        "partner": partner,
                        "blame_ambiguous": amb,
                        "axis": "y",
                        "offset_m": round(abs(signed), 3),
                        "direction": _direction_en("y", signed),
                        "direction_ko": direction,
                        "dx_m": round(dx, 3),
                        "dy_m": round(dy, 3),
                        "message_ko": _format_offender_ko(blamed, partner, amb, direction, abs(signed)),
                    },
                ))

    unpaired_out: list[dict] = []
    possible_missing = len(missing) > 0
    for idx_u, (ru, pu) in enumerate(unpaired_raw):
        if idx_u in used_unp:
            continue
        dx_c = pu[1] - xc
        unpaired_out.append({
            "row": ru,
            "member": pu[0],
            "x_m": round(pu[1], 3),
            "y_m": round(pu[2], 3),
            "dx_from_centre_m": round(dx_c, 3),
            "possible_missing_partner": possible_missing,
        })

    # Classify the bar's formation: symmetric, broken_symmetry, or asymmetric.
    # Unpaired dancers explained by an untracked squad member (n_observed < M) do not penalise coverage.
    explained_unp = min(len(unpaired_out), len(missing))
    unexplained_unp = len(unpaired_out) - explained_unp
    if unexplained_unp > 0:
        # At least `unexplained_unp` unpaired members cannot be blamed on missing detections;
        # report the furthest off-centre unpaired dancer as an offender candidate.
        worst_unp = max(unpaired_out, key=lambda u: abs(u["dx_from_centre_m"]))
        dx_c = worst_unp["dx_from_centre_m"]
        direction = _direction_ko("x", dx_c)
        offenders.append((
            abs(dx_c) / tol_x,
            {
                "kind": "unpaired",
                "row": worst_unp["row"],
                "member": worst_unp["member"],
                "partner": None,
                "blame_ambiguous": False,
                "axis": "unpaired",
                "offset_m": round(abs(dx_c), 3),
                "direction": _direction_en("x", dx_c),
                "direction_ko": direction,
                "dx_m": round(dx_c, 3),
                "dy_m": 0.0,
                "message_ko": f"대형 대칭이 깨졌어요: {worst_unp['member']}번이 짝 없이 {direction}으로 {abs(dx_c):.1f} m",
            },
        ))
    covered_members = 2 * len(pairs_out) + len(centers_out) + explained_unp
    coverage = covered_members / max(len(pts), 1)
    n_pairs = len(pairs_out)
    n_pairs_hold = sum(p["holds"] for p in pairs_out)
    n_centers_hold = sum(c["holds"] for c in centers_out)
    pair_hold_ratio = n_pairs_hold / n_pairs if n_pairs else 0.0

    if n_pairs == 0 or coverage < SYM_PAIR_COVERAGE_MIN or pair_hold_ratio < SYM_PAIR_HOLD_MIN:
        verdict = "asymmetric"
    elif n_pairs_hold == n_pairs and n_centers_hold == len(centers_out) and unexplained_unp == 0:
        verdict = "symmetric"
    else:
        verdict = "broken_symmetry"

    worst = max(offenders, key=lambda item: item[0])[1] if offenders else None
    return {
        **base,
        "centre_x_m": round(xc, 3),
        "verdict": verdict,
        "is_symmetric_formation": verdict in ("symmetric", "broken_symmetry"),
        "pair_hold_count": n_pairs_hold,
        "pair_total_count": n_pairs,
        "rows": rows_out,
        "pairs": pairs_out,
        "centers": centers_out,
        "unpaired": unpaired_out,
        "worst_offender": worst,
    }


def _steady_centre_priors(
    bars_map: dict[int, list[int]],
    xy: np.ndarray,
    noise: dict,
    gap_m: float,
    ground_band_m: float,
    radius: int = CENTRE_NEIGHBOUR_RADIUS,
    exempt_ids: set[int] | None = None,
) -> dict[int, float]:
    """Pass 1 raw centre lines -> per-bar `+-radius` neighbouring-bar median prior.

    Prefers full-squad, non-moving neighbours so consecutive bars with an untracked outer dancer
    cannot pull the prior sideways; falls back to any non-moving neighbour in the local window so
    handheld panning with persistent partial occlusion still tracks smoothly.
    """
    tol_x, tol_y, tol_cx = noise["tol_x_m"], noise["tol_y_m"], noise["tol_center_x_m"]
    raw_info: dict[int, tuple[float, bool, bool]] = {}
    for bar, fis in sorted(bars_map.items()):
        pts, _, missing, _, moving = _extract_bar_positions(
            fis, xy, ground_band_m=ground_band_m, exempt_ids=exempt_ids
        )
        if len(pts) < MIN_BAR_MEMBERS:
            continue
        rows = cluster_rows_by_depth(pts, gap_m=gap_m)
        xc_raw, _ = fit_centre_line(rows, tol_x, tol_y, tol_cx, max_norm=PAIR_MATCH_MAX_NORM)
        raw_info[bar] = (xc_raw, len(missing) == 0, moving)

    priors: dict[int, float] = {}
    for bar in sorted(bars_map):
        nbr_full = [
            info[0]
            for nb in range(bar - radius, bar + radius + 1)
            if nb != bar and (info := raw_info.get(nb)) is not None and info[1] and not info[2]
        ]
        if nbr_full:
            priors[bar] = float(np.median(nbr_full))
            continue
        nbr_any = [
            info[0]
            for nb in range(bar - radius, bar + radius + 1)
            if nb != bar and (info := raw_info.get(nb)) is not None and not info[2]
        ]
        if nbr_any:
            priors[bar] = float(np.median(nbr_any))
    return priors


def analyze_session(
    wid: str,
    S: dict,
    width: float,
    height: float,
    analysis_path: Path,
    gap_m: float = ROW_GAP_M,
    exclude_bars: set[int] | None = None,
    role_exempt: set[str] | None = None,
    *,
    k2: np.ndarray | None = None,
    member_legs: dict[str, list[dict]] | None = None,
    kneel_bars: set[int] | None = None,
) -> dict:
    """Run row-aware floor symmetry analysis on an already-loaded posebench session."""
    H, floor_meta = load_floor_homography(analysis_path)
    exempt = set(role_exempt) if role_exempt is not None else load_role_exempt(wid)
    exempt_ids = {int(x) for x in exempt if x.isdigit()}

    xy = project_members_to_floor(S, H, width, height)
    bars_map = bars_from_session(S, exclude_bars=exclude_bars)
    noise = estimate_standing_noise(xy, bars_map, exempt_ids=exempt_ids)
    ground_band_m = max(GROUND_BAND_FLOOR_M, SIGMA_MULT * noise["std_y_p50_m"])
    priors = _steady_centre_priors(
        bars_map, xy, noise, gap_m=gap_m, ground_band_m=ground_band_m, exempt_ids=exempt_ids
    )

    if kneel_bars is not None:
        raw_kneel = set(kneel_bars)
    elif member_legs is not None:
        raw_kneel = kneel_bars_from_member_legs(member_legs, role_exempt=exempt, exclude_bars=exclude_bars)
    else:
        raw_kneel = _load_cached_kneel_bars(wid, role_exempt=exempt, exclude_bars=exclude_bars)
    active_kneel_bars = raw_kneel & set(bars_map.keys())
    xy_kneel: np.ndarray | None = None
    if active_kneel_bars:
        k2_use = k2 if k2 is not None else _load_session_k2(S)
        if k2_use is not None:
            xy_kneel = project_kneel_floor_points(S, H, width, height, k2_use, bars_map, active_kneel_bars, xy)
        else:
            active_kneel_bars = set()

    # Non-kneel bars receive the untouched `xy`, `noise`, `ground_band_m`, and `priors` (bit-identical).
    bar_reports = [
        evaluate_bar(
            bar,
            fis,
            xy_kneel if (xy_kneel is not None and bar in active_kneel_bars) else xy,
            S["t"],
            noise,
            gap_m=gap_m,
            xc_prior=priors.get(bar),
            ground_band_m=ground_band_m,
            exempt_ids=exempt_ids,
        )
        for bar, fis in sorted(bars_map.items())
    ]

    evaluated = [b for b in bar_reports if b["verdict"] != "insufficient_data"]
    n_sym = sum(b["verdict"] == "symmetric" for b in evaluated)
    n_brk = sum(b["verdict"] == "broken_symmetry" for b in evaluated)
    n_asym = sum(b["verdict"] == "asymmetric" for b in evaluated)
    n_mov = sum(b["moving"] for b in evaluated)
    p_hold = sum(b.get("pair_hold_count", 0) for b in evaluated)
    p_tot = sum(b.get("pair_total_count", 0) for b in evaluated)
    row_counts: dict[str, int] = {}
    for b in evaluated:
        k = str(len(b["rows"]))
        row_counts[k] = row_counts.get(k, 0) + 1

    return {
        "schema": SCHEMA,
        "window": wid,
        "members": S["M"],
        "fps": float(S["fps"]),
        "row_gap_m": gap_m,
        "ground_band_m": round(ground_band_m, 3),
        "floor_method": floor_meta.get("method"),
        "noise": noise,
        "summary": {
            "bars_evaluated": len(evaluated),
            "symmetric": n_sym,
            "broken_symmetry": n_brk,
            "asymmetric": n_asym,
            "transition_bars": n_mov,
            "kneel_bars": sorted(active_kneel_bars),
            "pairs_hold": p_hold,
            "pairs_total": p_tot,
            "pair_hold_rate": round(p_hold / max(p_tot, 1), 3),
            "row_count_distribution": dict(sorted(row_counts.items(), key=lambda kv: int(kv[0]))),
        },
        "bars": bar_reports,
    }


def bar_symmetry_slots(report: dict) -> dict[int, tuple[set[str], list[tuple[str, str]]]]:
    """Extract per-bar `(centers, pairs)` as canonical string member IDs from an `analyze_session` report.

    Used so leg level-part detection (`leg_eval.apply_level_parts`) shares the exact same per-bar
    non-exempt mirror pairs and centres as floor formation symmetry.
    """
    out: dict[int, tuple[set[str], list[tuple[str, str]]]] = {}
    for b in report.get("bars", []):
        if b.get("verdict") == "insufficient_data":
            continue
        centers = {str(c["member"]) for c in b.get("centers", [])}
        pairs = [(str(p["left"]), str(p["right"])) for p in b.get("pairs", [])]
        out[int(b["bar"])] = (centers, pairs)
    return out


def load_bar_symmetry_slots(
    wid: str,
    S: dict,
    width: float,
    height: float,
    *,
    exclude_bars: set[int] | None = None,
    role_exempt: set[str] | None = None,
    k2: np.ndarray | None = None,
    member_legs: dict[str, list[dict]] | None = None,
) -> dict[int, tuple[set[str], list[tuple[str, str]]]] | None:
    """Compute per-bar formation `(centers, pairs)` when `analysis.json` with a floor homography exists."""
    vid = video_id_from_window(wid)
    analysis_path = media_root() / "library" / vid / "analysis.json"
    if not analysis_path.exists():
        return None
    try:
        report = analyze_session(
            wid,
            S,
            width,
            height,
            analysis_path,
            exclude_bars=exclude_bars,
            role_exempt=role_exempt,
            k2=k2,
            member_legs=member_legs,
        )
    except ValueError:
        return None
    return bar_symmetry_slots(report) or None


def analyze_window(wid: str, analysis_path: Path | None = None, gap_m: float = ROW_GAP_M) -> dict:
    """Run row-aware floor symmetry analysis across every 8-count bar of a posebench window."""
    row = source_row(wid)
    audio_path = str(media_root() / row["audio"].replace("\\", "/"))
    S = load_session(wid, row["model"], audio_path, row["members"])
    S["model"] = row["model"]
    tr = json.loads((S["d"] / "tracks.json").read_text(encoding="utf-8"))
    width, height = float(tr["size"][0]), float(tr["size"][1])

    if analysis_path is None:
        vid = video_id_from_window(wid)
        analysis_path = media_root() / "library" / vid / "analysis.json"
    return analyze_session(wid, S, width, height, analysis_path, gap_m=gap_m)


def main() -> None:
    ap = argparse.ArgumentParser(description="Row-aware floor formation symmetry check per 8-count bar.")
    ap.add_argument("wid", help="posebench window id")
    ap.add_argument("--analysis", type=Path, default=None, help="path to library analysis.json with floor homography")
    ap.add_argument("--out", type=Path, default=None, help="output JSON path (default: posebench/<wid>/formation_symmetry.json)")
    ap.add_argument("--gap", type=float, default=ROW_GAP_M, help=f"1D depth clustering gap in meters (default {ROW_GAP_M})")
    args = ap.parse_args()

    res = analyze_window(args.wid, analysis_path=args.analysis, gap_m=args.gap)
    out_path = args.out or (media_root() / "posebench" / args.wid / "formation_symmetry.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")

    sm = res["summary"]
    ns = res["noise"]
    print(
        f"{args.wid}: M={res['members']}, bars={sm['bars_evaluated']} "
        f"(sym={sm['symmetric']}, broken={sm['broken_symmetry']}, asym={sm['asymmetric']}, moving={sm['transition_bars']}), "
        f"pairs={sm['pairs_hold']}/{sm['pairs_total']} ({sm['pair_hold_rate']:.1%}), "
        f"rows={sm['row_count_distribution']}"
    )
    print(
        f"  standing spread (n={ns['standing_member_bars']}): std_x p50={ns['std_x_p50_m']:.3f}m, "
        f"std_y p50={ns['std_y_p50_m']:.3f}m -> tol_x={ns['tol_x_m']:.2f}m, tol_y={ns['tol_y_m']:.2f}m, "
        f"tol_center_x={ns['tol_center_x_m']:.2f}m"
    )
    for b in res["bars"]:
        if b["verdict"] == "insufficient_data":
            continue
        p_txt = " ".join(
            f"r{p['row']}{'*' if p['cross_row'] else ''}:{p['left']}-{p['right']}({'OK' if p['holds'] else 'OFF'} {p['dx_m']:+.2f},{p['dy_m']:+.2f})"
            for p in b["pairs"]
        )
        w = b["worst_offender"]
        w_txt = f" | worst: {w['message_ko']}" if w and b["verdict"] == "broken_symmetry" else ""
        mov = " [mov]" if b["moving"] else ""
        print(f"  bar {b['bar']:2d} [{b['verdict']:15s}{mov}] rows={len(b['rows'])} n={b['n_observed']:2d}: {p_txt}{w_txt}")
    print("->", out_path)


if __name__ == "__main__":
    main()
