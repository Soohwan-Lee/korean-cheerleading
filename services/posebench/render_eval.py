"""Render a diagnostic review video for `pilot_eval` outputs.

Why this exists:
  Numbers in `eval_<model>.json` are hard to sanity-check without seeing the dancers; overlaying
  colour-coded skeletons (green = ok, amber = slight, red = off), hit timing, and the detected
  8-count relation lets you verify by eye whether flagged counts are real errors or pose glitches.

usage: python render_eval.py <window id> <model> [start_s end_s]
"""

from __future__ import annotations

import json
import subprocess
import sys

import cv2
import numpy as np

from clips import work_root

BONES = [(5, 7), (7, 9), (6, 8), (8, 10), (5, 6), (11, 12), (5, 11), (6, 12), (11, 13), (13, 15), (12, 14), (14, 16),
         (9, 19), (10, 23)]
GREEN, AMBER, RED, GREY = (120, 200, 90), (40, 180, 240), (70, 70, 235), (170, 170, 170)


def main() -> None:
    wid, model = sys.argv[1:3]
    span = (float(sys.argv[3]), float(sys.argv[4])) if len(sys.argv) > 4 else None
    d = work_root() / wid
    rep = json.loads((d / f"eval_{model}.json").read_text(encoding="utf-8"))
    z = np.load(d / f"pose_{model}.npz")
    tr = json.loads((d / "tracks.json").read_text())
    fps = float(tr["fps"])
    t = float(tr["frames"][0]["t"]) + np.arange(len(tr["frames"])) / fps
    kp = z["kp"]
    rows = rep["per_count"]
    ct = np.array([r["t"] for r in rows])

    member_cols = rep["member_track_cols"]
    rel_by_bar: dict[int, list[str]] = {}
    for r in rep["relations"]:
        if r["relation"] != "same":
            rel_by_bar.setdefault(r["bar"], []).append(f"{r['a']}-{r['b']} {r['relation']}")

    first = cv2.imread(str(d / "frames" / "000000.jpg"))
    H, W = first.shape[:2]
    scale = 960 / W
    out_path = d / f"eval_{model}.mp4"
    tmp = d / "_eval_tmp.avi"
    vw = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"MJPG"), fps, (960, int(H * scale) + 70))
    for fi in range(len(t)):
        if span and not (span[0] <= t[fi] <= span[1]):
            continue
        img = cv2.resize(cv2.imread(str(d / "frames" / f"{fi:06d}.jpg")), None, fx=scale, fy=scale)
        ci = int(np.argmin(np.abs(ct - t[fi]))) if len(ct) else -1
        row = rows[ci] if ci >= 0 and abs(ct[ci] - t[fi]) < 0.4 else None
        for m, cols in enumerate(member_cols):
            live = [c for c in cols if not np.isnan(kp[fi, c, 0, 0])]
            if not live:
                continue
            k = kp[fi, live[0]]
            st = row["status"][m] if row and row["hold"] else None
            col = GREY if st is None else (GREEN, AMBER, RED)[st]
            for a, b in BONES:
                if np.isnan(k[[a, b], :2]).any():
                    continue
                pa, pb = (k[a, :2] * scale).astype(int), (k[b, :2] * scale).astype(int)
                cv2.line(img, tuple(pa), tuple(pb), col, 3, cv2.LINE_AA)
            if not np.isnan(k[0, :2]).any():
                hx, hy = (k[0, :2] * scale).astype(int)
                label = f"{m + 1}"
                if st and row["worst"][m]:
                    label += f"  {row['worst'][m]}"
                if row and row["hit_ms"][m] is not None:
                    label += f"  {row['hit_ms'][m]:+d}ms"
                cv2.putText(img, label, (hx - 30, hy - 40), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 2, cv2.LINE_AA)
                cv2.putText(img, label, (hx - 30, hy - 40), cv2.FONT_HERSHEY_SIMPLEX, 0.5, col, 1, cv2.LINE_AA)
        bar = np.zeros((70, 960, 3), np.uint8)
        if row:
            cv2.putText(bar, f"{t[fi]:6.2f}s  bar {row['bar']}  count {row['count']}", (12, 26),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 255), 1, cv2.LINE_AA)
            rel = rel_by_bar.get(row["bar"], [])
            txt = f"this count: {row['pattern']}" if row.get("pattern") else "this count: moving (timing only)"
            txt += ("   |  8-count: " + ", ".join(rel[:3])) if rel else "   |  8-count: all same move"
            cv2.putText(bar, txt,
                        (12, 56), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (200, 200, 200), 1, cv2.LINE_AA)
        cv2.putText(bar, "holds: green ok, amber slight, red off; grey = moving (timing only)", (440, 26),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, (200, 200, 200), 1, cv2.LINE_AA)
        vw.write(np.vstack([img, bar]))
    vw.release()
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                    "-crf", "26", str(out_path)], check=True)
    tmp.unlink()
    print(out_path)


if __name__ == "__main__":
    main()
