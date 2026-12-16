"""Explainable 2D arm-shape reader from whole-body image keypoints (RTMW-x, KC 25-point layout).

When 3D pose is missing or masked at a count (occlusion, dark stage), a dancer's silhouette in 2D can
still tell basic cheer shapes ("hand at waist with elbow out -> hand on hip", "straight horizontal arm ->
T side", etc.). Rules were set on valid 3D counts of the tutorial windows plus clip-54, and tested on
held-out windows clip-76 and clip-37 without further tuning.

Classes:
  hand on hip, down, T side, up, low diagonal out, high diagonal out, front/across (ambiguous), unknown.

Only classes with held-out precision >= 0.85 are placed in `FILL_CLASSES` for filling unobserved 3D counts.
"""

from __future__ import annotations

import argparse
from collections import Counter

import numpy as np

from clips import media_root
from notation import source_row
from pilot_eval import HAND, L_ELB, L_HIP, L_SHO, L_WRI, R_ELB, R_HIP, R_SHO, R_WRI, load_session

CLASSES_2D = (
    "hand on hip",
    "down",
    "T side",
    "up",
    "low diagonal out",
    "high diagonal out",
    "front/across",
    "unknown",
)

# Only classes with held-out (clip-76 + clip-37, N=7047 valid 3D arm-counts incl. moving) 3-frame-hold
# precision >= 0.85 may fill unobserved 3D counts:
#   hand on hip 0.989 (796/805), T side 0.918 (134/146), high diagonal out 0.947 (90/95),
#   low diagonal out 0.960 (386/402), up 0.961 (73/76).
# Excluded: down 0.217 (5/23), front/across 0.255 (127/499, ambiguous).
FILL_CLASSES: frozenset[str] = frozenset({
    "hand on hip",
    "T side",
    "high diagonal out",
    "low diagonal out",
    "up",
})

# Rule thresholds (tuned on tutorial windows + clip-54 only; normalised by shoulder width sw and torso length th)
MIN_SCORE = 0.50          # minimum RTMW-x confidence on torso (L/R sho, L/R hip) and arm (sho, elb, wri)
HAND_MIN_SCORE = 0.30     # hand keypoints used when confident, else fallback to wrist
FRONTAL_MIN = 0.45        # sw / th above which the dancer faces front enough for body-plane straight arms
HIP_SW_MIN = 0.30         # hand-on-hip silhouette stays readable under mild torso turns
UP_DOWN_SW_MIN = 0.38     # vertical arms (up / down) stay readable under mild torso turns

COARSE_TARGET = {
    "hand on hip": "hand on hip",
    "down": "down",
    "T side": "T side",
    "up": "up",
    "low diagonal out": "low diagonal out",
    "high diagonal out": "high diagonal out",
    "front": "front/across",
    "front high": "front/across",
    "front low": "front/across",
    "across": "front/across",
    "across high": "front/across",
    "across low": "front/across",
}


def coarse_target(label_3d: str) -> str:
    """Map a full cheer_canon VOCAB label to the coarse 2D evaluation classes (or other_fold / moving)."""
    if label_3d in COARSE_TARGET:
        return COARSE_TARGET[label_3d]
    return "moving" if label_3d == "moving" else "other_fold"


def arm_features_2d(k2: np.ndarray, side: str) -> dict[str, np.ndarray]:
    """Per-frame 2D geometric features for one arm (`k2`: `(F, 25, 3)` x, y, score).

    Uses an image-plane torso frame: `u_up` from hip centre to shoulder centre (length `th`),
    `u_out` along the shoulder line perpendicular to `u_up` pointing outward for `side` (width `sw`).
    """
    pts = np.asarray(k2, dtype=float)
    s_i, e_i, w_i, h_i = (L_SHO, L_ELB, L_WRI, L_HIP) if side == "L" else (R_SHO, R_ELB, R_WRI, R_HIP)
    hand_idx = HAND[w_i]
    sgn = 1.0 if side == "L" else -1.0

    lsho, rsho = pts[:, L_SHO, :2], pts[:, R_SHO, :2]
    lhip, rhip = pts[:, L_HIP, :2], pts[:, R_HIP, :2]
    sho, elb, wri, hip = pts[:, s_i, :2], pts[:, e_i, :2], pts[:, w_i, :2], pts[:, h_i, :2]

    sc_torso = np.minimum(np.minimum(pts[:, L_SHO, 2], pts[:, R_SHO, 2]),
                          np.minimum(pts[:, L_HIP, 2], pts[:, R_HIP, 2]))
    sc_arm = np.minimum(np.minimum(pts[:, s_i, 2], pts[:, e_i, 2]), pts[:, w_i, 2])
    min_sc = np.minimum(sc_torso, sc_arm)

    # Hand centre from confident hand keypoints, falling back to wrist
    hp = pts[:, hand_idx, :]
    h_ok = np.isfinite(hp[..., 0]) & np.isfinite(hp[..., 1]) & (hp[..., 2] >= HAND_MIN_SCORE)
    h_cnt = h_ok.sum(axis=1)
    h_sum = np.where(h_ok[..., None], np.nan_to_num(hp[..., :2], nan=0.0), 0.0).sum(axis=1)
    hand = np.where((h_cnt > 0)[:, None], h_sum / np.maximum(h_cnt, 1)[:, None], wri)

    sc_c = (lsho + rsho) / 2.0
    hc_c = (lhip + rhip) / 2.0
    up_v = sc_c - hc_c
    th = np.linalg.norm(up_v, axis=-1)
    u_up = up_v / np.maximum(th, 1e-6)[:, None]

    sho_v = lsho - rsho
    sw = np.linalg.norm(sho_v, axis=-1)
    ex_v = sho_v - (sho_v * u_up).sum(-1, keepdims=True) * u_up
    ex = ex_v / np.maximum(np.linalg.norm(ex_v, axis=-1), 1e-6)[:, None]
    u_out = sgn * ex

    def proj(v: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        return (v * u_out).sum(-1), (v * u_up).sum(-1)

    wx, wy = proj(wri - sho)
    ex_, _ = proj(elb - sho)
    _, why = proj(wri - hip)

    va, vb = sho - elb, wri - elb
    ca = (va * vb).sum(-1) / (np.linalg.norm(va, axis=-1) * np.linalg.norm(vb, axis=-1) + 1e-9)
    elb_deg = np.degrees(np.arccos(np.clip(ca, -1.0, 1.0)))

    th_safe = np.maximum(th, 1e-6)
    sw_safe = np.maximum(sw, 1e-6)
    return {
        "min_sc": min_sc,
        "sw_th": sw / th_safe,
        "reach_th": np.linalg.norm(wri - sho, axis=-1) / th_safe,
        "elb_deg": elb_deg,
        "el_deg": np.degrees(np.arctan2(wy, wx)),
        "wx_sw": wx / sw_safe,
        "ex_sw": ex_ / sw_safe,
        "elb_out_wri_sw": (ex_ - wx) / sw_safe,
        "why_th": why / th_safe,
        "wri_hip_th": np.linalg.norm(wri - hip, axis=-1) / th_safe,
        "hand_hip_th": np.linalg.norm(hand - hip, axis=-1) / th_safe,
    }


def classify_2d_arms(k2: np.ndarray, side: str) -> list[str]:
    """Per-frame 2D shape class for one arm (`k2`: `(F, 25, 3)`)."""
    f = arm_features_2d(k2, side)
    n = len(f["min_sc"])
    pred = np.full(n, "unknown", dtype=object)
    ok = (
        np.isfinite(f["min_sc"]) & (f["min_sc"] >= MIN_SCORE)
        & np.isfinite(f["el_deg"]) & np.isfinite(f["sw_th"])
    )

    # 1. Hand on hip: hand/wrist at waist, elbow bent and pointing outward past the wrist
    is_hip = (
        ok
        & (f["sw_th"] >= HIP_SW_MIN)
        & (f["hand_hip_th"] <= 0.45)
        & (f["wri_hip_th"] <= 0.55)
        & (f["why_th"] >= 0.12) & (f["why_th"] <= 0.52)
        & (f["elb_deg"] <= 145.0)
        & (f["elb_out_wri_sw"] >= 0.05)
        & (f["ex_sw"] >= 0.08)
    )
    pred[is_hip] = "hand on hip"

    # 2. Straight arms in the body plane (frontal torso + straight elbow + full image reach)
    rem = ok & (pred == "unknown")
    is_frontal = f["sw_th"] >= FRONTAL_MIN
    is_straight = (f["elb_deg"] >= 150.0) & (f["reach_th"] >= 0.78)

    pred[rem & is_frontal & is_straight & (f["el_deg"] >= -15.0) & (f["el_deg"] <= 12.0)] = "T side"

    rem = ok & (pred == "unknown")
    pred[rem & is_frontal & is_straight & (f["el_deg"] >= 28.0) & (f["el_deg"] <= 60.0)] = "high diagonal out"

    rem = ok & (pred == "unknown")
    pred[
        rem & is_frontal & is_straight
        & (f["el_deg"] >= -58.0) & (f["el_deg"] <= -28.0)
        & (f["reach_th"] >= 0.82)
        & (f["hand_hip_th"] >= 0.70)
    ] = "low diagonal out"

    # 3. Vertical straight arms (up / down)
    rem = ok & (pred == "unknown")
    pred[
        rem & (f["sw_th"] >= UP_DOWN_SW_MIN)
        & (f["elb_deg"] >= 135.0)
        & (f["reach_th"] >= 0.72)
        & (f["el_deg"] >= 76.0) & (f["el_deg"] <= 112.0)
        & (f["why_th"] >= 1.60)
    ] = "up"

    rem = ok & (pred == "unknown")
    pred[
        rem & (f["sw_th"] >= UP_DOWN_SW_MIN)
        & (f["elb_deg"] >= 155.0)
        & (f["reach_th"] >= 0.85)
        & (f["el_deg"] >= -102.0) & (f["el_deg"] <= -72.0)
        & (f["why_th"] <= 0.12)
        & (f["elb_out_wri_sw"] <= 0.15)
    ] = "down"

    # 4. Front / across (ambiguous in 2D): straight arm crossing body, foreshortened, or side-on torso
    rem = ok & (pred == "unknown")
    pred[
        rem & (f["elb_deg"] >= 145.0) & (
            (f["wx_sw"] < -0.15)
            | ((f["reach_th"] < 0.75) & (f["reach_th"] >= 0.35))
            | ((f["sw_th"] < FRONTAL_MIN) & (f["reach_th"] >= 0.60))
        )
    ] = "front/across"

    return pred.tolist()


def classify_2d_arm(k2_frame: np.ndarray, side: str) -> str:
    """Single-frame convenience wrapper (`k2_frame`: `(25, 3)`)."""
    return classify_2d_arms(np.asarray(k2_frame, dtype=float)[None], side)[0]


def hold_label_2d(frame_labels: list[str], fi: int) -> str:
    """Count-level 2D hold label at landing frame `fi`: requires the shape to hold on `fi-1, fi, fi+1`."""
    if fi <= 0 or fi + 1 >= len(frame_labels):
        return "unknown"
    lab = frame_labels[fi]
    if lab != "unknown" and frame_labels[fi - 1] == lab and frame_labels[fi + 1] == lab:
        return lab
    return "unknown"


def _print_eval(title: str, pairs: list[tuple[str, str]]) -> None:
    y_true = [a for a, _ in pairs]
    y_pred = [b for _, b in pairs]
    print(f"\n=== {title} (N={len(pairs)}) ===")
    print(f"{'Class':20s} {'True':>6s} {'Pred':>6s} {'TP':>6s} {'Prec':>7s} {'Rec':>7s}")
    for c in ("hand on hip", "T side", "high diagonal out", "low diagonal out", "up", "down", "front/across"):
        tp = sum(a == c and b == c for a, b in pairs)
        tr = sum(a == c for a in y_true)
        pr = sum(b == c for b in y_pred)
        prec = tp / pr if pr else 0.0
        rec = tp / tr if tr else 0.0
        mark = " PASS" if pr >= 5 and prec >= 0.85 else ""
        print(f"{c:20s} {tr:6d} {pr:6d} {tp:6d} {prec:7.3f} {rec:7.3f}{mark}")

    # Confusion matrix (rows = true 3D coarse class, cols = predicted 2D class)
    row_labels = ["hand on hip", "T side", "high diagonal out", "low diagonal out", "up", "down",
                  "front/across", "other_fold", "moving"]
    col_labels = ["hand on hip", "T side", "high diagonal out", "low diagonal out", "up", "down",
                  "front/across", "unknown"]
    short = {"hand on hip": "hip", "T side": "T", "high diagonal out": "hiD", "low diagonal out": "loD",
             "up": "up", "down": "dn", "front/across": "f/a", "other_fold": "oth", "moving": "mov", "unknown": "unk"}
    cm = Counter(pairs)
    print("\nConfusion matrix (rows=3D target, cols=2D pred):")
    header = f"{'3D \\ 2D':18s}" + "".join(f"{short[c]:>6s}" for c in col_labels) + f"{'Total':>7s}"
    print(header)
    for r in row_labels:
        tot = sum(cm[(r, c)] for c in col_labels)
        if tot == 0:
            continue
        vals = "".join(f"{cm[(r, c)]:6d}" for c in col_labels)
        print(f"{r:18s}{vals}{tot:7d}")


def evaluate_windows(wids: list[str]) -> None:
    import form_checks
    from cheer_canon import arm_evidence, decode_member, member_2d

    all_single: list[tuple[str, str]] = []
    all_hold: list[tuple[str, str]] = []
    for wid in wids:
        try:
            row = source_row(wid)
            S = load_session(wid, row["model"], str(media_root() / row["audio"].replace("\\", "/")), row["members"])
        except SystemExit:
            S = form_checks.session(wid, "sam3d-body-fast+stab")
        reach = max(1, round(0.14 * S["fps"]))
        w_single: list[tuple[str, str]] = []
        w_hold: list[tuple[str, str]] = []
        for m in range(S["M"]):
            ev = arm_evidence(S, m)
            dec = decode_member(S, m)
            k2 = member_2d(S, m)
            if k2 is None:
                continue
            p2 = {side: classify_2d_arms(k2, side) for side in "LR"}
            for rec in dec["counts"]:
                fi = rec["fi"]
                lo, hi = max(0, fi - reach), min(len(S["t"]), fi + reach + 1)
                for side in "LR":
                    if not ev[side]["ok"][lo:hi].any():
                        continue
                    gt = coarse_target(rec[side])
                    w_single.append((gt, p2[side][fi]))
                    w_hold.append((gt, hold_label_2d(p2[side], fi)))
        _print_eval(f"{wid} — Single frame (ALL valid 3D incl moving)", w_single)
        _print_eval(f"{wid} — 3-frame hold (ALL valid 3D incl moving)", w_hold)
        all_single.extend(w_single)
        all_hold.extend(w_hold)
    if len(wids) > 1:
        _print_eval("POOLED HELD-OUT — Single frame (ALL valid 3D incl moving)", all_single)
        _print_eval("POOLED HELD-OUT — Single frame (held-only 3D, excl moving)",
                    [(a, b) for a, b in all_single if a != "moving"])
        _print_eval("POOLED HELD-OUT — 3-frame hold (ALL valid 3D incl moving)", all_hold)
        _print_eval("POOLED HELD-OUT — 3-frame hold (held-only 3D, excl moving)",
                    [(a, b) for a, b in all_hold if a != "moving"])


def main() -> None:
    ap = argparse.ArgumentParser(description="Evaluate the 2D arm-shape reader against valid 3D labels.")
    ap.add_argument("wids", nargs="+", help="posebench window ids to evaluate")
    args = ap.parse_args()
    evaluate_windows(args.wids)


if __name__ == "__main__":
    main()
