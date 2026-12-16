"""Appearance of each tracked person (costume and hair colour), for identity across crossings.

Position alone cannot keep two dancers apart when they cross: the tracker may hand one id to the other
person, and a fragment that reappears after a crossing can be linked to the wrong member. Cheer squads
wear uniforms, but colours still differ (vest, trim, trousers vs skirt, hair). For every track and every
STEP-th frame this stores a colour descriptor of three body regions taken from the 2D keypoints (not the
box, which also covers whoever is behind): torso (shoulders-hips quad), thighs and head. Regions covered
by a dancer in front are skipped.

Output <work_root>/<window>/appearance.npz: rows (frame, track column) and their descriptors.
usage: python reid.py [window ids...]
"""

from __future__ import annotations

import json
import sys

import cv2
import numpy as np

from clips import load_windows, window_id, work_root

STEP = 3
H_BINS, S_BINS = 12, 4
REGIONS = ("torso", "thighs", "head")


def region_masks(k: np.ndarray, shape) -> dict[str, np.ndarray]:
    """k: (17, 2+) one person's 2D keypoints -> boolean masks of the three regions."""
    H, W = shape[:2]
    out = {}
    tor = k[[5, 6, 12, 11], :2]
    if np.isfinite(tor).all():
        m = np.zeros((H, W), np.uint8)
        c = tor.mean(0)
        cv2.fillConvexPoly(m, np.round(c + 0.8 * (tor - c)).astype(np.int32), 1)  # shrink: avoid arms/background
        out["torso"] = m.astype(bool)
    th = k[[11, 12, 14, 13], :2]
    if np.isfinite(th).all():
        m = np.zeros((H, W), np.uint8)
        c = th.mean(0)
        cv2.fillConvexPoly(m, np.round(c + 0.7 * (th - c)).astype(np.int32), 1)
        out["thighs"] = m.astype(bool)
    if np.isfinite(k[[0, 5, 6], :2]).all():
        r = 0.35 * np.linalg.norm(k[5, :2] - k[6, :2])
        m = np.zeros((H, W), np.uint8)
        cv2.circle(m, tuple(np.round(k[0, :2]).astype(int)), max(int(r), 2), 1, -1)
        out["head"] = m.astype(bool)
    return out


def describe(hsv: np.ndarray, mask: np.ndarray) -> np.ndarray | None:
    if mask.sum() < 40:
        return None
    px = hsv[mask]
    h = np.histogram2d(px[:, 0], px[:, 1], bins=[H_BINS, S_BINS], range=[[0, 180], [0, 256]])[0].ravel()
    v = np.histogram(px[:, 2], bins=4, range=(0, 256))[0]  # dark / bright matters for black vs white
    f = np.concatenate([h, v]).astype(np.float32)
    return f / max(f.sum(), 1.0)


DIM = H_BINS * S_BINS + 4


def extract(wid: str, kp_model: str = "rtmw-x") -> None:
    d = work_root() / wid
    tr = json.loads((d / "tracks.json").read_text())
    z = np.load(d / f"pose_{kp_model}.npz")
    kp = z["kp"]  # (F, cols, J, 3)
    tids = [int(x) for x in z["tids"]]
    col = {t: i for i, t in enumerate(tids)}
    rows, feats = [], []
    for fi in range(0, len(tr["frames"]), STEP):
        bx = [r for r in tr["frames"][fi]["boxes"] if int(r[5]) in col]
        if not bx:
            continue
        img = cv2.imread(str(d / "frames" / f"{fi:06d}.jpg"))
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        # front-most first: a region already taken by someone closer to the camera is not this person's
        bx.sort(key=lambda r: -r[3])
        taken = np.zeros(img.shape[:2], bool)
        for r in bx:
            c = col[int(r[5])]
            k = kp[fi, c, :17]
            k = np.where((k[:, 2:3] >= 0.3), k[:, :3], np.nan)
            masks = region_masks(k, img.shape)
            f = np.full(len(REGIONS) * DIM, np.nan, np.float32)
            for i, name in enumerate(REGIONS):
                if name in masks:
                    m = masks[name] & ~taken
                    g = describe(hsv, m)
                    if g is not None:
                        f[i * DIM:(i + 1) * DIM] = g
                    taken |= masks[name]
            rows.append((fi, c))
            feats.append(f)
    np.savez_compressed(d / "appearance.npz", rows=np.array(rows, np.int32), feats=np.array(feats, np.float32))
    print(f"{wid}: {len(rows)} descriptors", flush=True)


def distance(a: np.ndarray, b: np.ndarray) -> float:
    """Mean Bhattacharyya distance over the regions both descriptors have (nan when none)."""
    ds = []
    for i in range(len(REGIONS)):
        x, y = a[i * DIM:(i + 1) * DIM], b[i * DIM:(i + 1) * DIM]
        if np.isfinite(x).all() and np.isfinite(y).all():
            bc = np.sqrt(np.clip(x, 0, None) * np.clip(y, 0, None)).sum()
            ds.append(np.sqrt(max(0.0, 1.0 - bc)))
    return float(np.mean(ds)) if ds else float("nan")


def main() -> None:
    only = set(sys.argv[1:])
    for clip, s, e, _ in load_windows():
        wid = window_id(clip, s, e)
        if only and wid not in only:
            continue
        if (work_root() / wid / "pose_rtmw-x.npz").exists() and (work_root() / wid / "frames").exists():
            extract(wid)


if __name__ == "__main__":
    main()
