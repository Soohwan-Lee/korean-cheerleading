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
from collections.abc import Iterable

import numpy as np

from clips import load_role_exempt, media_root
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


def find_waves(S: dict, role_exempt: Iterable[str | int] | None = None) -> list[dict]:
    fps, beat_s, M = S["fps"], S["beat_s"], S["M"]
    exempt = {str(x) for x in (role_exempt or ())}
    active = [m for m in range(M) if str(m + 1) not in exempt]
    if len(active) < MIN_MEMBERS:
        return []
    inside = np.where(S["beats_in"])[0]
    counts = [S["counts"][b] for b in inside]
    land = S["beat_idx"][inside]
    bars: dict[int, list[int]] = {}
    for i, c in enumerate(counts):
        bars.setdefault(c["bar"], []).append(i)
    n = len(S["t"])
    global_x = {m: member_x(S, m, 0, n) for m in active}
    out = []
    for bar, idx in sorted(bars.items()):
        if len(idx) < 8:
            continue
        f0, f1 = int(land[idx[0]]), int(land[idx[-1]] + beat_s * fps)
        bar_x = {m: member_x(S, m, f0, f1) for m in active}
        # Left-to-right slot order across the whole non-exempt line (fall back to clip-wide x when occluded)
        line_xs = [
            (bar_x[m] if np.isfinite(bar_x[m]) else global_x[m], m)
            for m in active
            if np.isfinite(bar_x[m]) or np.isfinite(global_x[m])
        ]
        line = [m for _, m in sorted(line_xs)]
        slot_of = {m: pos for pos, m in enumerate(line)}
        # Members seen (arms estimated) on most of the 8-count; the others sit this one out of the check
        seen = {
            m
            for m in active
            if np.isfinite(S["dirs"][m]["L upper arm"][f0:f1, 0]).mean() >= MIN_SEEN and np.isfinite(bar_x[m])
        }
        row = [m for m in line if m in seen]
        if len(row) < MIN_MEMBERS:
            continue
        slots = np.array([slot_of[m] for m in row], dtype=float)
        slot_gaps = np.diff(slots)
        lags, gains = [], []
        for (a, b), gap in zip(itertools.pairwise(row), slot_gaps):
            pair_max_lag = round(min(MAX_LAG_BEATS * float(gap), 6.0) * beat_s * fps)
            L, d_best, d0 = best_lag(S["dirs"][a], S["dirs"][b], f0, f1, pair_max_lag, n)
            lags.append(L / fps / beat_s)
            gains.append(d0 - d_best if np.isfinite(d0) and np.isfinite(d_best) else np.nan)
        lags_a, gains_a = np.array(lags), np.array(gains)
        if not np.isfinite(gains_a).all():
            continue
        per_slot = lags_a / slot_gaps
        step = float(np.median(per_slot))
        wave = (
            abs(step) >= MIN_STEP_BEATS
            and (np.sign(lags_a) == np.sign(step)).all()
            and (gains_a >= GAIN_DEG).all()
            and float(np.max(np.abs(per_slot - step))) <= EVEN_SHARE * abs(step) + 1.0 / fps / beat_s
        )
        rec = {
            "bar": int(bar),
            "t": round(float(S["t"][f0]), 2),
            "order": [m + 1 for m in row],
            "neighbour_delay_beats": [round(float(x), 2) for x in lags_a],
            "gain_deg": [round(float(x), 1) for x in gains_a],
            "wave": bool(wave),
        }
        if wave:
            rec["direction"] = "left to right" if step > 0 else "right to left"
            rec["step_beats"] = round(step, 2)
            exp = (slots - slots[0]) * step
            got = np.concatenate([[0.0], np.cumsum(lags_a)])
            raw = got - exp
            off = raw - float(np.median(raw))
            rec["off_beats"] = {
                str(m + 1): (0.0 if (v := round(float(o), 2)) == 0.0 else v)
                for m, o in zip(row, off)
            }
        out.append(rec)
    return out


def main() -> None:
    from moves import load_sources
    want = set(sys.argv[1:])
    for wid, model, audio, members in load_sources():
        if want and wid not in want:
            continue
        S = load_session(wid, model, str(media_root() / audio.replace("\\", os.sep)), members)
        recs = find_waves(S, role_exempt=load_role_exempt(wid))
        waves = [r for r in recs if r["wave"]]
        print(f"{wid}: {len(recs)} 8-counts checked, {len(waves)} waves")
        for r in waves:
            print(f"  bar {r['bar']} at {r['t']} s: {r['direction']}, step {r['step_beats']} beat, order {r['order']}, "
                  f"delays {r['neighbour_delay_beats']}, gains {r['gain_deg']}")


if __name__ == "__main__":
    main()
