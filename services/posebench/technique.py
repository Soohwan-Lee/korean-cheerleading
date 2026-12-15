"""Technique checks that look at the motion between landings, not only the landing poses.

Arm circles: where most of the group circles the same arm over consecutive counts (one event), each
member's circle is measured and compared with the group's and with the rules of a good circle:
  size        what the audience sees: the area the wrist traces around the shoulder in the (frontal,
              fixed) camera image, relative to a full circle of the member's own straight-arm length on
              screen. The sweep angle alone is not size: a bent arm still turns 360 deg around the shoulder.
              Flagged below 75% of the group's median size.
  straight    the elbow stays straight (a bent elbow shrinks the circle); flagged when the median elbow
              bend exceeds 35 deg and the group's own bend by 20 deg.
  in plane    a circle seen from the front stays near the body plane; flagged when the arm leaves the
              plane (forward / back) by 25 deg more than the group does.
"""

from __future__ import annotations

import numpy as np

from motion_units import arm_dirs, classify_path, front_sweep
from pilot_eval import angle, unit

SMALL_SHARE = 0.75
ELBOW_BENT_DEG = 35.0
ELBOW_OVER_GROUP_DEG = 20.0  # 3D estimates bend every elbow a little: judge against the group as well
MIN_GROUP_SWEEP = 200.0  # the group must sweep at least this far for the stretch to count as a circle
OUT_OF_PLANE_DEG = 25.0
ELBOW = {"L": (5, 7, 9), "R": (6, 8, 10)}


def hull_area(p: np.ndarray) -> float:
    """Area of the convex hull of 2D points (monotone chain)."""
    p = p[np.isfinite(p).all(1)]
    if len(p) < 3:
        return 0.0
    pts = sorted(map(tuple, p))

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lower, upper = [], []
    for q in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], q) <= 0:
            lower.pop()
        lower.append(q)
    for q in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], q) <= 0:
            upper.pop()
        upper.append(q)
    h = np.array(lower[:-1] + upper[:-1])
    x, y = h[:, 0], h[:, 1]
    return float(0.5 * abs(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1))))


def circle_events(S: dict, k2: np.ndarray) -> list[dict]:
    """k2: (T, M, 25, >=2) image keypoints of the members (same order as S["k3"])."""
    bi, M = S["beat_idx"], S["M"]
    idx = [i for i in np.where(S["beats_in"])[0] if i + 1 < len(bi)]
    dirs = [{s: arm_dirs(S["k3"][:, m], s) for s in "LR"} for m in range(M)]
    # each member's straight-arm length on screen: a high percentile of the shoulder->wrist distance
    reach = [{s: float(np.nanpercentile(np.linalg.norm(k2[:, m, ELBOW[s][2], :2] - k2[:, m, ELBOW[s][0], :2], axis=-1), 95))
              for s in "LR"} for m in range(M)]
    # per count and arm: which members circle it
    circ = {}
    for i in idx:
        f0, f1 = int(bi[i]), int(bi[i + 1])
        for s in "LR":
            kinds = []
            for m in range(M):
                r = classify_path(dirs[m][s][f0:f1 + 1])
                kinds.append(r["kind"] if r else None)
            seen = [k for k in kinds if k is not None]
            circ[(i, s)] = len(seen) >= 2 and sum(k in ("circle", "roll") for k in seen) >= max(2, len(seen) / 2)
    events = []
    for s in "LR":
        run = []
        for i in idx + [None]:
            if i is not None and circ.get((i, s)):
                run.append(i)
                continue
            if run:
                events.append((s, run[0], run[-1]))
            run = []
    out = []
    for s, a, b in sorted(events, key=lambda e: e[1]):
        f0, f1 = int(bi[a]), int(bi[b + 1])
        rows = []
        for m in range(M):
            v = dirs[m][s][f0:f1 + 1]
            if np.isnan(v).any(1).mean() > 0.3:
                rows.append(None)
                continue
            v = v[~np.isnan(v).any(1)]
            sh, el, wr = ELBOW[s]
            k = S["k3"][f0:f1 + 1, m]
            bend = angle(unit(k[:, el] - k[:, sh]), unit(k[:, wr] - k[:, el]))
            depth = np.abs(np.degrees(np.arcsin(np.clip(v[:, 2], -1, 1))))
            rel = k2[f0:f1 + 1, m, wr, :2] - k2[f0:f1 + 1, m, sh, :2]
            size = hull_area(rel) / (np.pi * reach[m][s] ** 2) if np.isfinite(reach[m][s]) else np.nan
            rows.append({"member": m + 1, "size": round(float(size), 2), "sweep_deg": round(front_sweep(v), 0),
                         "elbow_bend_deg": round(float(np.nanmedian(bend)), 0),
                         "out_of_plane_deg": round(float(np.nanpercentile(depth, 90)), 0)})
        ok = [r for r in rows if r]
        if len(ok) < 2:
            continue
        g_sweep = float(np.median([r["sweep_deg"] for r in ok]))
        if g_sweep < MIN_GROUP_SWEEP:
            continue  # the group is not circling (a curved move, not a circle)
        g_size = float(np.nanmedian([r["size"] for r in ok]))
        g_depth = float(np.median([r["out_of_plane_deg"] for r in ok]))
        g_bend = float(np.median([r["elbow_bend_deg"] for r in ok]))
        for r in ok:
            flags = []
            if np.isfinite(r["size"]) and r["size"] < SMALL_SHARE * g_size:
                flags.append("small circle")
            if r["elbow_bend_deg"] > max(ELBOW_BENT_DEG, g_bend + ELBOW_OVER_GROUP_DEG):
                flags.append("bent elbow")
            if r["out_of_plane_deg"] > g_depth + OUT_OF_PLANE_DEG:
                flags.append("out of plane")
            r["flags"] = flags
        out.append({"arm": s, "t_start": round(float(S["beats"][a]), 2), "t_end": round(float(S["beats"][b + 1]), 2),
                    "counts": int(b - a + 1), "group_sweep_deg": round(g_sweep, 0), "group_size": round(g_size, 2), "group_out_of_plane_deg": round(g_depth, 0), "group_elbow_bend_deg": round(g_bend, 0),
                    "members": ok})
    return out
