"""Does the evaluation catch mistakes we know about? Plant errors into one member of a real clip's 3D
poses and measure detection (and false alarms elsewhere).

usage: python eval_selftest.py <window id> <model> <audio json> [members] [--member K]

Planted errors (each on a fresh copy, on pairs of consecutive hold counts where the clip is unison and
the member was graded ok):
  arm-in-plane-D   right arm rotated D degrees about the body's forward axis (raised / lowered)
  arm-forward-D    right arm tilted D degrees toward the front, out of its plane (arm "falls forward")
  mirror           the member does the move on the wrong side (left-right mirror of the body pose)
  late-MS          the whole member track shifted MS milliseconds late (timing vs group)
  delay-1-count    one bar of the member one count behind (canon) -> relation should read +1 count
"""

from __future__ import annotations

import copy
import sys
from itertools import pairwise

import numpy as np

from pilot_eval import L_HIP, R_HIP, body_frame, derive, evaluate, load_session

R_SHO, R_ELB, R_WRI = 6, 8, 10
R_ARM = [R_ELB, R_WRI, 21, 22, 23, 24]
SWAP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 21, 22, 23, 24, 17, 18, 19, 20]


def rodrigues(axis: np.ndarray, deg: float) -> np.ndarray:
    a = axis / np.linalg.norm(axis)
    th = np.radians(deg)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(th) * K + (1 - np.cos(th)) * K @ K


def ramp(n: int) -> np.ndarray:
    """Weights for a planted error over n frames: eases in over the first third (the member moving into
    the wrong shape, as a person would), holds, eases out over the last third."""
    k = max(1, n // 3)
    w = np.ones(n)
    w[:k] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, k + 2)[1:-1])
    w[-k:] = w[:k][::-1]
    return w


def rotate_arm(k3m: np.ndarray, frames, deg: float, axis_row: int) -> None:
    """In place: rotate the right arm points about the shoulder; axis_row 2 = body forward, 0 = body left."""
    R = body_frame(k3m[frames])
    W = ramp(len(frames))
    for j, f in enumerate(frames):
        if np.isnan(k3m[f, R_SHO]).any():
            continue
        M = rodrigues(R[j, axis_row], deg * W[j])
        k3m[f, R_ARM] = (k3m[f, R_ARM] - k3m[f, R_SHO]) @ M.T + k3m[f, R_SHO]


def tilt_forward(k3m: np.ndarray, frames, deg: float) -> None:
    """In place: tilt the right arm (as a whole, about the shoulder) deg degrees toward the body's front,
    out of whatever plane it was in (the axis is perpendicular to the arm and the forward direction)."""
    R = body_frame(k3m[frames])
    W = ramp(len(frames))
    for j, f in enumerate(frames):
        if np.isnan(k3m[f, [R_SHO, R_WRI]]).any():
            continue
        a = k3m[f, R_WRI] - k3m[f, R_SHO]
        ax = np.cross(a, R[j, 2])
        if np.linalg.norm(ax) < 1e-6:
            continue
        M = rodrigues(ax, deg * W[j])
        k3m[f, R_ARM] = (k3m[f, R_ARM] - k3m[f, R_SHO]) @ M.T + k3m[f, R_SHO]


def mirror_body(k3m: np.ndarray, frames) -> None:
    """In place: the same pose done on the other side (reflect through the body's mid plane, swap L/R)."""
    R = body_frame(k3m[frames])
    W = ramp(len(frames))
    for j, f in enumerate(frames):
        hip = (k3m[f, L_HIP] + k3m[f, R_HIP]) / 2
        p = (k3m[f] - hip) @ R[j].T
        p = p[SWAP]
        p[:, 0] *= -1
        k3m[f] = W[j] * (p @ R[j] + hip) + (1 - W[j]) * k3m[f]


def shift(k3m: np.ndarray, frames: np.ndarray, delta_frames: float) -> None:
    """In place: the member's poses on `frames` replaced by its poses delta_frames earlier (= late)."""
    src = k3m.copy()
    x = np.clip(frames - delta_frames, 0, len(src) - 1)
    i0 = np.floor(x).astype(int)
    i1 = np.minimum(i0 + 1, len(src) - 1)
    w = (x - i0)[:, None, None]
    k3m[frames] = src[i0] * (1 - w) + src[i1] * w


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    wid, model, audio = args[:3]
    n_members = int(args[3]) if len(args) > 3 else None
    target = int(sys.argv[sys.argv.index("--member") + 1]) - 1 if "--member" in sys.argv else 1
    base = load_session(wid, model, audio, n_members)
    rep0 = evaluate(base)
    rows0 = {r["t"]: r for r in rep0["per_count"]}
    beats_in = np.where(base["beats_in"])[0]
    t_of = {i: round(float(base["beats"][i]), 3) for i in beats_in}

    # candidate places: two consecutive hold counts, unison, target graded ok (0) at both
    cands = []
    for i in beats_in[:-1]:
        r1, r2 = rows0.get(t_of[i]), rows0.get(t_of.get(i + 1, -1))
        if r1 and r2 and r1["pattern"] == "unison" and r2["pattern"] == "unison" \
                and r1["status"][target] == 0 and r2["status"][target] == 0:
            cands.append(i)
    rng = np.random.default_rng(0)
    sites = sorted(rng.choice(cands, size=min(24, len(cands)), replace=False)) if cands else []
    print(f"{wid}: member {target + 1}; {len(cands)} clean unison hold pairs, testing {len(sites)}")

    fps, beat_idx = base["fps"], base["beat_idx"]

    from pilot_eval import angle
    arm_names = ["L upper arm", "L forearm", "R upper arm", "R forearm"]

    def asym(i) -> float:
        f = int(beat_idx[i])
        d, md = base["dirs"][target], base["mdirs"][target]
        return float(np.nanmean([angle(d[n][f], md[n][f]) for n in arm_names]))

    asym_sites = [i for i in cands if asym(i) > 45 and asym(i + 1) > 45]

    def r_depth(i, m=None) -> float:
        f = int(beat_idx[i])
        d = base["dirs"][target if m is None else m]
        a = d["R upper arm"][f] + d["R forearm"][f]
        return float(np.degrees(np.arcsin(np.clip(a[2] / np.linalg.norm(a), -1, 1))))

    def plane_ok(i) -> bool:
        others = [m for m in range(base["M"]) if m != target and np.isfinite(r_depth(i, m))]
        return abs(r_depth(i)) < 15 and bool(others) and abs(float(np.median([r_depth(i, m) for m in others]))) < 15

    # plane shapes: the right arm held in the body plane (side, diagonals, up) by the member AND the group
    plane_sites = [i for i in cands if plane_ok(i) and plane_ok(i + 1)]
    print(f"asymmetric-pose sites {len(asym_sites)}, plane-shape sites {len(plane_sites)}")

    others_seen, others_worse = [0], [0]

    def run(plant, where=None, expect_part=None) -> tuple[list[tuple[int, int]], float]:
        """Plant at every site (each on its own copy), return (statuses, part-match rate)."""
        out = []
        part_hits, part_total = 0, 0
        for i in (sites if where is None else where):
            S = copy.copy(base)
            S["k3"] = base["k3"].copy()
            f0 = int(beat_idx[i - 1]) - 1 if i > 0 else int(beat_idx[i]) - 4
            f1 = int(beat_idx[min(i + 2, len(beat_idx) - 1)]) + 1
            frames = np.arange(max(f0, 0), min(f1, len(S["k3"])))
            plant(S["k3"][:, target], frames)
            rep = evaluate(derive(S))
            rows = {r["t"]: r for r in rep["per_count"]}
            pair = tuple(rows[t_of[j]]["status"][target] for j in (i, i + 1))
            out.append(pair)
            if expect_part is not None and any((s or 0) >= 1 for s in pair):
                part_total += 1
                worsts = [rows[t_of[j]]["worst"][target] or "" for j in (i, i + 1)]
                if any(any(tok in w for tok in expect_part) for w in worsts):
                    part_hits += 1
            # false alarms: untouched members that turn worse at the same counts
            for j in (i, i + 1):
                for m, (s0, s1) in enumerate(zip(rows0[t_of[j]]["status"], rows[t_of[j]]["status"])):
                    if m != target and s0 is not None and s1 is not None:
                        others_seen[0] += 1
                        others_worse[0] += int(s1 > s0)
        return out, (part_hits / part_total if part_total else float("nan"))

    only_canon = "--canon-only" in sys.argv
    print("\nplanted error           caught(any)  part_ok  slight  off   (status at the 2 counts)")
    for name, plant, expect in [
        ("null (nothing planted)", lambda k, fr: None, None),
        ("arm-in-plane-10", lambda k, fr: rotate_arm(k, fr, 10, 2), ("R upper arm", "R forearm", "R hand")),
        ("arm-in-plane-20", lambda k, fr: rotate_arm(k, fr, 20, 2), ("R upper arm", "R forearm", "R hand")),
        ("arm-in-plane-30", lambda k, fr: rotate_arm(k, fr, 30, 2), ("R upper arm", "R forearm", "R hand")),
        ("arm-in-plane-45", lambda k, fr: rotate_arm(k, fr, 45, 2), ("R upper arm", "R forearm", "R hand")),
        ("arm-forward-20", lambda k, fr: tilt_forward(k, fr, 20), ("R arm plane", "R upper arm", "R forearm")),
        ("arm-forward-30", lambda k, fr: tilt_forward(k, fr, 30), ("R arm plane", "R upper arm", "R forearm")),
        ("mirror (asymmetric pos)", mirror_body, ("wrong side",)),
    ] if not only_canon else []:
        others_seen[0] = others_worse[0] = 0
        res, part_rate = run(
            plant,
            sorted(rng.choice(asym_sites, size=min(24, len(asym_sites)), replace=False)) if name.startswith("mirror")
            else sorted(rng.choice(plane_sites, size=min(24, len(plane_sites)), replace=False)) if name.startswith("arm-forward")
            else None,
            expect_part=expect,
        )
        flat = [s for pair in res for s in pair if s is not None]
        caught = np.mean([any((s or 0) >= 1 for s in pair) for pair in res]) if res else float("nan")
        p_str = f"{part_rate:6.0%}" if np.isfinite(part_rate) else "   n/a"
        print(f"  {name[:22]:22s} [others worse {others_worse[0]}/{others_seen[0]}] {caught:6.0%}    {p_str}    {flat.count(1):4d}  {flat.count(2):4d}   {res}")



    # timing: shift the whole member late; does vs-group timing move by the planted amount?
    print("\ntiming: member shifted late by ...   measured vs-group median shift (ms)")
    base_med = rep0["members_summary"][target]["vs_group_ms"]["median"]
    base_lag = rep0["members_summary"][target]["lag_vs_group_ms"]["median"]
    for ms in ((50, 100, 200) if not only_canon else ()):
        S = copy.copy(base)
        S["k3"] = base["k3"].copy()
        shift(S["k3"][:, target], np.arange(len(S["k3"])), ms / 1000 * fps)
        rep = evaluate(derive(S))
        med = rep["members_summary"][target]["vs_group_ms"]["median"]
        lag = rep["members_summary"][target]["lag_vs_group_ms"]["median"]
        print(f"  {ms:4d} ms -> stop points {med - base_med:+.0f} ms, motion-curve lag {lag - base_lag:+.0f} ms")

    # canon: one bar one count behind -> relation with each partner in that bar
    print("\ncanon: one bar of the member one count late -> relation found for its pairs")
    bars = sorted({base["counts"][i]["bar"] for i in beats_in})
    hits, total = 0, 0
    def moving_bar(bar) -> bool:
        """A one-count shift is visible only if the member's pose changes from count to count."""
        idx = [i for i in beats_in if base["counts"][i]["bar"] == bar]
        d = base["dirs"][target]
        ch = [np.nanmean([angle(d[n][int(beat_idx[a])], d[n][int(beat_idx[b])]) for n in arm_names])
              for a, b in pairwise(idx)]
        return len(ch) >= 6 and float(np.nanmedian(ch)) > 30

    movers = [b for b in bars[2:-2] if moving_bar(b)]
    print(f"  bars where the member changes pose every count: {len(movers)}/{len(bars)}")
    for bar in rng.choice(movers, size=min(6, len(movers)), replace=False):
        idx = [i for i in beats_in if base["counts"][i]["bar"] == bar]
        S = copy.copy(base)
        S["k3"] = base["k3"].copy()
        frames = np.arange(int(beat_idx[idx[0]]) - 2, int(beat_idx[idx[-1]]) + 3)
        shift(S["k3"][:, target], frames, base["beat_s"] * fps)
        rep = evaluate(derive(S))
        rel = [r for r in rep["relations"] if r["bar"] == bar and target + 1 in (r["a"], r["b"])]
        base_rel = {(r["a"], r["b"]): r["relation"] for r in rep0["relations"] if r["bar"] == bar}
        for r in rel:
            if base_rel.get((r["a"], r["b"])) != "same":
                continue
            total += 1
            want = "a +1 count" if r["a"] == target + 1 else "b +1 count"
            hits += r["relation"] == want
    print(f"  pairs that were 'same' and now read as the right +1 count: {hits}/{total}")


if __name__ == "__main__":
    main()
