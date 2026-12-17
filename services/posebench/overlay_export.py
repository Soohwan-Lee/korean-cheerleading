"""Export per-frame 2D pose overlays and real photo count-sheet crops for the studio web app.

From the exact same stitched members and numbering as `sheet_export.py`, writes under
`$KC_MEDIA_ROOT/library/<video_id>/`:
  - `overlay.json` (kc-overlay-v1 header) + `overlay.bin` (little-endian int16,
    frames x members x 19 joints x 2, normalised to 0..30000, -1 for missing/occluded)
  - `crops.json` (kc-crops-v1 manifest) + `crops/bar-<n>.jpg` (3:5 120x200 px per-member
    head-to-feet photo sprites, rows = sheet member order, columns = counts 1..8)

usage: uv run python overlay_export.py <window_id> [--ref N]
"""

from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np

from cheer_canon import CANON_VERSION
from clips import load_role_exempt, media_root
from notation import source_row
from pilot_eval import load_session
from sheet_export import export_sheet
from track_split import stitch_member_array

OVERLAY_SCHEMA = "kc-overlay-v1"
CROPS_SCHEMA = "kc-crops-v1"
COORD_SCALE = 30000
MISSING_VAL = -1
MAX_INTERP_GAP = 2
EDGE_TOL = 0.05  # allow slight edge grazing (-5%..+105%) before treating a joint as off-frame

CELL_W = 120
CELL_H = 200
CELL_ASPECT = CELL_W / CELL_H  # 3:5 = 0.6
COLS = 8
EMPTY_BGR = (19, 17, 17)  # #111113 neutral dark cell background
JPEG_QUALITY = 88

# 19 overlay joints: nose, shoulders, elbows, wrists, middle fingertips, hips, knees, ankles, heels, big toes
OVERLAY_JOINTS = (
    "nose",
    "l_shoulder",
    "r_shoulder",
    "l_elbow",
    "r_elbow",
    "l_wrist",
    "r_wrist",
    "l_middle_tip",
    "r_middle_tip",
    "l_hip",
    "r_hip",
    "l_knee",
    "r_knee",
    "l_ankle",
    "r_ankle",
    "l_heel",
    "r_heel",
    "l_big_toe",
    "r_big_toe",
)
# First 15 joints map directly from KC_POINTS (25-point layout in run_pose.py)
KC_15_IDX = (0, 5, 6, 7, 8, 9, 10, 19, 23, 11, 12, 13, 14, 15, 16)
# Foot joints in MHR70 keypoint order: left_heel=17, right_heel=20, left_big_toe=15, right_big_toe=18
MHR70_FOOT_IDX = (17, 20, 15, 18)
# Fallback MHR 127-joint skeleton indices if mhr_model.pt is unavailable: l_subtalar, r_subtalar, l_ball, r_ball
MHR127_FOOT_FALLBACK = (6, 22, 8, 24)
# Parent body joint index in KC_POINTS (0..16) for occlusion propagation on each of the 19 overlay joints
OCC_SRC_IDX = (0, 5, 6, 7, 8, 9, 10, 9, 10, 11, 12, 13, 14, 15, 16, 15, 16, 15, 16)

_MHR_CACHE: dict[str, object] = {}


def video_id_from_wid(wid: str) -> str:
    return re.sub(r"_\d+-\d+(?:_f\d+(?:\.\d+)?)?$", "", wid)


def raw_model_name(model: str) -> str:
    return model.removesuffix("+stab")


def _load_mhr_foot_projector():
    """Lazily load cached SAM 3D Body MHR TorchScript model and foot keypoint_mapping rows."""
    if "ready" in _MHR_CACHE:
        return _MHR_CACHE["mhr"], _MHR_CACHE["km_nz"], _MHR_CACHE["nz_cols"], _MHR_CACHE["device"]
    import torch
    from huggingface_hub import hf_hub_download

    mhr_path = hf_hub_download("facebook/sam-3d-body-dinov3", "assets/mhr_model.pt", local_files_only=True)
    ckpt_path = hf_hub_download("facebook/sam-3d-body-dinov3", "model.ckpt", local_files_only=True)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    mhr = torch.jit.load(mhr_path, map_location=device)
    sd = torch.load(ckpt_path, map_location="cpu", weights_only=False)
    sd = sd.get("state_dict", sd)
    km = next(v for k, v in sd.items() if "keypoint_mapping" in k)
    km_foot = km[list(MHR70_FOOT_IDX)]  # (4, 18439 + 127)
    nz_cols = torch.nonzero((km_foot.abs() > 1e-8).any(dim=0)).squeeze(-1)
    km_nz = km_foot[:, nz_cols].to(device=device, dtype=torch.float32)
    nz_cols = nz_cols.to(device=device)
    _MHR_CACHE.update({"ready": True, "mhr": mhr, "km_nz": km_nz, "nz_cols": nz_cols, "device": device})
    return mhr, km_nz, nz_cols, device


def _project_points_3d(pts3d: np.ndarray, cam_t: np.ndarray, width: float, height: float) -> np.ndarray:
    """Project camera-frame 3D points `(..., J, 3)` with translation `(..., 3)` using SAM 3D Body intrinsics."""
    focal = float((width**2 + height**2) ** 0.5)
    p3 = pts3d + cam_t[..., None, :]
    z = p3[..., 2]
    ok = np.isfinite(p3).all(axis=-1) & (z > 1e-4)
    out = np.full(pts3d.shape[:-1] + (2,), np.nan, np.float32)
    out[..., 0] = np.where(ok, focal * p3[..., 0] / np.where(ok, z, 1.0) + width / 2.0, np.nan)
    out[..., 1] = np.where(ok, focal * p3[..., 1] / np.where(ok, z, 1.0) + height / 2.0, np.nan)
    return out


def _stitch_3d(arr: np.ndarray, member_pieces: list) -> np.ndarray:
    """Stitch a 3D `(F, T, D)` per-track array into `(F, M, D)` using `stitch_member_array`."""
    return stitch_member_array(arr[:, :, None, :], member_pieces)[:, :, 0, :]


def compute_foot_2d(
    z_raw: np.lib.npyio.NpzFile,
    member_pieces: list,
    width: int,
    height: int,
    batch_size: int = 1024,
) -> np.ndarray:
    """Compute stitched 2D foot keypoints `(F, M, 4, 2)` for `(l_heel, r_heel, l_big_toe, r_big_toe)`."""
    n_frames = z_raw["kp"].shape[0]
    n_members = len(member_pieces)
    if "mhr_pred_cam_t" not in z_raw.files:
        return np.full((n_frames, n_members, 4, 2), np.nan, np.float32)

    cam_t = _stitch_3d(z_raw["mhr_pred_cam_t"], member_pieces)
    has_params = all(k in z_raw.files for k in ("mhr_mhr_model_params", "mhr_shape_params", "mhr_expr_params"))
    if has_params:
        try:
            import torch

            mhr, km_nz, nz_cols, device = _load_mhr_foot_projector()
            mp = _stitch_3d(z_raw["mhr_mhr_model_params"], member_pieces)
            sp = _stitch_3d(z_raw["mhr_shape_params"], member_pieces)
            ep = _stitch_3d(z_raw["mhr_expr_params"], member_pieces)
            valid_mask = np.isfinite(mp[..., 0]) & np.isfinite(cam_t[..., 0])
            idx = np.argwhere(valid_mask)
            foot3d = np.full((n_frames, n_members, 4, 3), np.nan, np.float32)
            with torch.no_grad():
                for start in range(0, len(idx), batch_size):
                    sl = idx[start : start + batch_size]
                    fi_b, m_b = sl[:, 0], sl[:, 1]
                    t_mp = torch.from_numpy(mp[fi_b, m_b]).to(device=device, dtype=torch.float32)
                    t_sp = torch.from_numpy(sp[fi_b, m_b]).to(device=device, dtype=torch.float32)
                    t_ep = torch.from_numpy(ep[fi_b, m_b]).to(device=device, dtype=torch.float32)
                    verts, skel = mhr(t_sp, t_mp, t_ep)
                    vj = torch.cat([verts / 100.0, skel[:, :, :3] / 100.0], dim=1)
                    pts = torch.einsum("kj,bjd->bkd", km_nz, vj[:, nz_cols])
                    pts[..., 1] *= -1.0
                    pts[..., 2] *= -1.0
                    foot3d[fi_b, m_b] = pts.cpu().numpy()
            return _project_points_3d(foot3d, cam_t, float(width), float(height))
        except (ImportError, OSError, RuntimeError, StopIteration, ValueError) as exc:
            print(f"  warning: MHR foot vertex projection unavailable ({exc}); falling back to MHR skeleton joints")

    if "mhr_pred_joint_coords" in z_raw.files:
        jc = stitch_member_array(z_raw["mhr_pred_joint_coords"], member_pieces)
        foot3d = jc[:, :, list(MHR127_FOOT_FALLBACK), :]
        return _project_points_3d(foot3d, cam_t, float(width), float(height))
    return np.full((n_frames, n_members, 4, 2), np.nan, np.float32)


def build_raw_overlay_2d(S: dict, model: str, width: int, height: int) -> tuple[np.ndarray, str]:
    """Return unmasked per-frame stitched 2D keypoints `(F, M, 19, 2)` in pixels and source name."""
    raw_name = raw_model_name(model)
    raw_path = S["d"] / f"pose_{raw_name}.npz"
    if not raw_path.exists():
        raw_name = model
        raw_path = S["d"] / f"pose_{raw_name}.npz"
    z_raw = np.load(raw_path)
    kp25 = stitch_member_array(z_raw["kp"], S["member_pieces"])  # (F, M, 25, 3)
    body15 = kp25[:, :, list(KC_15_IDX), :2].copy()
    score15 = kp25[:, :, list(KC_15_IDX), 2]
    body15[score15 <= 0] = np.nan
    foot4 = compute_foot_2d(z_raw, S["member_pieces"], width, height)  # (F, M, 4, 2)
    xy = np.concatenate([body15, foot4], axis=2).astype(np.float32)  # (F, M, 19, 2)
    return xy, raw_name


def build_hidden_mask(S: dict) -> np.ndarray:
    """Map `load_session` occlusion flags `(F, M, 25)` to our 19 overlay joints `(F, M, 19)`."""
    h25 = S["hidden"]  # (F, M, 25)
    occ = S["occluded"]  # (F, M)
    h19 = np.zeros((h25.shape[0], h25.shape[1], len(OVERLAY_JOINTS)), dtype=bool)
    for j, src in enumerate(OCC_SRC_IDX):
        h19[:, :, j] = h25[:, :, src] | occ
    # also honour any explicit occlusion on middle-tip indices 19/23
    h19[:, :, 7] |= h25[:, :, 19]
    h19[:, :, 8] |= h25[:, :, 23]
    return h19


def interpolate_short_gaps(xy: np.ndarray, hidden: np.ndarray, max_gap: int = MAX_INTERP_GAP) -> np.ndarray:
    """Apply occlusion mask and linearly fill non-occluded missing runs of length <= `max_gap`."""
    out = xy.copy()
    out[hidden] = np.nan
    n_frames, n_members, n_joints, _ = out.shape
    for m in range(n_members):
        for j in range(n_joints):
            valid = np.isfinite(out[:, m, j, 0]) & np.isfinite(out[:, m, j, 1])
            i = 0
            while i < n_frames:
                if valid[i]:
                    i += 1
                    continue
                k = i
                while k < n_frames and not valid[k]:
                    k += 1
                gap = k - i
                if 0 < i and k < n_frames and gap <= max_gap and not hidden[i:k, m, j].any():
                    p0 = out[i - 1, m, j]
                    p1 = out[k, m, j]
                    for step in range(1, gap + 1):
                        alpha = step / (gap + 1)
                        out[i + step - 1, m, j] = p0 + alpha * (p1 - p0)
                i = k
    return out


def encode_overlay_int16(xy: np.ndarray, width: int, height: int) -> np.ndarray:
    """Quantise `(F, M, J, 2)` pixel coordinates to little-endian int16 in `0..30000`, `-1` for missing."""
    nx = xy[..., 0] / float(width)
    ny = xy[..., 1] / float(height)
    ok = (
        np.isfinite(nx)
        & np.isfinite(ny)
        & (nx >= -EDGE_TOL)
        & (nx <= 1.0 + EDGE_TOL)
        & (ny >= -EDGE_TOL)
        & (ny <= 1.0 + EDGE_TOL)
    )
    qx = np.where(ok, np.rint(np.clip(nx, 0.0, 1.0) * COORD_SCALE), MISSING_VAL)
    qy = np.where(ok, np.rint(np.clip(ny, 0.0, 1.0) * COORD_SCALE), MISSING_VAL)
    return np.stack([qx, qy], axis=-1).astype("<i2")


def _member_box_at(S: dict, m_idx: int, fi: int) -> list[float] | None:
    """Member's own detection box `[x1, y1, x2, y2]` at frame `fi`, if present."""
    boxes = S["boxes"]
    tids = S["tids"]
    for col, frames in S["member_pieces"][m_idx]:
        if fi in frames:
            rec = boxes[tids[col]].get(fi)
            if rec is not None:
                return [float(rec[0]), float(rec[1]), float(rec[2]), float(rec[3])]
    return None


def compute_crop_rect(
    kp_xy: np.ndarray,
    det_box: list[float] | None,
    width: int,
    height: int,
) -> tuple[int, int, int, int] | None:
    """Head-to-feet 3:5 crop rectangle `(x0, y0, x1, y1)` in pixels (may extend slightly past image edges)."""
    valid = np.isfinite(kp_xy[:, 0]) & np.isfinite(kp_xy[:, 1])
    if not valid.any() and det_box is None:
        return None
    if valid.any():
        pts = kp_xy[valid]
        x0, y0 = float(pts[:, 0].min()), float(pts[:, 1].min())
        x1, y1 = float(pts[:, 0].max()), float(pts[:, 1].max())
        # Ensure headroom above nose when arms are down
        if np.isfinite(kp_xy[0, 1]):
            span_y = max(y1 - y0, 20.0)
            y0 = min(y0, float(kp_xy[0, 1]) - 0.13 * span_y)
        if det_box is not None:
            bx0, by0, bx1, by1 = det_box
            # Include head crown / shoes / costume from detector box if consistent with keypoints
            k_span = max(y1 - y0, x1 - x0, 20.0)
            if (by1 - by0) < 2.2 * k_span and (bx1 - bx0) < 2.5 * k_span:
                y0 = min(y0, by0)
                y1 = max(y1, by1)
                x0 = min(x0, bx0)
                x1 = max(x1, bx1)
    else:
        assert det_box is not None
        x0, y0, x1, y1 = det_box

    span_x = max(x1 - x0, 12.0)
    span_y = max(y1 - y0, 20.0)
    x0 -= 0.08 * span_x
    x1 += 0.08 * span_x
    y0 -= 0.06 * span_y
    y1 += 0.06 * span_y

    cx = 0.5 * (x0 + x1)
    cy = 0.5 * (y0 + y1)
    bw = x1 - x0
    bh = y1 - y0
    if bw / bh < CELL_ASPECT:
        bw = bh * CELL_ASPECT
    else:
        bh = bw / CELL_ASPECT

    # Clamp extreme boxes to frame scale
    max_h = float(max(height, int(width / CELL_ASPECT))) * 1.1
    if bh > max_h:
        bh = max_h
        bw = bh * CELL_ASPECT

    ix0 = round(cx - 0.5 * bw)
    iy0 = round(cy - 0.5 * bh)
    ix1 = max(ix0 + 1, round(cx + 0.5 * bw))
    iy1 = max(iy0 + 1, round(cy + 0.5 * bh))
    return ix0, iy0, ix1, iy1


def extract_crop(img: np.ndarray, rect: tuple[int, int, int, int]) -> np.ndarray:
    """Slice `rect = (x0, y0, x1, y1)` from `img` with dark border padding and resize to `(CELL_W, CELL_H)`."""
    h, w = img.shape[:2]
    x0, y0, x1, y1 = rect
    cw, ch = x1 - x0, y1 - y0
    pad_l = max(0, -x0)
    pad_t = max(0, -y0)
    pad_r = max(0, x1 - w)
    pad_b = max(0, y1 - h)
    sx0, sy0 = max(0, x0), max(0, y0)
    sx1, sy1 = min(w, x1), min(h, y1)
    if sx1 <= sx0 or sy1 <= sy0:
        return np.full((CELL_H, CELL_W, 3), EMPTY_BGR, dtype=np.uint8)
    patch = img[sy0:sy1, sx0:sx1]
    if pad_l or pad_t or pad_r or pad_b:
        patch = cv2.copyMakeBorder(patch, pad_t, pad_b, pad_l, pad_r, cv2.BORDER_CONSTANT, value=EMPTY_BGR)
    interp = cv2.INTER_AREA if (cw > CELL_W or ch > CELL_H) else cv2.INTER_CUBIC
    return cv2.resize(patch, (CELL_W, CELL_H), interpolation=interp)


def sheet_member_ids(sheet: dict) -> list[str]:
    """Extract canonical string member IDs from `sheet['members']` (strings or `{id, roleExempt}` dicts)."""
    return [m["id"] if isinstance(m, dict) else str(m) for m in sheet["members"]]


def sheet_role_exempt(sheet: dict) -> set[str]:
    """Extract role-exempt member IDs from `sheet['members']` (or optional top-level `roleExempt`)."""
    out = {m["id"] for m in sheet.get("members", []) if isinstance(m, dict) and m.get("roleExempt") is True}
    if isinstance(sheet.get("roleExempt"), list):
        out.update(str(m) for m in sheet["roleExempt"])
    return out


def load_or_build_sheet(wid: str, out_dir: Path, ref_override: int | None) -> dict:
    """Load existing `sheet.json` if it matches `wid`, `CANON_VERSION`, and `roles.json`, else rebuild and rewrite it."""
    sheet_path = out_dir / "sheet.json"
    if sheet_path.exists() and ref_override is None:
        doc = json.loads(sheet_path.read_text(encoding="utf-8"))
        if (
            doc.get("window") == wid
            and doc.get("canonVersion") == CANON_VERSION
            and sheet_role_exempt(doc) == load_role_exempt(wid)
        ):
            return doc
    sheet, _, _, _ = export_sheet(wid, ref_override)
    out_dir.mkdir(parents=True, exist_ok=True)
    sheet_path.write_text(json.dumps(sheet, ensure_ascii=False), encoding="utf-8")
    return sheet


def resolve_count_frames(sheet: dict, n_frames: int, fps: float, t0: float) -> list[int]:
    """Return 0-based overlay frame index `fi` for each entry in `sheet['counts']`.

    Uses the exact same calibrated `(fps, t0)` frame-time mapping as `overlay.json`
    (`kc-overlay-v1`) so photo crops align with the video frame and pose overlay at `c['t']`.
    """
    if n_frames <= 0:
        return []
    return [int(np.clip(np.floor((float(c["t"]) - t0) * fps + 0.5), 0, n_frames - 1)) for c in sheet["counts"]]


def export_crops(
    wid: str,
    sheet: dict,
    S: dict,
    xy_raw: np.ndarray,
    xy_clean: np.ndarray,
    width: int,
    height: int,
    fps: float,
    t0: float,
    out_dir: Path,
) -> dict:
    """Render one JPEG sprite per 8-count (`crops/bar-<n>.jpg`) and write `crops.json`."""
    rows: list[str] = sheet_member_ids(sheet)
    count_fis = resolve_count_frames(sheet, len(S["t"]), fps, t0)

    # Group counts by bar number
    bar_counts: dict[int, dict[int, tuple[int, float]]] = defaultdict(dict)
    for idx, c in enumerate(sheet["counts"]):
        bar = int(c["bar"])
        cnt = int(c["count"])
        if 1 <= cnt <= COLS:
            bar_counts[bar][cnt - 1] = (count_fis[idx], float(c["t"]))

    crops_dir = out_dir / "crops"
    crops_dir.mkdir(parents=True, exist_ok=True)
    written_files: set[str] = set()
    frame_cache: dict[int, np.ndarray | None] = {}

    def read_frame(fi: int) -> np.ndarray | None:
        if fi not in frame_cache:
            frame_cache[fi] = cv2.imread(str(S["d"] / "frames" / f"{fi:06d}.jpg"))
        return frame_cache[fi]

    bars_manifest: dict[str, dict] = {}
    for bar in sorted(bar_counts):
        col_map = bar_counts[bar]
        sprite = np.full((len(rows) * CELL_H, COLS * CELL_W, 3), EMPTY_BGR, dtype=np.uint8)
        frames_out: list[int | None] = [None] * COLS
        times_out: list[float | None] = [None] * COLS
        empty_cells: list[list[int]] = []

        # Read only the frames needed for this bar, then drop them from cache to keep memory bounded
        bar_fis = {fi for fi, _ in col_map.values()}
        for col in range(COLS):
            entry = col_map.get(col)
            if entry is not None:
                frames_out[col] = entry[0]
                times_out[col] = round(entry[1], 3)

        for r_idx, m_id in enumerate(rows):
            m_idx = int(m_id) - 1 if m_id.isdigit() else -1
            for col in range(COLS):
                entry = col_map.get(col)
                if entry is None or not (0 <= m_idx < S["M"]):
                    empty_cells.append([r_idx, col])
                    continue
                fi = entry[0]
                img = read_frame(fi)
                if img is None:
                    empty_cells.append([r_idx, col])
                    continue
                # Prefer raw per-frame keypoints (unmasked so even partially behind dancers still show),
                # falling back to short-gap filled keypoints or own detector box.
                kp_f = xy_raw[fi, m_idx]
                if not np.isfinite(kp_f[:, 0]).any():
                    kp_f = xy_clean[fi, m_idx]
                det_box = _member_box_at(S, m_idx, fi)
                rect = compute_crop_rect(kp_f, det_box, width, height)
                if rect is None:
                    empty_cells.append([r_idx, col])
                    continue
                crop = extract_crop(img, rect)
                y0 = r_idx * CELL_H
                x0 = col * CELL_W
                sprite[y0 : y0 + CELL_H, x0 : x0 + CELL_W] = crop

        for fi in bar_fis:
            frame_cache.pop(fi, None)

        fname = f"bar-{bar}.jpg"
        cv2.imwrite(str(crops_dir / fname), sprite, [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY])
        written_files.add(fname)
        bars_manifest[str(bar)] = {
            "file": fname,
            "frames": frames_out,
            "times": times_out,
            "empty": empty_cells,
        }

    # Remove stale sprites from any older window export of this clip
    for old in crops_dir.glob("bar-*.jpg"):
        if old.name not in written_files:
            old.unlink()

    manifest = {
        "schema": CROPS_SCHEMA,
        "window": wid,
        "cell": {"width": CELL_W, "height": CELL_H},
        "cols": COLS,
        "rows": rows,
        "refMember": sheet.get("refMember"),
        "bars": bars_manifest,
    }
    (out_dir / "crops.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    return manifest


def _find_source_video(video_id: str) -> Path | None:
    """Locate the full source video under `library/<video_id>/` or `corpus/`."""
    lib_dir = media_root() / "library" / video_id
    for name in ("video.mp4", "video.mov", "video.webm", "video.mkv", "video.m4v"):
        p = lib_dir / name
        if p.exists():
            return p
    corpus_dir = media_root() / "corpus"
    for ext in (".mp4", ".mov", ".webm", ".mkv", ".m4v"):
        p = corpus_dir / f"{video_id}{ext}"
        if p.exists():
            return p
    return None


def _match_frame_time(cap: cv2.VideoCapture, target_img: np.ndarray, approx_t: float, window_s: float = 0.5) -> float | None:
    """Find the timestamp (seconds) in `cap` whose decoded frame best matches `target_img` near `approx_t`."""
    src_fps = cap.get(cv2.CAP_PROP_FPS)
    if src_fps <= 0:
        return None
    cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, (approx_t - window_s) * 1000.0))
    best_t: float | None = None
    best_err = float("inf")
    n_steps = max(10, round(src_fps * (2.0 * window_s + 0.1)))
    for _ in range(n_steps):
        ok, frame = cap.read()
        if not ok:
            break
        if frame.shape != target_img.shape:
            continue
        vt = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
        err = float(np.mean(np.abs(frame.astype(np.float32) - target_img.astype(np.float32))))
        if err < best_err:
            best_err = err
            best_t = vt
    return best_t if best_err < 3.0 else None


def calibrate_video_timing(
    video_id: str,
    frames_dir: Path,
    nominal_fps: float,
    nominal_t0: float,
    n_frames: int,
) -> tuple[int | float, float]:
    """Correct `fps` and `t0` when `prep.sample_frames` ran at `nominal_fps > src_fps` (e.g. 30 on 29.97fps).

    When `src_fps < nominal_fps`, `prep.sample_frames` emits every source frame 1-for-1 at `src_fps`,
    which causes linear drift (~1 ms/s for 29.97 vs 30) if played back at `nominal_fps`.
    """
    fps_out: int | float = int(nominal_fps) if nominal_fps.is_integer() else nominal_fps
    t0_out = round(nominal_t0, 4)
    vpath = _find_source_video(video_id)
    if vpath is None or n_frames < 2:
        return fps_out, t0_out
    cap = cv2.VideoCapture(str(vpath))
    try:
        src_fps = float(cap.get(cv2.CAP_PROP_FPS))
        if not (0.0 < src_fps < nominal_fps - 1e-4):
            return fps_out, t0_out
        img0 = cv2.imread(str(frames_dir / "000000.jpg"))
        if img0 is None:
            return fps_out, t0_out
        t0_fit = _match_frame_time(cap, img0, nominal_t0, window_s=0.4)
        if t0_fit is None:
            return fps_out, t0_out
        # Verify on a late frame that `t0_fit + fi / src_fps` matches the source video
        fi_late = int(n_frames * 0.9)
        img_late = cv2.imread(str(frames_dir / f"{fi_late:06d}.jpg"))
        if img_late is not None:
            t_pred = t0_fit + fi_late / src_fps
            t_late = _match_frame_time(cap, img_late, t_pred, window_s=0.4)
            if t_late is None or abs(t_late - t_pred) > 0.05:
                return fps_out, t0_out
        return round(src_fps, 6), round(t0_fit, 4)
    finally:
        cap.release()


def export_overlay_and_crops(wid: str, ref_override: int | None = None) -> dict:
    row = source_row(wid)
    audio_path = str(media_root() / row["audio"].replace("\\", "/"))
    S = load_session(wid, row["model"], audio_path, row["members"])
    tr = json.loads((S["d"] / "tracks.json").read_text(encoding="utf-8"))
    width, height = int(tr["size"][0]), int(tr["size"][1])
    video_id = video_id_from_wid(wid)
    fps, t0 = calibrate_video_timing(video_id, S["d"] / "frames", float(S["fps"]), float(S["t0"]), len(S["t"]))
    out_dir = media_root() / "library" / video_id
    out_dir.mkdir(parents=True, exist_ok=True)

    sheet = load_or_build_sheet(wid, out_dir, ref_override)
    members: list[str] = sheet_member_ids(sheet)
    expected_members = [str(m + 1) for m in range(S["M"])]
    if members != expected_members:
        raise RuntimeError(f"sheet members {members} do not match stitched session members {expected_members}")

    xy_raw, source_name = build_raw_overlay_2d(S, row["model"], width, height)
    hidden19 = build_hidden_mask(S)
    xy_clean = interpolate_short_gaps(xy_raw, hidden19, max_gap=MAX_INTERP_GAP)
    encoded = encode_overlay_int16(xy_clean, width, height)

    header = {
        "schema": OVERLAY_SCHEMA,
        "window": wid,
        "fps": fps,
        "frames": int(encoded.shape[0]),
        "t0": t0,
        "video": {"width": width, "height": height},
        "members": members,
        "joints": list(OVERLAY_JOINTS),
        "scale": COORD_SCALE,
        "missing": MISSING_VAL,
        "source": source_name,
    }
    overlay_json_path = out_dir / "overlay.json"
    overlay_bin_path = out_dir / "overlay.bin"
    overlay_json_path.write_text(json.dumps(header, ensure_ascii=False), encoding="utf-8")
    overlay_bin_path.write_bytes(encoded.tobytes())

    manifest = export_crops(wid, sheet, S, xy_raw, xy_clean, width, height, float(fps), float(t0), out_dir)

    valid_joints = int((encoded[..., 0] >= 0).sum())
    total_joints = int(encoded.shape[0] * encoded.shape[1] * encoded.shape[2])
    total_cells = len(manifest["bars"]) * len(members) * COLS
    empty_cells = sum(len(b["empty"]) for b in manifest["bars"].values())
    crops_bytes = sum(p.stat().st_size for p in (out_dir / "crops").glob("bar-*.jpg"))
    return {
        "wid": wid,
        "video_id": video_id,
        "out_dir": out_dir,
        "frames": header["frames"],
        "members": len(members),
        "joints": len(OVERLAY_JOINTS),
        "fps": fps,
        "t0": t0,
        "valid_joint_ratio": valid_joints / max(total_joints, 1),
        "overlay_json_bytes": overlay_json_path.stat().st_size,
        "overlay_bin_bytes": overlay_bin_path.stat().st_size,
        "crops_json_bytes": (out_dir / "crops.json").stat().st_size,
        "crops_bars": len(manifest["bars"]),
        "crops_bytes": crops_bytes,
        "empty_cells": empty_cells,
        "total_cells": total_cells,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Export 2D pose overlay binary + count-sheet photo crops.")
    ap.add_argument("wid", help="posebench window id (e.g. <video_id>_002-094_f30)")
    ap.add_argument("--ref", type=int, default=None, help="1-based reference member id (only if sheet.json is absent)")
    args = ap.parse_args()

    info = export_overlay_and_crops(args.wid, args.ref)
    print(
        f"{info['wid']}: {info['frames']} frames x {info['members']} members x {info['joints']} joints "
        f"@{info['fps']}fps t0={info['t0']}s (valid {info['valid_joint_ratio'] * 100:.1f}%)"
    )
    print(
        f"  overlay.json: {info['overlay_json_bytes']:,} B | overlay.bin: {info['overlay_bin_bytes']:,} B"
    )
    print(
        f"  crops: {info['crops_bars']} bars ({info['crops_bytes']:,} B total, "
        f"crops.json {info['crops_json_bytes']:,} B, empty cells {info['empty_cells']}/{info['total_cells']})"
    )
    print("->", info["out_dir"])


if __name__ == "__main__":
    main()
