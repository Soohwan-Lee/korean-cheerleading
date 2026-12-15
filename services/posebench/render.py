"""Stage 4: blind side-by-side review video (2x2 grid, models hidden behind letters).

    uv run python render.py <window> [model ...]  -> <work_root>/review/<window>.mp4 + <window>.key.json

Left side cyan, right side orange, hands yellow, head-direction arrow white. Letters are shuffled per window
with a fixed seed; the key file says which letter is which model (look only after judging).
"""

from __future__ import annotations

import json
import random
import subprocess
import sys

import cv2
import numpy as np

from clips import work_root

L, R, HANDC, HEADC = (255, 220, 0), (0, 140, 255), (0, 230, 255), (255, 255, 255)
BONES_L = [(5, 7), (7, 9), (11, 13), (13, 15), (5, 11)]
BONES_R = [(6, 8), (8, 10), (12, 14), (14, 16), (6, 12)]
MID = [(5, 6), (11, 12)]
HAND_L = [(9, 17), (9, 18), (9, 19), (9, 20)]
HAND_R = [(10, 21), (10, 22), (10, 23), (10, 24)]
THR = 0.3


def draw(img: np.ndarray, kp: np.ndarray, scale: float) -> None:
    def pt(i):
        return int(kp[i, 0] * scale), int(kp[i, 1] * scale)

    def ok(i):
        return not np.isnan(kp[i, 0]) and kp[i, 2] >= THR

    for bones, col, w in ((MID, (200, 200, 200), 2), (BONES_L, L, 3), (BONES_R, R, 3), (HAND_L, HANDC, 1), (HAND_R, HANDC, 1)):
        for a, b in bones:
            if ok(a) and ok(b):
                cv2.line(img, pt(a), pt(b), col, w, cv2.LINE_AA)
    # head direction: from ear midpoint through nose (2D proxy)
    if ok(0) and (ok(3) or ok(4)):
        ears = [kp[i, :2] for i in (3, 4) if ok(i)]
        c = np.mean(ears, axis=0)
        n = kp[0, :2]
        tip = n + (n - c) * 1.5
        cv2.arrowedLine(img, (int(c[0] * scale), int(c[1] * scale)), (int(tip[0] * scale), int(tip[1] * scale)), HEADC, 1, cv2.LINE_AA, tipLength=0.4)


def main() -> None:
    wid = sys.argv[1]
    models = sys.argv[2:] or ["rtmpose-l-tta", "rtmw-x", "vitpose-h", "sapiens2-1b"]
    d = work_root() / wid
    tr = json.loads((d / "tracks.json").read_text())
    data = {m: np.load(d / f"pose_{m}.npz") for m in models if (d / f"pose_{m}.npz").exists()}
    models = list(data)
    letters = "ABCD"[: len(models)]
    order = models[:]
    random.Random(wid).shuffle(order)
    key = dict(zip(letters, order))
    out_dir = work_root() / "review"
    out_dir.mkdir(exist_ok=True)
    (out_dir / f"{wid}.key.json").write_text(json.dumps(key, indent=1))
    W, H = tr["size"]
    allb = np.array([r[:4] for fr in tr["frames"] for r in fr["boxes"]], float)
    x1, y1 = np.percentile(allb[:, 0], 1), np.percentile(allb[:, 1], 1)
    x2, y2 = np.percentile(allb[:, 2], 99), np.percentile(allb[:, 3], 99)
    pw, ph = (x2 - x1) * 0.06, (y2 - y1) * 0.1
    x1, y1, x2, y2 = max(0, x1 - pw), max(0, y1 - ph), min(W, x2 + pw), min(H, y2 + ph)
    if (x2 - x1) / (y2 - y1) < 16 / 9:  # widen to 16:9
        cx, half = (x1 + x2) / 2, (y2 - y1) * 16 / 9 / 2
        x1, x2 = max(0, cx - half), min(W, cx + half)
    else:
        cy, half = (y1 + y2) / 2, (x2 - x1) * 9 / 16 / 2
        y1, y2 = max(0, cy - half), min(H, cy + half)
    x1, y1, x2, y2 = int(x1), int(y1), int(x2), int(y2)
    cw = 960
    s = cw / (x2 - x1)
    ch = int(round((y2 - y1) * s)) // 2 * 2
    off = np.array([x1, y1], float)
    tmp = out_dir / f"{wid}.avi"
    vw = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"MJPG"), tr["fps"], (cw * 2, ch * 2))
    for fi, f in enumerate(tr["frames"]):
        base = cv2.resize(cv2.imread(str(d / "frames" / f"{fi:06d}.jpg"))[y1:y2, x1:x2], (cw, ch))
        base = (base * 0.75).astype(np.uint8)
        tiles = []
        for letter in letters:
            z = data[key[letter]]
            col = {int(t): i for i, t in enumerate(z["tids"])}
            img = base.copy()
            for r in f["boxes"]:
                k = z["kp"][fi, col[int(r[5])]].copy()
                k[:, :2] -= off
                draw(img, k, s)
            cv2.putText(img, letter, (16, 44), cv2.FONT_HERSHEY_SIMPLEX, 1.3, (255, 255, 255), 3, cv2.LINE_AA)
            cv2.putText(img, f"{f['t']:.2f}s", (cw - 150, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2, cv2.LINE_AA)
            tiles.append(img)
        while len(tiles) < 4:
            tiles.append(np.zeros_like(base))
        vw.write(np.vstack([np.hstack(tiles[:2]), np.hstack(tiles[2:])]))
    vw.release()
    mp4 = out_dir / f"{wid}.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", str(mp4)], check=True)
    tmp.unlink()
    print(mp4)


if __name__ == "__main__":
    main()
