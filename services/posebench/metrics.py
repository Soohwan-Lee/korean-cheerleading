"""Stage 3: label-free stability metrics on shared tracks (lower is better unless noted).

    uv run python metrics.py [model ...]   -> table + <work_root>/metrics.json

All lengths are divided by the person's box height in that frame, so near and far dancers count alike.
- swap/1k   : limb L/R swap events per 1000 person-frames. A pair (shoulder, elbow, wrist, hip, knee, ankle)
              swaps when matching L->R and R->L across consecutive samples is < 0.5x the cost of keeping
              sides and the two points are >= 0.06 box heights apart. Bodies do not swap sides in 1/15 s.
- blink/1k  : torso orientation blinks: the sign of (left shoulder x - right shoulder x) flips and flips
              back within <= 3 samples while the shoulders are >= 0.06 box heights apart.
- jitter    : median |second difference| of the wrists (box heights per sample^2), confident points only.
- bone CV   : median over tracks of MAD/median of upper-arm, forearm, thigh and shin length / box height.
- drop %    : share of the 13 body points (nose + 12 limbs) with score < 0.3 in person-frames.
- hand %    : share of person-frames with all 8 hand points >= 0.3 (higher = more usable hand data).
- crops/s   : person crops per second of inference (RTX A6000).
"""

from __future__ import annotations

import json
import sys

import numpy as np

from clips import load_windows, window_id, work_root

PAIRS = [(5, 6), (7, 8), (9, 10), (11, 12), (13, 14), (15, 16)]
BODY13 = [0] + list(range(5, 17))
HAND = list(range(17, 25))
BONES = [(5, 7), (6, 8), (7, 9), (8, 10), (11, 13), (12, 14), (13, 15), (14, 16)]
THR = 0.3


def box_heights(wid: str) -> tuple[np.ndarray, np.ndarray]:
    tr = json.loads((work_root() / wid / "tracks.json").read_text())
    tids = sorted({int(r[5]) for f in tr["frames"] for r in f["boxes"]})
    col = {t: i for i, t in enumerate(tids)}
    h = np.full((len(tr["frames"]), len(tids)), np.nan)
    for fi, f in enumerate(tr["frames"]):
        for r in f["boxes"]:
            h[fi, col[int(r[5])]] = r[3] - r[1]
    return h, np.array(tids)


def window_metrics(kp: np.ndarray, h: np.ndarray) -> dict:
    F, T = kp.shape[:2]
    xy, sc = kp[..., :2] / h[..., None, None], kp[..., 2]
    present = ~np.isnan(h)
    pf = int(present.sum())
    swaps = blinks = 0
    jit: list[float] = []
    cvs: list[float] = []
    for t in range(T):
        idx = np.where(present[:, t])[0]
        if len(idx) < 3:
            continue
        p, s = xy[idx, t], sc[idx, t]
        consec = np.diff(idx) == 1
        for a, b in PAIRS:
            ok = consec & (s[:-1, a] >= THR) & (s[:-1, b] >= THR) & (s[1:, a] >= THR) & (s[1:, b] >= THR)
            sep = np.linalg.norm(p[1:, a] - p[1:, b], axis=1) >= 0.06
            keep = np.linalg.norm(p[1:, a] - p[:-1, a], axis=1) + np.linalg.norm(p[1:, b] - p[:-1, b], axis=1)
            swap = np.linalg.norm(p[1:, a] - p[:-1, b], axis=1) + np.linalg.norm(p[1:, b] - p[:-1, a], axis=1)
            swaps += int(np.sum(ok & sep & (swap < 0.5 * keep)))
        # orientation blinks
        dx = p[:, 5, 0] - p[:, 6, 0]
        good = (s[:, 5] >= THR) & (s[:, 6] >= THR) & (np.abs(dx) >= 0.06)
        sg = np.where(good, np.sign(dx), 0)
        i = 0
        while i < len(sg) - 1:
            if sg[i] != 0:
                j = i + 1
                while j < len(sg) and sg[j] == 0:
                    j += 1
                if j < len(sg) and sg[j] == -sg[i]:
                    k = j
                    while k < len(sg) and sg[k] in (0, sg[j]):
                        k += 1
                    if k < len(sg) and sg[k] == sg[i] and (idx[k] - idx[j]) <= 3:
                        blinks += 1
                    i = j
                    continue
            i += 1
        # jitter (wrists) on 3 consecutive confident samples
        for w in (9, 10):
            c = (s[:, w] >= THR)
            three = np.where(c[:-2] & c[1:-1] & c[2:] & (np.diff(idx)[:-1] == 1) & (np.diff(idx)[1:] == 1))[0]
            if len(three):
                acc = p[three + 2, w] - 2 * p[three + 1, w] + p[three, w]
                jit.extend(np.linalg.norm(acc, axis=1).tolist())
        for a, b in BONES:
            ok = (s[:, a] >= THR) & (s[:, b] >= THR)
            if ok.sum() >= 10:
                L = np.linalg.norm(p[ok, a] - p[ok, b], axis=1)
                med = np.median(L)
                if med > 1e-3:
                    cvs.append(float(np.median(np.abs(L - med)) / med))
    # unison spread: per frame, median absolute deviation across members of the four arm segment angles
    # (image plane, degrees). Real member differences are the same for every model, so a lower spread means
    # less estimation error. Frames need >= 4 members with confident arms.
    spread: list[float] = []
    segs = [(5, 7), (7, 9), (6, 8), (8, 10)]
    for fi in range(F):
        cols = np.where(present[fi])[0]
        angs = []
        for t in cols:
            s = sc[fi, t]
            if all(s[a] >= THR and s[b] >= THR for a, b in segs):
                v = [kp[fi, t, b, :2] - kp[fi, t, a, :2] for a, b in segs]
                angs.append([np.degrees(np.arctan2(x[1], x[0])) for x in v])
        if len(angs) >= 4:
            A = np.array(angs)
            med = np.median(A, axis=0)
            dev = np.abs((A - med + 180) % 360 - 180)
            spread.append(float(np.median(dev)))
    body = sc[present][:, BODY13]
    hand = sc[present][:, HAND]
    hand_ok = float(np.mean(np.all(hand >= THR, axis=1))) * 100 if not np.isnan(hand).all() else float("nan")
    return {
        "pf": pf, "swaps": swaps, "blinks": blinks,
        "jit": jit, "cvs": cvs,
        "drop": float(np.mean(np.nan_to_num(body, nan=0.0) < THR)) * 100,
        "hand": hand_ok,
        "spread": spread,
    }


def main() -> None:
    models = sys.argv[1:] or ["rtmpose-l-tta", "rtmw-x", "vitpose-h", "sapiens2-1b"]
    rows, perwin = {}, {}
    for m in models:
        agg = {"spread": [], "pf": 0, "swaps": 0, "blinks": 0, "jit": [], "cvs": [], "drop": [], "hand": [], "crops": 0, "sec": 0.0}
        for clip, s, e, _ in load_windows():
            wid = window_id(clip, s, e)
            f = work_root() / wid / f"pose_{m}.npz"
            if not f.exists():
                continue
            z = np.load(f)
            h, _ = box_heights(wid)
            r = window_metrics(z["kp"], h)
            perwin.setdefault(wid, {})[m] = {
                "swap_per_1k": round(1000 * r["swaps"] / max(r["pf"], 1), 2),
                "blink_per_1k": round(1000 * r["blinks"] / max(r["pf"], 1), 2),
                "drop_pct": round(r["drop"], 2),
                "unison_spread_deg": round(float(np.median(r["spread"])), 2) if r["spread"] else None,
            }
            for k in ("pf", "swaps", "blinks"):
                agg[k] += r[k]
            agg["jit"] += r["jit"]
            agg["cvs"] += r["cvs"]
            agg["spread"] += r["spread"]
            agg["drop"].append(r["drop"] * r["pf"])
            agg["hand"].append((r["hand"], r["pf"]))
            agg["crops"] += r["pf"]
            agg["sec"] += float(z["sec"])
        if not agg["pf"]:
            continue
        hv = [(v, w) for v, w in agg["hand"] if not np.isnan(v)]
        rows[m] = {
            "person_frames": agg["pf"],
            "swap_per_1k": round(1000 * agg["swaps"] / agg["pf"], 2),
            "blink_per_1k": round(1000 * agg["blinks"] / agg["pf"], 2),
            "wrist_jitter_med": round(float(np.median(agg["jit"])), 4) if agg["jit"] else None,
            "bone_cv_med": round(float(np.median(agg["cvs"])), 4) if agg["cvs"] else None,
            "unison_spread_deg": round(float(np.median(agg["spread"])), 2) if agg["spread"] else None,
            "drop_pct": round(sum(agg["drop"]) / agg["pf"], 2),
            "hand_ok_pct": round(sum(v * w for v, w in hv) / sum(w for _, w in hv), 1) if hv else None,
            "crops_per_s": round(agg["crops"] / max(agg["sec"], 1e-6), 1),
        }
    cols = ["person_frames", "swap_per_1k", "blink_per_1k", "wrist_jitter_med", "bone_cv_med", "unison_spread_deg", "drop_pct", "hand_ok_pct", "crops_per_s"]
    print("| model | " + " | ".join(cols) + " |")
    print("|---" * (len(cols) + 1) + "|")
    for m, r in rows.items():
        print(f"| {m} | " + " | ".join(str(r[c]) for c in cols) + " |")
    print()
    for wid, d in perwin.items():
        print(wid, {m: (v["swap_per_1k"], v["blink_per_1k"]) for m, v in d.items()})
    (work_root() / "metrics.json").write_text(json.dumps({"overall": rows, "per_window": perwin}, indent=1))


if __name__ == "__main__":
    main()
