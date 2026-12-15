"""Stage P2: offline temporal stabiliser for one model's output (any model; uses 3D when present).

    uv run python stabilize.py <model> [window ...]  -> pose_<model>+stab.npz next to the input

Per track, per contiguous run of samples:
1. Orientation spikes (3D only): torso forward direction from 3D shoulders/hips; a sample whose yaw differs
   > 90 deg from both neighbours while the neighbours agree within 45 deg is an outlier (whole body).
2. Hampel test per joint (2D, in box heights): |x - median_7| > max(3 * 1.4826 * MAD_7, 0.04) -> outlier.
3. Outliers and missing / low-score points are re-filled by linear interpolation when the gap is <= MAX_GAP
   samples (longer gaps stay missing); filled points get score 0.31 so they are marked as guessed.
4. Savitzky-Golay smoothing (window 5, order 2) on each run, which keeps 2-3 sample snaps.
"""

from __future__ import annotations

import sys
import warnings

import numpy as np
from scipy.signal import savgol_filter

from clips import load_windows, window_id, work_root

THR = 0.3
MAX_GAP = 6  # samples at 15 fps = 0.4 s
L_SHO, R_SHO, L_HIP, R_HIP = 5, 6, 11, 12


def yaw_deg(k3: np.ndarray) -> np.ndarray:
    across = (k3[:, L_SHO] - k3[:, R_SHO]) + (k3[:, L_HIP] - k3[:, R_HIP])
    up = (k3[:, L_SHO] + k3[:, R_SHO] - k3[:, L_HIP] - k3[:, R_HIP]) / 2
    fwd = np.cross(across, up)
    return np.degrees(np.arctan2(fwd[:, 0], -fwd[:, 2]))


def angdiff(a, b):
    return np.abs((a - b + 180) % 360 - 180)


def runs(idx: np.ndarray) -> list[np.ndarray]:
    if len(idx) == 0:
        return []
    cut = np.where(np.diff(idx) > 1)[0] + 1
    return np.split(idx, cut)


def fill_1d(v: np.ndarray, bad: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Linear fill of bad samples in gaps <= MAX_GAP; returns (values, filled-mask)."""
    out = v.copy()
    filled = np.zeros(len(v), bool)
    good = ~bad & ~np.isnan(v)
    if good.sum() < 2:
        return out, filled
    i = 0
    n = len(v)
    while i < n:
        if not good[i]:
            j = i
            while j < n and not good[j]:
                j += 1
            if i > 0 and j < n and (j - i) <= MAX_GAP:
                out[i:j] = np.interp(np.arange(i, j), [i - 1, j], [out[i - 1], out[j]])
                filled[i:j] = True
            else:
                out[i:j] = np.nan
            i = j
        else:
            i += 1
    return out, filled


def stabilise_track(kp: np.ndarray, kp3: np.ndarray | None, h: np.ndarray) -> tuple[np.ndarray, np.ndarray | None]:
    kp = kp.copy()
    kp3 = None if kp3 is None else kp3.copy()
    K = kp.shape[1]
    present = ~np.isnan(h)
    for seg in runs(np.where(present)[0]):
        if len(seg) < 5:
            continue
        P = kp[seg]
        S = P[:, :, 2]
        scale = np.nanmedian(h[seg])
        bad = (S < THR) | np.isnan(P[:, :, 0])
        if kp3 is not None:
            y = yaw_deg(kp3[seg])
            prev, nxt = np.roll(y, 1), np.roll(y, -1)
            spike = (angdiff(y, prev) > 90) & (angdiff(y, nxt) > 90) & (angdiff(prev, nxt) < 45)
            spike[[0, -1]] = False
            bad |= spike[:, None]
        for k in range(K):
            for c in range(2):
                v = np.where(bad[:, k], np.nan, P[:, k, c] / scale)
                win = np.lib.stride_tricks.sliding_window_view(np.pad(v, 3, constant_values=np.nan), 7)
                with np.errstate(all="ignore"), warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)
                    med = np.nanmedian(win, axis=1)
                    mad = np.nanmedian(np.abs(win - med[:, None]), axis=1)
                bad[:, k] |= np.abs(v - med) > np.maximum(3 * 1.4826 * mad, 0.04)
        for k in range(K):
            fx, fmask = fill_1d(P[:, k, 0], bad[:, k])
            fy, _ = fill_1d(P[:, k, 1], bad[:, k])
            sc = np.where(fmask, 0.31, P[:, k, 2])
            sc = np.where(np.isnan(fx), 0.0, sc)
            for arr in (fx, fy):
                ok = ~np.isnan(arr)
                for r in runs(np.where(ok)[0]):
                    if len(r) >= 5:
                        arr[r] = savgol_filter(arr[r], 5, 2)
            kp[seg, k, 0], kp[seg, k, 1], kp[seg, k, 2] = fx, fy, sc
            if kp3 is not None:
                for c in range(3):
                    g, _ = fill_1d(kp3[seg, k, c], bad[:, k])
                    ok = ~np.isnan(g)
                    for r in runs(np.where(ok)[0]):
                        if len(r) >= 5:
                            g[r] = savgol_filter(g[r], 5, 2)
                    kp3[seg, k, c] = g
    return kp, kp3


def main() -> None:
    from metrics import box_heights
    model = sys.argv[1]
    only = set(sys.argv[2:])
    for clip, s, e, _ in load_windows():
        wid = window_id(clip, s, e)
        if only and wid not in only and clip not in only:
            continue
        f = work_root() / wid / f"pose_{model}.npz"
        if not f.exists():
            continue
        z = np.load(f)
        kp, tids = z["kp"].copy(), z["tids"]
        kp3 = z["kp3d"].copy() if "kp3d" in z.files else None
        h, _ = box_heights(wid)
        for t in range(kp.shape[1]):
            a, b = stabilise_track(kp[:, t], None if kp3 is None else kp3[:, t], h[:, t])
            kp[:, t] = a
            if kp3 is not None:
                kp3[:, t] = b
        extra = {"kp3d": kp3} if kp3 is not None else {}
        np.savez_compressed(f.with_name(f"pose_{model}+stab.npz"), kp=kp, tids=tids, sec=z["sec"], **extra)
        print(f"{model}+stab {wid}", flush=True)


if __name__ == "__main__":
    main()
