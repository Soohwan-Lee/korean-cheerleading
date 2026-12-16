"""Side-by-side clips for the move dictionary (diagnostic ladder, steps A and B):

  A  the representative performance in the source video, cropped around the dancer, with its music
  B  the same member, same counts and same timing rebuilt as the 3D avatar the generator uses

If A reads as the move and B does not, the loss is in pose estimation / avatar rebuilding, not in how moves
are joined. Clips are written next to the dictionary in the private media folder (moves/clips/<id>/ab.mp4).

usage (sam3d group, PYTHONPATH=<sam-3d-body repo>):  python move_clips.py [move ids...]
"""

from __future__ import annotations

import json
import subprocess
import sys

import cv2
import numpy as np

from clips import media_root, work_root
from generate import render_mesh
from generate2 import UnitMesh, build_units, realise_root_preserving
from pilot_eval import members_from_tracks

SIDE_W, SIDE_H = 540, 720  # each half of the side-by-side clip


def crop_box(k2: np.ndarray, frame_wh: tuple[int, int], video_wh: tuple[int, int]) -> tuple[int, int, int, int]:
    """Portrait box (3:4) around every frame of the dancer, in video pixels."""
    pts = k2[..., :2].reshape(-1, 2)
    pts = pts[np.isfinite(pts).all(1)]
    sx, sy = video_wh[0] / frame_wh[0], video_wh[1] / frame_wh[1]
    x0, y0 = pts.min(0)
    x1, y1 = pts.max(0)
    cx, cy = (x0 + x1) / 2 * sx, (y0 + y1) / 2 * sy
    h = max((y1 - y0) * sy * 1.3, (x1 - x0) * sx * 1.3 / 0.75)
    h = min(h, video_wh[1])
    w = h * 0.75
    x = int(np.clip(cx - w / 2, 0, video_wh[0] - w))
    y = int(np.clip(cy - h / 2, 0, video_wh[1] - h))
    return int(w) // 2 * 2, int(h) // 2 * 2, x, y


def main() -> None:
    d = json.loads((work_root() / "moves" / "dictionary.json").read_text(encoding="utf-8"))
    want = set(sys.argv[1:])
    vocab = json.loads((work_root() / "moves" / "vocab.json").read_text(encoding="utf-8"))
    _, sessions = build_units(vocab, require_graded=False)
    mesh = UnitMesh(sessions)
    k2_cache = {}
    for mv in d["moves"]:
        rep = mv["representative"]
        if rep is None or (want and mv["id"] not in want):
            continue
        wid, m, L = rep["clip"], rep["member"] - 1, rep["L"]
        S = sessions[wid]["S"]
        times = np.asarray(S["t"])[L].astype(float)
        out = work_root() / "moves" / "clips" / mv["id"]
        out.mkdir(parents=True, exist_ok=True)
        # B: the 3D rebuild at the source timing (one unit: no joins, no time warp)
        unit_ = {"wid": wid, "m": m, "L": L, "mirrored": False}
        t_out, track = realise_root_preserving([(unit_, 0.0)], times, mesh)
        labels = [""] + [f"{mv['id']}  {c}/8" for c in range(1, 9)]
        b_raw = out / "b_raw.mp4"
        render_mesh(b_raw, t_out, track, [0.0], labels, times, [rep["bar"]] * 9, [8] + list(range(1, 9)),
                    mesh.src.body.faces)
        # A: the source video around the dancer
        if wid not in k2_cache:
            z = np.load(S["d"] / f"pose_{sessions[wid]['model']}.npz")
            k2_cache[wid] = members_from_tracks(z["kp"], S["boxes"], S["tids"], S["M"], fps=S["fps"], app=S.get("app"))[0]
        vid = media_root() / "corpus" / f"{wid.rsplit('_', 1)[0]}.mp4"
        cap = cv2.VideoCapture(str(vid))
        vwh = (int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)))
        cap.release()
        fh, fw = cv2.imread(str(S["d"] / "frames" / "000000.jpg")).shape[:2]
        w, h, x, y = crop_box(k2_cache[wid][L[0]:L[-1] + 1, m], (fw, fh), vwh)
        ab = out / "ab.mp4"
        rw = 1280
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{times[0]:.3f}", "-t", f"{times[-1] - times[0]:.3f}",
               "-i", str(vid), "-i", str(b_raw), "-filter_complex",
               (f"[0:v]crop={w}:{h}:{x}:{y},scale={SIDE_W}:{SIDE_H},setsar=1[a];"
                f"[1:v]crop={SIDE_W}:{SIDE_H}:{(rw - SIDE_W) // 2}:0,setsar=1[b];[a][b]hstack=inputs=2[v]"),
               "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", "-c:a", "aac",
               "-shortest", str(ab)]
        subprocess.run(cmd, check=True)
        b_raw.unlink()
        print(mv["id"], "->", ab)


if __name__ == "__main__":
    main()
