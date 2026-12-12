"""Stage 5: floor homography (manual 4-point or rough auto estimate from feet)."""

from __future__ import annotations

import cv2
import numpy as np

from .config import DEFAULT_STAGE_D, DEFAULT_STAGE_W, L_ANK, L_HIP, NOSE, R_ANK, R_HIP, REF_PERSON_HEIGHT_M


def parse_floor_arg(text: str, width: int, height: int) -> list[list[float]]:
    """`x0,y0,x1,y1,x2,y2,x3,y3` -> 4 normalised image points.

    Order: near-left, near-right, far-right, far-left (as seen by the camera). Values > 1.5 are
    treated as pixels and normalised by the frame size.
    """
    vals = [float(v) for v in text.replace(";", ",").split(",") if v.strip()]
    if len(vals) != 8:
        raise ValueError("--floor needs 8 numbers: x0,y0,x1,y1,x2,y2,x3,y3")
    pts = [[vals[i], vals[i + 1]] for i in range(0, 8, 2)]
    if max(max(p) for p in pts) > 1.5:
        pts = [[p[0] / width, p[1] / height] for p in pts]
    return pts


def manual_floor(image_points: list[list[float]], stage_w: float = DEFAULT_STAGE_W, stage_d: float = DEFAULT_STAGE_D) -> dict:
    stage = [[-stage_w / 2, 0.0], [stage_w / 2, 0.0], [stage_w / 2, stage_d], [-stage_w / 2, stage_d]]
    return {
        "imagePoints": [[round(a, 4), round(b, 4)] for a, b in image_points],
        "stagePoints": stage,
        "method": "manual-4pt",
    }


def homography(floor: dict, width: int, height: int) -> np.ndarray:
    """3x3 matrix mapping *pixel* coordinates -> stage metres."""
    src = np.array(floor["imagePoints"], dtype=np.float64) * np.array([width, height])
    dst = np.array(floor["stagePoints"], dtype=np.float64)
    h, _ = cv2.findHomography(src, dst, 0)
    return h


def apply_h(h: np.ndarray, pts_px: np.ndarray) -> np.ndarray:
    pts = np.asarray(pts_px, dtype=np.float64).reshape(-1, 1, 2)
    return cv2.perspectiveTransform(pts, h).reshape(-1, 2)


def foot_point(kp: np.ndarray, conf: float = 0.3) -> np.ndarray | None:
    """Normalised image position of the feet (mean of confident ankles) or None."""
    pts = [kp[j, :2] for j in (L_ANK, R_ANK) if kp[j, 2] > conf]
    if not pts:
        return None
    return np.mean(pts, axis=0)


def _full_height_samples(frames, width: int, height: int):
    """(foot_x, foot_y, person_height_px) for upright, fully visible members."""
    xs, ys, hs = [], [], []
    for fr in frames:
        for p in fr.values():
            if not p.id.startswith("m"):
                continue
            kp = p.kp
            if min(kp[L_ANK, 2], kp[R_ANK, 2], kp[NOSE, 2], kp[L_HIP, 2], kp[R_HIP, 2]) < 0.5:
                continue
            ank_y = (kp[L_ANK, 1] + kp[R_ANK, 1]) / 2
            hip_y = (kp[L_HIP, 1] + kp[R_HIP, 1]) / 2
            leg = ank_y - hip_y
            torso_up = hip_y - kp[NOSE, 1]
            # upright: legs extended below hips and plausible leg/torso proportion
            if leg <= 0 or torso_up <= 0 or not (0.7 < leg / torso_up < 2.2):
                continue
            hpx = (ank_y - kp[NOSE, 1]) * height / 0.87  # nose->ankle is ~87% of stature
            xs.append((kp[L_ANK, 0] + kp[R_ANK, 0]) / 2 * width)
            ys.append(ank_y * height)
            hs.append(hpx)
    return np.array(xs), np.array(ys), np.array(hs)


def auto_floor(frames, width: int, height: int) -> dict | None:
    """Rough ground-plane guess from feet. NOT metric: assumes flat floor, level camera,
    ~55 deg horizontal FOV and 1.65 m people. Returned with method "auto-feet"."""
    xs, ys, hs = _full_height_samples(frames, width, height)
    if len(xs) < 20:
        return None
    f = 0.9 * width  # focal length guess (px)
    cx = width / 2.0
    # robust linear fit h = a*(y - y_h): median of pairwise slopes on a subsample
    sub = np.linspace(0, len(xs) - 1, min(len(xs), 400)).astype(int)
    y_s, h_s = ys[sub], hs[sub]
    if np.ptp(y_s) < 0.04 * height:
        a, yh = 0.0, 0.0
    else:
        dy = y_s[:, None] - y_s[None, :]
        dh = h_s[:, None] - h_s[None, :]
        m = np.abs(dy) > 0.01 * height
        a = float(np.median(dh[m] / dy[m])) if m.any() else 0.0
        b = float(np.median(h_s - a * y_s))
        yh = -b / a if a > 1e-6 else 0.0
    y_med, h_med = float(np.median(ys)), float(np.median(hs))
    if a > 1e-6 and yh < float(y_s.min()):
        def z_of(y):
            h = np.maximum(a * (np.asarray(y) - yh), 1e-3)
            return f * REF_PERSON_HEIGHT_M / h
        def y_of(z):
            return yh + f * REF_PERSON_HEIGHT_M / np.asarray(z) / a
    else:
        # fallback: single depth plane + assumed foreshortening (camera ~30 deg down)
        z0 = f * REF_PERSON_HEIGHT_M / h_med
        s = 2.0 * REF_PERSON_HEIGHT_M / h_med  # metres of depth per vertical pixel
        def z_of(y):
            return z0 - s * (np.asarray(y) - y_med)
        def y_of(z):
            return y_med - (np.asarray(z) - z0) / s
    z = z_of(ys)
    x_m = (xs - cx) * z / f
    z_near = float(np.percentile(z, 5))  # smallest distance = nearest to camera
    d = z - z_near
    x_lo, x_hi = float(np.percentile(x_m, 2)) - 0.5, float(np.percentile(x_m, 98)) + 0.5
    d_hi = float(np.percentile(d, 98)) + 0.5
    x_mid = (x_lo + x_hi) / 2
    stage = [[x_lo - x_mid, 0.0], [x_hi - x_mid, 0.0], [x_hi - x_mid, d_hi], [x_lo - x_mid, d_hi]]
    img = []
    for sx, sd in stage:
        zz = z_near + sd
        yy = float(y_of(zz))
        xx = cx + (sx + x_mid) * f / zz
        img.append([xx / width, yy / height])
    return {
        "imagePoints": [[round(a_, 4), round(b_, 4)] for a_, b_ in img],
        "stagePoints": [[round(a_, 2), round(b_, 2)] for a_, b_ in stage],
        "method": "auto-feet",
    }
