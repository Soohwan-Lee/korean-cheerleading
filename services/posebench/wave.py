"""Waves (파도타기): the same move passed along the line, each dancer a fixed delay after the neighbour.

pilot_eval compares members pairwise at whole-count lags (a +1 / +2 count canon between two people),
which can neither see that the delays line up across the whole row nor grade a wave run at half counts.
Here, per 8-count:
  order     members left to right by where they stand on screen in that 8-count
  lag       for each pair of neighbours, the delay (any number of frames up to MAX_LAG_BEATS) at which the
            right one's arms best repeat the left one's (mean arm-segment angle over the 8-count)
  wave      every neighbour pair matches clearly better delayed than in unison (by GAIN_DEG), all delays
            have the same sign and are at least MIN_STEP_BEATS, and they are even (spread under
            EVEN_SHARE of the median step): a wave running left->right (positive) or right->left
  grade     each dancer's delay against the even step: how early / late they pick the wave up

usage: python wave.py <window id> [...]    (all windows of moves/sources.tsv when none is given)
"""

from __future__ import annotations

import itertools
import os
import sys

import numpy as np

from clips import media_root
from pilot_eval import angle, load_session

ARM_SEGS = ("L upper arm", "L forearm", "R upper arm", "R forearm")
MAX_LAG_BEATS = 2.5
MIN_STEP_BEATS = 0.35
GAIN_DEG = 8.0
EVEN_SHARE = 0.35
MIN_MEMBERS = 3
MIN_SEEN = 0.6


def arm_dist(da: dict, db: dict, fa: np.ndarray, fb: np.ndarray) -> float:
    d = np.stack([angle(da[s][fa], db[s][fb]) for s in ARM_SEGS])
    ok = np.isfinite(d).all(0)
    v = np.where(ok, d.mean(0) if d.size else np.nan, np.nan)
    return float(np.nanmean(v)) if np.isfinite(v).sum() >= max(4, len(fa) // 3) else np.nan


def best_lag(da: dict, db: dict, f0: int, f1: int, max_lag: int, n_frames: int) -> tuple[int, float, float]:
    """Delay (frames) at which b repeats a: b(t + lag) ~ a(t). Returns (lag, distance there, distance at 0)."""
    base = np.arange(f0, f1)
    res = {}
    for L in range(-max_lag, max_lag + 1):
        fa = base
        fb = base + L
        ok = (fb >= 0) & (fb < n_frames)
        res[L] = arm_dist(da, db, fa[ok], fb[ok])
    good = {k: v for k, v in res.items() if np.isfinite(v)}
    if not good:
        return 0, np.nan, np.nan
    L = min(good, key=good.get)
    return L, good[L], res.get(0, np.nan)


def member_x(S: dict, m: int, f0: int, f1: int) -> float:
    xs = []
    for fi in range(f0, f1, 2):
        for c in S["member_cols"][m]:
            r = S["boxes"][S["tids"][c]].get(fi)
            if r is not None:
                xs.append((r[0] + r[2]) / 2)
    return float(np.median(xs)) if xs else np.nan


def find_waves(S: dict) -> list[dict]:
    fps, beat_s, M = S["fps"], S["beat_s"], S["M"]
    inside = np.where(S["beats_in"])[0]
    counts = [S["counts"][b] for b in inside]
    land = S["beat_idx"][inside]
    bars: dict[int, list[int]] = {}
    for i, c in enumerate(counts):
        bars.setdefault(c["bar"], []).append(i)
    max_lag = round(MAX_LAG_BEATS * beat_s * fps)
    n = len(S["t"])
    out = []
    for bar, idx in sorted(bars.items()):
        if len(idx) < 8:
            continue
        f0, f1 = int(land[idx[0]]), int(land[idx[-1]] + beat_s * fps)
        # members seen (arms estimated) on most of the 8-count; the others sit this one out of the check
        seen = [m for m in range(M) if np.isfinite(S["dirs"][m]["L upper arm"][f0:f1, 0]).mean() >= MIN_SEEN]
        xs = [(member_x(S, m, f0, f1), m) for m in seen]
        row = [m for x, m in sorted(xs) if np.isfinite(x)]
        if len(row) < MIN_MEMBERS:
            continue
        lags, gains = [], []
        for a, b in itertools.pairwise(row):
            L, d_best, d0 = best_lag(S["dirs"][a], S["dirs"][b], f0, f1, max_lag, n)
            lags.append(L / fps / beat_s)
            gains.append(d0 - d_best if np.isfinite(d0) and np.isfinite(d_best) else np.nan)
        lags_a, gains_a = np.array(lags), np.array(gains)
        if not np.isfinite(gains_a).all():
            continue
        step = float(np.median(lags_a))
        wave = (abs(step) >= MIN_STEP_BEATS and (np.sign(lags_a) == np.sign(step)).all()
                and (gains_a >= GAIN_DEG).all()
                and float(np.max(np.abs(lags_a - step))) <= EVEN_SHARE * abs(step) + 1.0 / fps / beat_s)
        rec = {"bar": int(bar), "t": round(float(S["t"][f0]), 2), "order": [m + 1 for m in row],
               "neighbour_delay_beats": [round(float(x), 2) for x in lags_a],
               "gain_deg": [round(float(x), 1) for x in gains_a], "wave": bool(wave)}
        if wave:
            rec["direction"] = "left to right" if step > 0 else "right to left"
            rec["step_beats"] = round(step, 2)
            exp = np.arange(len(row)) * step
            got = np.concatenate([[0.0], np.cumsum(lags_a)])
            rec["off_beats"] = {str(m + 1): round(float(g - e), 2) for m, g, e in zip(row, got, exp)}
        out.append(rec)
    return out


def main() -> None:
    from moves import load_sources
    want = set(sys.argv[1:])
    for wid, model, audio, members in load_sources():
        if want and wid not in want:
            continue
        S = load_session(wid, model, str(media_root() / audio.replace("\\", os.sep)), members)
        recs = find_waves(S)
        waves = [r for r in recs if r["wave"]]
        print(f"{wid}: {len(recs)} 8-counts checked, {len(waves)} waves")
        for r in waves:
            print(f"  bar {r['bar']} at {r['t']} s: {r['direction']}, step {r['step_beats']} beat, order {r['order']}, "
                  f"delays {r['neighbour_delay_beats']}, gains {r['gain_deg']}")


if __name__ == "__main__":
    main()
