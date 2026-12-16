"""Body-frame 3D pose geometry, 2D occlusion masking, and 2D/3D limb fusion.

Why this exists:
  Every cheerleading evaluator and decoder needs measurements that do not shift with camera angle or
  a dancer's facing. Building a local frame from each dancer's own 3D shoulders and hips gives
  camera-invariant limb directions. Keeping these pure-NumPy primitives in a leaf module (with no
  imports from the rest of posebench) lets `standard_form`, `technique`, `motion_units`, `session_io`,
  and `pilot_eval` share them without circular dependencies.
"""

from __future__ import annotations

import numpy as np

# KC 25-point layout: COCO-17, then left hand (thumb tip, index MCP, middle tip, pinky MCP), right hand.
L_SHO, R_SHO, L_ELB, R_ELB, L_WRI, R_WRI = 5, 6, 7, 8, 9, 10
L_HIP, R_HIP, L_KNE, R_KNE, L_ANK, R_ANK = 11, 12, 13, 14, 15, 16
L_MID, R_MID = 19, 23  # middle finger tips
NOSE, L_EAR, R_EAR = 0, 3, 4

# segment name -> (from, to); the mirror partner swaps L/R
SEGMENTS = {
    "L upper arm": (L_SHO, L_ELB), "L forearm": (L_ELB, L_WRI), "L hand": (L_WRI, L_MID),
    "R upper arm": (R_SHO, R_ELB), "R forearm": (R_ELB, R_WRI), "R hand": (R_WRI, R_MID),
    "L thigh": (L_HIP, L_KNE), "L shin": (L_KNE, L_ANK),
    "R thigh": (R_HIP, R_KNE), "R shin": (R_KNE, R_ANK),
}
MIRROR = {k: (k.replace("L ", "R ") if k.startswith("L ") else k.replace("R ", "L ")) for k in SEGMENTS}

BODY_LIMBS = [(5, 7), (7, 9), (6, 8), (8, 10), (11, 13), (13, 15), (12, 14), (14, 16), (5, 6), (11, 12), (5, 11), (6, 12)]
BODY_RADIUS = 0.22  # limb thickness incl. costume, in torso lengths (shoulder centre to hip centre)

FUSE_MIN_SCORE = 0.4  # both ends of a limb at least this confident in the 2D model
FUSE_MIN_LEN = 0.2  # limb at least this long on screen (torso lengths): shorter, its image direction is noise
FUSE_CHAINS = ((L_SHO, L_ELB, L_WRI), (R_SHO, R_ELB, R_WRI), (L_HIP, L_KNE, L_ANK), (R_HIP, R_KNE, R_ANK))
HAND = {L_WRI: list(range(17, 21)), R_WRI: list(range(21, 25))}


def unit(v: np.ndarray) -> np.ndarray:
    """Normalise vectors along the last axis to unit length."""
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def body_frame(k3: np.ndarray) -> np.ndarray:
    """(..., 25, 3) -> rotation (..., 3, 3) whose rows are the dancer's left, up and forward axes."""
    x = unit(k3[..., L_SHO, :] - k3[..., R_SHO, :] + k3[..., L_HIP, :] - k3[..., R_HIP, :])
    up = (k3[..., L_SHO, :] + k3[..., R_SHO, :] - k3[..., L_HIP, :] - k3[..., R_HIP, :]) / 2
    y = unit(up - (up * x).sum(-1, keepdims=True) * x)
    z = np.cross(x, y)
    return np.stack([x, y, z], axis=-2)


def segment_dirs(k3: np.ndarray) -> dict[str, np.ndarray]:
    """Unit direction of every segment in the dancer's body frame, (F, 3) each."""
    R = body_frame(k3)
    out = {}
    for name, (a, b) in SEGMENTS.items():
        d = k3[:, b] - k3[:, a]
        out[name] = unit(np.einsum("fij,fj->fi", R, d))
    return out


def angle(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Angle in degrees between unit vectors along the last axis."""
    return np.degrees(np.arccos(np.clip((a * b).sum(-1), -1, 1)))


def mirrored(dirs: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """Left-right mirror of body-frame segment directions (swaps L/R and flips the left-right x axis)."""
    flip = np.array([-1.0, 1.0, 1.0])
    return {name: dirs[MIRROR[name]] * flip for name in dirs}


def covered_by_bodies(pts: np.ndarray, bodies: np.ndarray) -> np.ndarray:
    """pts (M, J, 2) image points, bodies (P, 17, 2) other people's 2D skeletons -> (M, J, P): point lies on
    that person's body, drawn as thick limbs, the torso quad and the head. NaN points or a skeleton
    without shoulders and hips cover nothing."""
    M, J, P = pts.shape[0], pts.shape[1], bodies.shape[0]
    out = np.zeros((M, J, P), bool)
    if P == 0:
        return out
    torso = np.linalg.norm((bodies[:, 5] + bodies[:, 6]) / 2 - (bodies[:, 11] + bodies[:, 12]) / 2, axis=-1)  # (P,)
    usable = np.isfinite(bodies[:, [5, 6, 11, 12]]).all((1, 2)) & (torso > 1)
    r = BODY_RADIUS * np.where(usable, torso, 0)
    q = pts[:, :, None, :]  # (M, J, 1, 2)
    ok = np.isfinite(pts).all(-1)[:, :, None] & usable[None, None]
    with np.errstate(invalid="ignore"):
        for a, b in BODY_LIMBS:
            A, B = bodies[:, a], bodies[:, b]  # (P, 2)
            ab = B - A
            u = np.clip(((q - A) * ab).sum(-1) / np.maximum((ab * ab).sum(-1), 1e-6), 0, 1)
            dd = np.linalg.norm(q - (A + u[..., None] * ab), axis=-1)
            out |= ok & (dd < r)
        quad = bodies[:, [5, 6, 12, 11]]  # (P, 4, 2) torso polygon (convex)
        cr = []
        for i in range(4):
            e, w = quad[:, (i + 1) % 4] - quad[:, i], q - quad[:, i]
            cr.append(e[:, 0] * w[..., 1] - e[:, 1] * w[..., 0])
        cr = np.stack(cr)
        out |= ok & ((cr > 0).all(0) | (cr < 0).all(0))
        head = np.linalg.norm(q - bodies[:, 0], axis=-1)
        out |= ok & (head < 0.45 * torso)
    return out


def fuse_2d_inplane(k3: np.ndarray, k2: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Limb directions in the image plane from an independent 2D model, depth from the 3D model.

    From a front camera, where an arm points ON the image (up, down, out to the side) is exactly what a
    2D keypoint model sees, and wide sleeves or blur mislead the per-frame 3D model there more than the
    2D one (clip-54: a held T read as an arm overhead for a frame). Only the part the image cannot show,
    how far the limb leans towards / away from the camera, is kept from 3D: each limb is turned about the
    viewing axis until its projection points where the 2D limb points, keeping its 3D length and its
    depth component. Chains are rebuilt from the shoulder / hip outwards (hand points move with the wrist).
    k3 (F, M, 25, 3) camera frame (x right, y down); k2 (F, M, 25, 3) pixels + score, same members.
    Returns (fused k3, (F, M, 4, 2) bool: which limbs were turned)."""
    out = k3.copy()
    used = np.zeros(k3.shape[:2] + (4, 2), bool)
    torso2 = np.linalg.norm((k2[..., L_SHO, :2] + k2[..., R_SHO, :2]) / 2 - (k2[..., L_HIP, :2] + k2[..., R_HIP, :2]) / 2,
                            axis=-1)
    for c, (a, b, e) in enumerate(FUSE_CHAINS):
        for j, (p, q) in enumerate(((a, b), (b, e))):
            v = k3[..., q, :] - k3[..., p, :]
            L = np.linalg.norm(v, axis=-1)
            zc = np.clip(v[..., 2] / np.maximum(L, 1e-9), -1, 1)
            d2 = k2[..., q, :2] - k2[..., p, :2]
            l2 = np.linalg.norm(d2, axis=-1)
            ok = ((np.minimum(k2[..., p, 2], k2[..., q, 2]) >= FUSE_MIN_SCORE) & (l2 >= FUSE_MIN_LEN * torso2)
                  & np.isfinite(L) & np.isfinite(l2))
            u2 = d2 / np.maximum(l2, 1e-9)[..., None]
            r = np.sqrt(1 - zc ** 2)
            nv = np.stack([u2[..., 0] * r, u2[..., 1] * r, zc], -1) * L[..., None]
            new_q = out[..., p, :] + nv
            keep_q = out[..., p, :] + v  # unfused limbs still follow a moved parent
            moved = np.where(ok[..., None], new_q, keep_q) - out[..., q, :]
            out[..., q, :] += moved
            used[..., c, j] = ok
            if j == 0:  # the chain's end and hand points ride along with the middle joint
                out[..., e, :] += moved
            if q in HAND or (j == 0 and e in HAND):
                out[..., HAND[e], :] += moved[..., None, :]
    return out, used
