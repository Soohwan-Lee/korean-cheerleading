"""Cross-check of the 3D elbow against an independent 2D model ("phantom elbow bend").

SAM 3D Body sometimes bends an arm that is straight (36-77 deg in the blind audit), and run_pose stores
its keypoints with confidence 1.0, so nothing in the 3D output says when that happens. An independent
2D model (RTMW-x, the same person boxes) gives evidence the 3D model cannot fake:

  straight in the image   RTMW's elbow angle is at least STRAIGHT_2D_DEG
  full reach              shoulder-to-wrist distance in the image, in torso lengths, is at least
                          REACH_SHARE of this member's own full reach (their 95th percentile over the
                          video), so different arm lengths do not matter
  -> the arm is straight: a bent arm pointing at the camera would look straight but short; a straight
     arm seen at full reach cannot be bent. A 3D elbow below BENT_3D_DEG there is contradicted.
  confident 2D            RTMW's scores for shoulder, elbow and wrist are at least MIN_SCORE

Outputs per window `xcheck_<model>.npz`: for every frame, member and arm (L, R) whether the arm is
2D-straight at full reach (`straight`), whether the 3D elbow is contradicted (`phantom`), the 2D and 3D
elbow angles, RTMW's minimum arm score and the 2D reach as a share of full reach (`reach`). pilot_eval
uses them to (1) put a contradicted 3D elbow back on the shoulder-wrist line, (2) leave "elbow bent"
undecided where the image shows a straight arm, and (3) leave "arm forward/back" (depth) undecided where
the image shows the arm at full reach, i.e. in the image plane.
Run it after pilot_eval has written eval_<model>.json once (it reads the member count), then re-run
pilot_eval.

usage: python pose_crosscheck.py [window ids...]
"""

from __future__ import annotations

import json
import sys

import numpy as np

from clips import load_windows, window_id, work_root
from pilot_eval import load_appearance, members_from_tracks

MODEL3D = "sam3d-body-fast+stab"
MODEL2D = "rtmw-x"
STRAIGHT_2D_DEG = 165.0
REACH_SHARE = 0.9
BENT_3D_DEG = 150.0
MIN_SCORE = 0.5
ARMS = {"L": (5, 7, 9), "R": (6, 8, 10)}


def elbow_angle(k: np.ndarray, s: int, e: int, w: int) -> np.ndarray:
    a, b = k[..., s, :] - k[..., e, :], k[..., w, :] - k[..., e, :]
    c = (a * b).sum(-1) / (np.linalg.norm(a, axis=-1) * np.linalg.norm(b, axis=-1) + 1e-9)
    return np.degrees(np.arccos(np.clip(c, -1, 1)))


def straight_arms_2d(k2: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Per frame, member and arm (left, right) from member-stitched RTMW points (T, M, J, 3): whether the arm is
    straight in the image at the member's full reach, the 2D elbow angle, and reach / the member's full reach."""
    T, M = k2.shape[:2]
    straight = np.zeros((T, M, 2), bool)
    elbow2d = np.full((T, M, 2), np.nan, np.float32)
    reach_out = np.full((T, M, 2), np.nan, np.float32)
    torso2 = np.linalg.norm((k2[..., 5, :2] + k2[..., 6, :2]) / 2 - (k2[..., 11, :2] + k2[..., 12, :2]) / 2, axis=-1)
    for j, (s, e, w) in enumerate(ARMS.values()):
        a2 = elbow_angle(k2[..., :2], s, e, w)
        sc = np.nanmin(k2[..., [s, e, w], 2], axis=-1)
        reach = np.linalg.norm(k2[..., w, :2] - k2[..., s, :2], axis=-1) / np.maximum(torso2, 1e-6)
        good = (sc >= MIN_SCORE) & np.isfinite(reach)
        full = np.zeros_like(good)
        for m in range(M):
            r = reach[:, m][good[:, m]]
            if len(r) > 20:
                p95 = np.percentile(r, 95)
                full[:, m] = reach[:, m] >= REACH_SHARE * p95
                reach_out[:, m, j] = np.where(good[:, m], reach[:, m] / p95, np.nan)
        straight[..., j] = good & (a2 >= STRAIGHT_2D_DEG) & full
        elbow2d[..., j] = a2
    return straight, elbow2d, reach_out


def crosscheck(wid: str) -> dict:
    d = work_root() / wid
    tr = json.loads((d / "tracks.json").read_text())
    fps = float(tr["fps"])
    z3 = np.load(d / f"pose_{MODEL3D}.npz")
    z2 = np.load(d / f"pose_{MODEL2D}.npz")
    tids = [int(x) for x in z3["tids"]]
    assert tids == [int(x) for x in z2["tids"]], "both models must run on the same tracks"
    boxes = {tid: {} for tid in tids}
    for fi, f in enumerate(tr["frames"]):
        for r in f["boxes"]:
            boxes[int(r[5])][fi] = r
    ev = json.loads((d / f"eval_{MODEL3D}.json").read_text(encoding="utf-8"))
    M = ev["members"]
    k3, _, cols = members_from_tracks(z3["kp3d"], boxes, tids, M, fps=fps, app=load_appearance(d))
    kp2 = z2["kp"]  # loaded once: indexing the npz decompresses it on every access
    # the 2D model's points follow the same member stitching (same tracks, same columns)
    k2 = np.full(k3.shape[:3] + (3,), np.nan, np.float32)
    for m, cs in enumerate(cols):
        for fi in range(k2.shape[0]):
            for c in cs:
                if fi in boxes[tids[c]]:
                    k2[fi, m] = kp2[fi, c]
                    break
    T = k3.shape[0]
    out = {"straight": np.zeros((T, M, 2), bool), "phantom": np.zeros((T, M, 2), bool),
           "elbow2d": np.full((T, M, 2), np.nan, np.float32), "elbow3d": np.full((T, M, 2), np.nan, np.float32),
           "score": np.full((T, M, 2), np.nan, np.float32),
           "reach": np.full((T, M, 2), np.nan, np.float32)}  # shoulder-wrist in the image / member's full reach
    st2, a2s, reach2 = straight_arms_2d(k2)
    out["straight"], out["elbow2d"], out["reach"] = st2, a2s, reach2
    for j, (s, e, w) in enumerate(ARMS.values()):
        a3 = elbow_angle(k3, s, e, w)
        out["phantom"][..., j] = st2[..., j] & (a3 < BENT_3D_DEG)
        out["elbow3d"][..., j], out["score"][..., j] = a3, np.nanmin(k2[..., [s, e, w], 2], axis=-1)
    np.savez_compressed(d / f"xcheck_{MODEL3D}.npz", **out)
    # how often, and how much of the 3D "bent straight arm" it explains
    seen = np.isfinite(out["elbow3d"]) & np.isfinite(out["elbow2d"])
    bent3 = seen & (out["elbow3d"] < BENT_3D_DEG)
    return {"window": wid, "arm_frames": int(seen.sum()), "straight_2d_full_reach": int(out["straight"].sum()),
            "phantom": int(out["phantom"].sum()),
            "phantom_share_of_straight": round(float(out["phantom"].sum() / max(out["straight"].sum(), 1)), 3),
            "phantom_share_of_3d_bent": round(float(out["phantom"].sum() / max(bent3.sum(), 1)), 3),
            "median_3d_elbow_when_phantom": round(float(np.nanmedian(out["elbow3d"][out["phantom"]])), 1)
            if out["phantom"].any() else None}


def main() -> None:
    only = set(sys.argv[1:])
    for clip, start, end, _ in load_windows():
        wid = window_id(clip, start, end)
        need = [work_root() / wid / f for f in (f"pose_{MODEL2D}.npz", f"pose_{MODEL3D}.npz", f"eval_{MODEL3D}.json")]
        if (only and wid not in only) or not all(p.exists() for p in need):
            continue
        print(json.dumps(crosscheck(wid)))


if __name__ == "__main__":
    main()
