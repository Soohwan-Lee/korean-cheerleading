"""Reconstruction check: the real dancers' own estimated motion rendered as body meshes next to the source
video. If this already looks wrong, the problem is in pose estimation / the mesh step, not in generation.

usage (sam3d group, PYTHONPATH=<sam-3d-body repo>):
  python recon_check.py <window id> <model> <audio json> <members> <video> <t0> <t1> <out.mp4>
Times are window seconds. Output and inputs are private (they show the source video).
"""

from __future__ import annotations

import sys

import cv2
import numpy as np

from clips import media_root
from generate import MeshSource
from pilot_eval import L_HIP, R_HIP, load_session
from avatar import Renderer


def main() -> None:
    wid, model, audio, members, video, t0, t1, out = sys.argv[1:9]
    t0, t1 = float(t0), float(t1)
    S = load_session(wid, model, str(media_root() / audio), int(members))
    sessions = {wid: {"S": S, "model": model}}
    src = MeshSource(sessions)
    fa, fb = int(np.searchsorted(S["t"], t0)), int(np.searchsorted(S["t"], t1))
    # members in screen order (left to right) so they line up with the video
    hx = [float(np.nanmedian(S["k3"][fa:fb, m, [L_HIP, R_HIP], 0])) for m in range(S["M"])]
    order = list(np.argsort(hx))
    verts = []
    for m in order:
        v = src({"wid": wid, "m": int(m), "fa": fa, "fb": fb, "mirrored": False})
        verts.append(v)
    n = len(order)
    r = Renderer(src.body.faces, width=960, height=540, eye=(0, 1.5, 6.5 + 0.5 * n), target=(0, 0.9, 0))
    cap = cv2.VideoCapture(str(video))
    vfps = cap.get(cv2.CAP_PROP_FPS)
    vw = cv2.VideoWriter(out, cv2.VideoWriter_fourcc(*"mp4v"), S["fps"], (960 * 2, 540))
    xs = (np.arange(n) - (n - 1) / 2) * 1.2
    for j, f in enumerate(range(fa, fb)):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(round(S["t"][f] * vfps)))
        ok, img = cap.read()
        img = cv2.resize(img, (960, 540)) if ok else np.zeros((540, 960, 3), np.uint8)
        bodies = []
        for k in range(n):
            v = verts[k][j]
            if np.isnan(v).any():
                continue
            # front-facing frame (+z toward the camera): the dancer's left is on screen right, as in the video
            bodies.append((v + np.array([xs[k], 0, 0], np.float32), False))
        mesh = r.frame(bodies)
        cv2.putText(img, f"t={S['t'][f]:.2f}", (16, 34), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2, cv2.LINE_AA)
        vw.write(np.hstack([img, mesh]))
    vw.release()
    print("wrote", out, fb - fa, "frames")


if __name__ == "__main__":
    main()
