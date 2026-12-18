"""Fit the MHR body (the human model inside SAM 3D Body) to a joint sequence, so clean or generated
skeleton motion can be shown as a person instead of a stick figure.

The fit matches bone DIRECTIONS (shoulder->elbow, elbow->wrist, hip->knee, knee->ankle and the torso
sides), not positions, so the target's bone lengths do not have to equal the neutral body's. It starts
from given MHR parameters (the dancer's own estimate, or for generated motion the reference dancer's
nearest real pose), which keeps everything the target does not decide (arm twist, hands, spine
curvature) human. Parameters are optimised with Adam through the differentiable MHR forward pass, with
a pull towards the start parameters and a small temporal smoothness term.

usage (sam3d group, PYTHONPATH=<sam-3d-body repo>):
  python mhr_fit.py <window id> [--member N] [--from s --to s] [--out compare.mp4]
    renders: source crop | SAM 3D Body as estimated | MHR fitted to the notation playback (notation.py)
"""

from __future__ import annotations

import argparse
import subprocess
import sys

import numpy as np

from avatar import WRIST_PARAMS  # straight wrists (see avatar.py)
from clips import work_root
from run_pose import G_MAP

CAM_TO_MODEL = np.array([1.0, -1.0, -1.0])  # kp3d (camera: y down, z away) -> MHR model frame (y up)
FIT_BONES = [(5, 7, 2.0), (7, 9, 2.0), (6, 8, 2.0), (8, 10, 2.0),  # arms weigh double: they carry cheer shapes
             (11, 13, 1.0), (13, 15, 1.0), (12, 14, 1.0), (14, 16, 1.0),
             (5, 6, 1.0), (11, 12, 1.0), (5, 11, 1.0), (6, 12, 1.0)]
PRIOR_W = 1e-3  # pull towards the start parameters
SMOOTH_W = 2e-3  # second difference of the parameters over frames
CHUNK = 240


# the parameters that move the elbow / wrist points but neither the head, hips, knees nor ankles (same search):
# right arm 24-30, left arm 34-40, two shoulder-girdle ones; with the wrists, the only ones a canonical arm fit may
# change (fitting everything let the spine fold over to meet the arm targets)
ARM_PARAMS = [24, 25, 26, 27, 28, 29, 30, 34, 35, 36, 37, 38, 39, 40, 126, 127, *WRIST_PARAMS]


def fit_sequence(body, targets: np.ndarray, g0: np.ndarray, b0: np.ndarray, iters: int = 160, lr: float = 0.02,
                 valid: np.ndarray | None = None, free: list[int] | None = None) -> tuple[np.ndarray, np.ndarray]:
    """targets (F, 17, 3) in the MHR model frame; g0 (F, 3), b0 (F, 133) start parameters.
    Returns fitted (global_rot, body_pose). Frames with valid=False keep the start parameters' influence
    only (no bone term). free: only these body_pose parameters change (the root rotation stays too)."""
    import torch
    dev = body.device
    F = len(targets)
    g_out, b_out = g0.copy(), b0.copy()
    gm = torch.tensor(G_MAP[:17], device=dev)
    for s in range(0, F, CHUNK):
        sl = slice(s, min(F, s + CHUNK))
        n = sl.stop - sl.start
        T = torch.tensor(np.nan_to_num(targets[sl]), dtype=torch.float32, device=dev)
        vm = torch.tensor(np.ones(n) if valid is None else valid[sl].astype(float), dtype=torch.float32, device=dev)
        gi = torch.tensor(g0[sl], dtype=torch.float32, device=dev)
        bi = torch.tensor(b0[sl], dtype=torch.float32, device=dev)
        g = gi.clone().requires_grad_(True)
        b = bi.clone().requires_grad_(True)
        z = lambda k, n=n: torch.zeros(n, k, device=dev)
        opt = torch.optim.Adam([g, b], lr=lr)
        for _ in range(iters):
            _, kp = body.head.mhr_forward(global_trans=z(3), global_rot=g, body_pose_params=b, hand_pose_params=None,
                                          scale_params=z(body.head.scale_comps.shape[0]), shape_params=z(45),
                                          expr_params=z(72), return_keypoints=True)
            k = kp[:, gm]
            loss = 0.0
            for a_, c_, w in FIT_BONES:
                cs = torch.nn.functional.cosine_similarity(k[:, c_] - k[:, a_], T[:, c_] - T[:, a_], dim=-1)
                loss = loss + w * ((1 - cs) * vm).sum() / vm.sum().clamp(min=1)
            loss = loss + PRIOR_W * ((b - bi) ** 2).mean() + PRIOR_W * ((g - gi) ** 2).mean()
            if n >= 3:
                loss = loss + SMOOTH_W * ((b[2:] - 2 * b[1:-1] + b[:-2]) ** 2).mean()
                loss = loss + SMOOTH_W * ((g[2:] - 2 * g[1:-1] + g[:-2]) ** 2).mean()
            opt.zero_grad()
            loss.backward()
            opt.step()
            if free is not None:
                with torch.no_grad():
                    keep = torch.ones(b.shape[1], dtype=torch.bool, device=dev)
                    keep[free] = False
                    b[:, keep] = bi[:, keep]
                    g.copy_(gi)
        g_out[sl], b_out[sl] = g.detach().cpu().numpy(), b.detach().cpu().numpy()
    return g_out, b_out


def member_params(S: dict, m: int, model: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The member's stored MHR parameters per frame (stitched like members_from_tracks), gaps filled,
    de-spiked and lightly smoothed (root rotation as rotations: avatar.smooth_global_rot; joint parameters:
    avatar.smooth_params). Returns (global_rot, body_pose, valid)."""
    from avatar import smooth_global_rot, smooth_params
    z = np.load(S["d"] / f"pose_{model.replace('+stab', '')}.npz")
    G, B = z["mhr_global_rot"], z["mhr_body_pose_params"]
    col = np.full(len(G), -1)
    pieces = S.get("member_pieces")
    if pieces is not None and m < len(pieces):
        for cc, fr in pieces[m]:
            if not fr:
                continue
            idx = np.fromiter(fr, dtype=np.intp, count=len(fr))
            idx = idx[(idx >= 0) & (idx < len(G))]
            if len(idx):
                ok_c = ~np.isnan(z["kp3d"][idx, cc, 0, 0])
                col[idx[ok_c]] = cc
    else:
        for cc in S["member_cols"][m]:
            col[~np.isnan(z["kp3d"][:, cc, 0, 0])] = cc
    ok = col >= 0
    g = np.full((len(G), 3), np.nan, np.float32)
    b = np.full((len(G), B.shape[2]), np.nan, np.float32)
    g[ok], b[ok] = G[ok, col[ok]], B[ok, col[ok]]
    valid = ok & ~np.isnan(g[:, 0])
    if "filled" in S:
        valid &= ~np.asarray(S["filled"][m], bool)
    return smooth_global_rot(g, valid), smooth_params(b, valid), valid


def place(verts: np.ndarray, kp: np.ndarray, up: np.ndarray, track: np.ndarray | None = None) -> np.ndarray:
    """Model-frame vertices -> scene: camera tilt removed (dancer's median up = +y), hips centred with a
    slow track (keeps sway and travel within the frame), lowest point of the sequence on the floor.

    `track` (default `kp`) gives the keypoints whose hip midpoint defines the slow track, so a deliberate
    root offset baked into `verts`/`kp` (phrase-join alignment) is kept instead of being smoothed away."""
    from scipy.ndimage import uniform_filter1d
    y = up / np.linalg.norm(up)
    x = np.array([1.0, 0.0, 0.0]) - y[0] * y
    x /= np.linalg.norm(x)
    zax = np.cross(x, y)
    R = np.stack([x, y, zax])
    v = np.einsum("ij,fvj->fvi", R, verts)
    k = np.einsum("ij,fvj->fvi", R, kp if track is None else track)
    hip = (k[:, 9] + k[:, 10]) / 2
    slow = uniform_filter1d(hip, size=31, axis=0, mode="nearest")
    v[..., 0] -= slow[:, None, 0]
    v[..., 2] -= slow[:, None, 2]
    v[..., 1] -= np.percentile(v[..., 1].min(axis=1), 5)
    return v


def main() -> None:
    import os

    import cv2

    from avatar import MHRBody, Renderer
    from notation import notate_session, source_row
    from pilot_eval import load_session
    ap = argparse.ArgumentParser()
    ap.add_argument("window")
    ap.add_argument("--member", type=int, default=None)
    ap.add_argument("--from", dest="t_from", type=float, default=None)
    ap.add_argument("--to", dest="t_to", type=float, default=None)
    ap.add_argument("--out", default=None)
    ap.add_argument("--canon", action="store_true", help="fit the canonical playback of cheer_canon.py instead")
    a = ap.parse_args()
    row = source_row(a.window)
    audio = os.path.join(os.environ.get("KC_MEDIA_ROOT", "."), row["audio"].replace("\\", os.sep))
    S = load_session(a.window, row["model"], audio, row["members"])
    m = (a.member or row["ref"] or 1) - 1
    if a.canon:
        from cheer_canon import canonical_arms, decode_member
        from notation import rebuild
        dec = decode_member(S, m)
        res = {"clean": rebuild(S["k3"][:, m], canonical_arms(S, m, dec["paths"])),
               "counts": [dict(c, L={"shape": c["L"]}, R={"shape": c["R"]}) for c in dec["counts"]]}
    else:
        res = notate_session(S, [m])[m]
    t = S["t"]
    sel = np.ones(len(t), bool)
    if a.t_from is not None:
        sel &= t >= a.t_from
    if a.t_to is not None:
        sel &= t <= a.t_to
    idx = np.where(sel)[0]
    body = MHRBody()
    g0, b0, valid = member_params(S, m, row["model"])
    g0, b0, valid = g0[idx], b0[idx], valid[idx]
    tgt = res["clean"][idx, :17] * CAM_TO_MODEL
    ok = np.isfinite(tgt).all(axis=(1, 2)) & np.isfinite(g0).all(1)
    g0 = np.where(np.isfinite(g0), g0, 0)
    b0 = np.where(np.isfinite(b0), b0, 0)
    b_start = b0.copy()
    if a.canon:
        b_start[:, WRIST_PARAMS] = 0.0  # cheer canon: the wrist is straight (fist on the hip, T to the fingertips)
    g1, b1 = fit_sequence(body, tgt, g0, b_start, valid=ok, free=ARM_PARAMS if a.canon else None)
    v_raw, k_raw = body.posed(g0, b0, straight_wrists=False)  # the estimate as it came
    v_fit, k_fit = body.posed(g1, b1)
    up = np.median((k_raw[:, 5] + k_raw[:, 6]) / 2 - (k_raw[:, 9] + k_raw[:, 10]) / 2, axis=0)
    v_raw, v_fit = place(v_raw, k_raw, up), place(v_fit, k_fit, up)
    # check: arm bone angle between the fitted body and the clean targets
    errs = []
    for a_, c_, _ in FIT_BONES[:4]:
        d1 = k_fit[:, G_MAP[c_]] - k_fit[:, G_MAP[a_]]
        d2 = tgt[:, c_] - tgt[:, a_]
        cs = (d1 * d2).sum(-1) / (np.linalg.norm(d1, axis=-1) * np.linalg.norm(d2, axis=-1) + 1e-9)
        errs.append(np.degrees(np.arccos(np.clip(cs[ok], -1, 1))))
    print(f"fit: arm bones within {np.median(np.concatenate(errs)):.1f} deg of the clean playback (median), "
          f"90th pct {np.percentile(np.concatenate(errs), 90):.1f}")
    out = a.out or str(work_root() / "notation" / f"{a.window}_m{m + 1}_mesh.mp4")
    size = 480
    r = Renderer(body.faces, width=size, height=size, eye=(0, 1.0, 5.2), target=(0, 0.9, 0))
    z = np.load(S["d"] / f"pose_{row['model']}.npz")
    kp2 = z["kp"]
    counts = res["counts"]
    ct = np.array([c["t"] for c in counts])
    tmp = out + ".avi"
    vw = cv2.VideoWriter(tmp, cv2.VideoWriter_fourcc(*"MJPG"), S["fps"], (size * 3, size))
    for j, fi in enumerate(idx):
        img = cv2.imread(str(S["d"] / "frames" / f"{fi:06d}.jpg"))
        live = [c for c in S["member_cols"][m] if not np.isnan(kp2[fi, c, 0, 0])]
        crop = np.zeros((size, size, 3), np.uint8)
        if live:
            kk = kp2[fi, live[-1], :17, :2]
            cx, cy = np.nanmean(kk[:, 0]), np.nanmean(kk[:, 1])
            h = (np.nanmax(kk[:, 1]) - np.nanmin(kk[:, 1])) * 1.5 + 60
            pad = 400
            P = cv2.copyMakeBorder(img, pad, pad, pad, pad, cv2.BORDER_CONSTANT)
            y0, x0 = int(cy - h / 2) + pad, int(cx - h / 2) + pad
            crop = cv2.resize(P[y0:y0 + int(h), x0:x0 + int(h)], (size, size))
        cv2.putText(crop, f"{t[fi]:6.2f}s  video", (10, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2, cv2.LINE_AA)
        A = r.frame([(v_raw[j], False)])
        B = r.frame([(v_fit[j], False)], color=(0.72, 0.80, 0.90))
        cv2.putText(A, "3D estimate as is", (10, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (60, 60, 60), 1, cv2.LINE_AA)
        cv2.putText(B, "canonical (cheer shapes)" if a.canon else "cleaned (held shapes snapped)", (10, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (60, 60, 60), 1, cv2.LINE_AA)
        i = int(np.argmin(np.abs(ct - t[fi]))) if len(ct) else -1
        if i >= 0 and abs(ct[i] - t[fi]) < 0.2:
            c = counts[i]
            lab = f"{c['bar']}-{c['count']}  L {c['L']['shape'] if c['L'] else '-'} / R {c['R']['shape'] if c['R'] else '-'}"
            cv2.putText(B, lab, (10, size - 16), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (60, 60, 60), 1, cv2.LINE_AA)
        vw.write(np.hstack([crop, A, B]))
    vw.release()
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "24",
                    out], check=True)
    os.remove(tmp)
    print(out)


if __name__ == "__main__":
    sys.exit(main())
