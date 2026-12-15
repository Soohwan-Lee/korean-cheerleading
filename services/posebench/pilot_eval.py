"""Pilot evaluation on 3D pose (Stage E prototype): relation-aware sync, hit timing and hold quality.

usage: python pilot_eval.py <window id> <model> <analysis.json with audio beats> [members]

Everything is measured in a body frame built from each dancer's own 3D shoulders and hips, so the
camera angle and the dancer's facing do not change the numbers. Outputs <window>/eval_<model>.json.

Tolerances are not fixed by hand: the noise floor (how much a still pose jitters) and the team's own
typical spread set the bands, and joint groups get different weights (see TOL below).
"""

from __future__ import annotations

import json
import sys
from itertools import combinations

import numpy as np

from clips import work_root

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
GROUP = {"upper arm": "arms", "forearm": "arms", "hand": "hands", "thigh": "legs", "shin": "legs"}
# Tolerance multipliers relative to the arm band: arms define the cheer shape; hands are small and
# noisier; legs move less and matter less on most counts.
TOL = {"arms": 1.0, "hands": 1.6, "legs": 1.4}


def unit(v: np.ndarray) -> np.ndarray:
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
    return np.degrees(np.arccos(np.clip((a * b).sum(-1), -1, 1)))


def mirrored(dirs: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    flip = np.array([-1.0, 1.0, 1.0])
    return {name: dirs[MIRROR[name]] * flip for name in dirs}


# ---------------------------------------------------------------- members from tracks

def members_from_tracks(kp3: np.ndarray, boxes: dict[int, dict[int, list]], tids, n_members: int | None):
    """Stitch track fragments into members (no time overlap, close in space), keep the n longest."""
    F = kp3.shape[0]
    spans = []
    for j, t in enumerate(tids):
        fr = sorted(boxes[t])
        if len(fr) < 5:
            continue
        spans.append({"cols": [j], "frames": set(fr), "first": fr[0], "last": fr[-1],
                      "start_box": boxes[t][fr[0]], "end_box": boxes[t][fr[-1]]})
    spans.sort(key=lambda s: -len(s["frames"]))
    merged = True
    while merged:
        merged = False
        for a, b in combinations(range(len(spans)), 2):
            A, B = spans[a], spans[b]
            if len(A["frames"] & B["frames"]) > 2:
                continue
            first, second = (A, B) if A["last"] < B["first"] else (B, A)
            if second["first"] - first["last"] > 45:  # > 3 s apart: do not guess
                continue
            e, s = np.array(first["end_box"][:4]), np.array(second["start_box"][:4])
            h = max(e[3] - e[1], s[3] - s[1])
            if np.linalg.norm((e[:2] + e[2:]) / 2 - (s[:2] + s[2:]) / 2) < 0.8 * h:
                first["cols"] += second["cols"]
                first["frames"] |= second["frames"]
                first["last"], first["end_box"] = second["last"], second["end_box"]
                spans.pop(spans.index(second))
                merged = True
                break
    if n_members is None:
        counts = np.bincount([f for s in spans for f in s["frames"]], minlength=F)
        n_members = int(np.median(counts[counts > 0]))
    spans = sorted(spans, key=lambda s: -len(s["frames"]))[:n_members]
    out = np.full((F, len(spans), kp3.shape[2], 3), np.nan, np.float32)
    xs = []
    for m, s in enumerate(spans):
        for c in s["cols"]:
            ok = ~np.isnan(kp3[:, c, 0, 0])
            out[ok, m] = kp3[ok, c]
        xs.append(np.nanmedian([(boxes[tids[c]][f][0] + boxes[tids[c]][f][2]) / 2
                                for c in s["cols"] for f in boxes[tids[c]]]))
    order = np.argsort(xs)  # number members left to right as seen by the camera
    return out[:, order], len(spans)


# ---------------------------------------------------------------- timing

def wrist_speed(k3: np.ndarray, fps: float) -> np.ndarray:
    """Hand speed in torso lengths per second, both wrists, body frame (independent of travel)."""
    R = body_frame(k3)
    torso = np.linalg.norm((k3[:, L_SHO] + k3[:, R_SHO] - k3[:, L_HIP] - k3[:, R_HIP]) / 2, axis=-1)
    v = 0.0
    for w, s in ((L_WRI, L_SHO), (R_WRI, R_SHO)):
        rel = np.einsum("fij,fj->fi", R, k3[:, w] - k3[:, s]) / torso[:, None]
        v = v + np.linalg.norm(np.gradient(rel, axis=0), axis=-1) * fps
    return v / 2


def hit_offsets(speed: np.ndarray, t: np.ndarray, beats: np.ndarray, beat_s: float) -> np.ndarray:
    """For each beat, offset (s) of the arrival: the speed minimum right after a fast phase,
    searched within +-0.5 beat; NaN when the arms were not moving into that beat (no hit)."""
    out = np.full(len(beats), np.nan)
    for i, b in enumerate(beats):
        win = np.where((t >= b - 0.5 * beat_s) & (t <= b + 0.5 * beat_s))[0]
        pre = np.where((t >= b - beat_s) & (t < b))[0]
        if len(win) < 3 or len(pre) < 2 or np.isnan(speed[win]).any():
            continue
        if np.nanmax(speed[pre]) < 1.5:  # torso lengths/s: no real snap into this beat
            continue
        j = win[np.argmin(speed[win])]
        if 0 < j < len(speed) - 1 and not np.isnan(speed[j - 1:j + 2]).any():
            a, b0, c = speed[j - 1], speed[j], speed[j + 1]
            den = a - 2 * b0 + c
            frac = 0.5 * (a - c) / den if den > 1e-9 else 0.0
            out[i] = t[j] + np.clip(frac, -0.5, 0.5) * (t[1] - t[0]) - b
    return out


# ---------------------------------------------------------------- main

def main() -> None:
    wid, model, analysis_path = sys.argv[1:4]
    n_members = int(sys.argv[4]) if len(sys.argv) > 4 else None
    d = work_root() / wid
    z = np.load(d / f"pose_{model}.npz")
    tr = json.loads((d / "tracks.json").read_text())
    fps = float(tr["fps"])
    t0 = float(tr["frames"][0]["t"])
    t = t0 + np.arange(len(tr["frames"])) / fps
    tids = [int(x) for x in z["tids"]]
    boxes: dict[int, dict[int, list]] = {tid: {} for tid in tids}
    for fi, f in enumerate(tr["frames"]):
        for r in f["boxes"]:
            boxes[int(r[5])][fi] = r
    k3, M = members_from_tracks(z["kp3d"], boxes, tids, n_members)

    an = json.loads(open(analysis_path, encoding="utf-8").read())
    beats = np.array(an["audio"]["beats"], float)
    counts = an["audio"]["counts"]
    beat_s = float(np.median(np.diff(beats)))
    beats_in = (beats >= t[0] + beat_s) & (beats <= t[-1] - beat_s)

    dirs = [segment_dirs(k3[:, m]) for m in range(M)]
    mdirs = [mirrored(x) for x in dirs]
    speeds = [wrist_speed(k3[:, m], fps) for m in range(M)]

    # --- noise floor: frame-to-frame direction change while the hands are still (holds)
    still = []
    for m in range(M):
        s = speeds[m]
        calm = max(0.3, float(np.nanpercentile(s, 15))) if np.isfinite(s).any() else 0.3
        for name in ("L upper arm", "R upper arm", "L forearm", "R forearm"):
            a = angle(dirs[m][name][1:], dirs[m][name][:-1])
            ok = (s[1:] < calm) & (s[:-1] < calm) & ~np.isnan(a)
            still.append(a[ok])
    still = np.concatenate(still) if still else np.array([])
    noise = float(np.median(still) * 1.4826 / np.sqrt(2)) if len(still) else float("nan")

    # --- per-count sample index (pose at the beat, i.e. where hits land)
    beat_idx = np.clip(np.round((beats - t0) * fps).astype(int), 0, len(t) - 1)
    bars: dict[int, list[int]] = {}
    for i, c in enumerate(counts):
        if beats_in[i]:
            bars.setdefault(int(c["bar"]), []).append(i)

    def pose_dist(A, B, ia, ib):
        names = [n for n in SEGMENTS if GROUP[n.split(" ", 1)[1]] == "arms"]
        v = [angle(A[n][ia], B[n][ib]) for n in names]
        return float(np.nanmean(v))

    # --- relation discovery per 8-count bar
    relations = []
    for bar, idxs in sorted(bars.items()):
        if len(idxs) < 6:
            continue
        fi = beat_idx[idxs]
        for a, b in combinations(range(M), 2):
            cand = {"same": pose_dist(dirs[a], dirs[b], fi, fi),
                    "mirror": pose_dist(dirs[a], mdirs[b], fi, fi)}
            for lag in (1, 2):
                ok = fi + int(round(lag * beat_s * fps)) < len(t)
                if ok.sum() >= 5:
                    cand[f"b +{lag} count"] = pose_dist(dirs[a], dirs[b], fi[ok], fi[ok] + int(round(lag * beat_s * fps)))
                    cand[f"a +{lag} count"] = pose_dist(dirs[b], dirs[a], fi[ok], fi[ok] + int(round(lag * beat_s * fps)))
            best = min(cand, key=lambda k: cand[k] if not np.isnan(cand[k]) else 1e9)
            relations.append({"bar": bar, "a": a + 1, "b": b + 1, "relation": best,
                              "residual_deg": round(cand[best], 1),
                              "same_deg": round(cand["same"], 1), "mirror_deg": round(cand["mirror"], 1)})

    # --- deviation from the relation-aligned group at each count (same or mirror only for now)
    dev = {n: np.full((len(beats), M), np.nan) for n in SEGMENTS}
    for i in np.where(beats_in)[0]:
        f = beat_idx[i]
        bar = int(counts[i]["bar"])
        rel = {(r["a"] - 1, r["b"] - 1): r["relation"] for r in relations if r["bar"] == bar}
        for m in range(M):
            for n in SEGMENTS:
                others = []
                for o in range(M):
                    if o == m:
                        continue
                    r = rel.get((min(m, o), max(m, o)), "same")
                    if r == "same":
                        others.append(dirs[o][n][f])
                    elif r == "mirror":
                        others.append(mdirs[o][n][f])
                if len(others) >= 2:
                    ref = unit(np.nanmedian(np.array(others), axis=0))
                    dev[n][i, m] = angle(dirs[m][n][f], ref)

    # --- tolerance bands from data: the team's typical arm spread and the noise floor
    arm_dev = np.concatenate([dev[n][beats_in].ravel() for n in SEGMENTS if GROUP[n.split(" ", 1)[1]] == "arms"])
    arm_dev = arm_dev[~np.isnan(arm_dev)]
    typical = float(np.percentile(arm_dev, 50)) if len(arm_dev) else float("nan")
    ok_band = max(10.0, 3 * noise, typical)  # inside: counts as matching
    off_band = max(20.0, 2 * ok_band)        # beyond: clearly a different arm position
    bands = {g: (ok_band * k, off_band * k) for g, k in TOL.items()}

    # --- hit timing per member
    offsets = np.stack([hit_offsets(speeds[m], t, beats, beat_s) for m in range(M)], axis=1)  # (B, M)
    group_off = np.nanmedian(offsets, axis=1)

    report = {"window": wid, "model": model, "members": M, "fps": fps, "beat_s": round(beat_s, 4),
              "bpm": round(60 / beat_s, 1), "noise_deg": round(noise, 2), "typical_arm_dev_deg": round(typical, 1),
              "bands_deg": {g: [round(a, 1), round(b, 1)] for g, (a, b) in bands.items()},
              "members_summary": [], "per_count": [], "relations": relations}
    for m in range(M):
        segs = {}
        for n in SEGMENTS:
            v = dev[n][beats_in, m]
            v = v[~np.isnan(v)]
            lo, hi = bands[GROUP[n.split(" ", 1)[1]]]
            segs[n] = {"median_deg": round(float(np.median(v)), 1) if len(v) else None,
                       "off_counts": int((v > hi).sum()), "slight_counts": int(((v > lo) & (v <= hi)).sum()),
                       "graded_counts": int(len(v))}
        o = offsets[:, m] - group_off
        o_beat = offsets[:, m]
        report["members_summary"].append({
            "member": m + 1,
            "hits": int((~np.isnan(o_beat)).sum()),
            "vs_beat_ms": {"median": round(float(np.nanmedian(o_beat)) * 1000, 0) if np.isfinite(o_beat).any() else None,
                           "spread": round(float(np.nanstd(o_beat)) * 1000, 0) if np.isfinite(o_beat).any() else None},
            "vs_group_ms": {"median": round(float(np.nanmedian(o)) * 1000, 0) if np.isfinite(o).any() else None,
                            "spread": round(float(np.nanstd(o)) * 1000, 0) if np.isfinite(o).any() else None},
            "segments": segs,
        })
    for i in np.where(beats_in)[0]:
        row = {"t": round(float(beats[i]), 3), "bar": counts[i]["bar"], "count": counts[i]["count"],
               "hit_ms": [None if np.isnan(x) else round(float(x) * 1000) for x in offsets[i]],
               "arm_dev_deg": []}
        for m in range(M):
            v = [dev[n][i, m] for n in SEGMENTS if GROUP[n.split(" ", 1)[1]] == "arms"]
            row["arm_dev_deg"].append(None if np.all(np.isnan(v)) else round(float(np.nanmax(v)), 1))
        report["per_count"].append(row)
    (d / f"eval_{model}.json").write_text(json.dumps(report, ensure_ascii=False, indent=1))

    # --- console summary
    print(f"{wid} {model}: {M} members, {60 / beat_s:.1f} BPM, noise {noise:.1f} deg, "
          f"typical arm deviation {typical:.1f} deg -> arm bands ok<={bands['arms'][0]:.0f} off>{bands['arms'][1]:.0f}")
    rel_counts: dict[str, int] = {}
    for r in relations:
        rel_counts[r["relation"]] = rel_counts.get(r["relation"], 0) + 1
    print("relations (pair x bar):", rel_counts)
    for s in report["members_summary"]:
        worst = sorted(s["segments"].items(), key=lambda kv: -kv[1]["off_counts"])[:2]
        print(f"  member {s['member']}: hits {s['hits']}, vs beat {s['vs_beat_ms']}, vs group {s['vs_group_ms']}, "
              f"most off: " + ", ".join(f"{k} {v['off_counts']}/{v['graded_counts']}" for k, v in worst))


if __name__ == "__main__":
    main()
