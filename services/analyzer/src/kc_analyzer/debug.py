"""Debug rendering: skeletons + member ids drawn on frames (cv2) for visual QA."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

BONES = [(5, 6), (5, 7), (7, 9), (6, 8), (8, 10), (5, 11), (6, 12), (11, 12),
         (11, 13), (13, 15), (12, 14), (14, 16), (0, 5), (0, 6)]


def hex_to_bgr(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[4:6], 16), int(h[2:4], 16), int(h[0:2], 16)


def draw_people(img: np.ndarray, people: list[dict], colors: dict[str, str], t: float | None = None) -> np.ndarray:
    """people: [{id, kp[[x,y,c]*17] normalised, box, occluded}] (analysis-v3 FramePerson)."""
    h, w = img.shape[:2]
    out = img.copy()
    for p in people:
        pid = p["id"]
        col = hex_to_bgr(colors[pid]) if pid in colors else (160, 160, 160)
        kp = np.array(p["kp"], dtype=float)
        for a, b in BONES:
            if kp[a, 2] > 0.3 and kp[b, 2] > 0.3:
                cv2.line(out, (int(kp[a, 0] * w), int(kp[a, 1] * h)), (int(kp[b, 0] * w), int(kp[b, 1] * h)), col, 2, cv2.LINE_AA)
        for j in range(17):
            if kp[j, 2] > 0.3:
                cv2.circle(out, (int(kp[j, 0] * w), int(kp[j, 1] * h)), 2, (255, 255, 255), -1)
        x0, y0, x1, y1 = p["box"]
        cv2.rectangle(out, (int(x0 * w), int(y0 * h)), (int(x1 * w), int(y1 * h)), col, 1)
        label = pid + ("*" if p.get("occluded") else "")
        tx, ty = int(x0 * w), max(int(y0 * h) - 4, 12)
        cv2.putText(out, label, (tx, ty), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 4, cv2.LINE_AA)
        cv2.putText(out, label, (tx, ty), cv2.FONT_HERSHEY_SIMPLEX, 0.6, col, 2, cv2.LINE_AA)
    if t is not None:
        cv2.putText(out, f"t={t:.2f}s", (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 4, cv2.LINE_AA)
        cv2.putText(out, f"t={t:.2f}s", (10, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA)
    return out


def render_debug(video: Path, analysis: dict, out_dir: Path, times: list[float] | None = None, n: int = 6) -> list[Path]:
    """Write annotated JPEGs at `times` (default: n evenly spaced) and return their paths."""
    out_dir.mkdir(parents=True, exist_ok=True)
    frames = analysis["frames"]
    if not frames:
        return []
    colors = {m["id"]: m["color"] for m in analysis["members"]}
    if times is None:
        t0, t1 = frames[0]["t"], frames[-1]["t"]
        times = list(np.linspace(t0, t1, n + 2)[1:-1])
    cap = cv2.VideoCapture(str(video))
    paths = []
    ft = np.array([f["t"] for f in frames])
    for t in times:
        i = int(np.argmin(np.abs(ft - t)))
        cap.set(cv2.CAP_PROP_POS_MSEC, frames[i]["t"] * 1000.0)
        ok, img = cap.read()
        if not ok:
            continue
        img = draw_people(img, frames[i]["people"], colors, frames[i]["t"])
        p = out_dir / f"frame_{frames[i]['t']:06.2f}.jpg"
        cv2.imwrite(str(p), img, [cv2.IMWRITE_JPEG_QUALITY, 88])
        paths.append(p)
    cap.release()
    return paths


def contact_sheet(paths: list[Path], out: Path, cols: int = 2, width: int = 960) -> Path:
    imgs = [cv2.imread(str(p)) for p in paths]
    imgs = [cv2.resize(i, (width, int(i.shape[0] * width / i.shape[1]))) for i in imgs if i is not None]
    rows = []
    for r in range(0, len(imgs), cols):
        row = imgs[r : r + cols]
        while len(row) < cols:
            row.append(np.zeros_like(imgs[0]))
        rows.append(np.hstack(row))
    cv2.imwrite(str(out), np.vstack(rows), [cv2.IMWRITE_JPEG_QUALITY, 85])
    return out
