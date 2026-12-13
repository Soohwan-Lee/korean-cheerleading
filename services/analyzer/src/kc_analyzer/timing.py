"""Timing validity: beat-lock statistics, offset calibration and the grid null test.

Why this exists: stop-point errors were once graded against the nearest *half-beat* with 0.08/0.16/0.24 s
thresholds. At ~160 BPM the half-beat period is 0.19 s, so the largest possible error is 0.095 s and an
unrelated grid still scored ~96. The fix has three parts:

1. Stops are measured against the nearest *beat* (real stops are phase-locked at beat rate; their
   half-beat lock is ~0, see LOG.md S2c) with thresholds that make random phases score GOOD/MISS.
2. A Rayleigh test on the stop phases decides whether the grid explains the motion at all. If not, timing
   is not graded (null) instead of silently scoring high.
3. A constant clip-level offset (camera / audio latency, detector lag) is estimated as the circular mean
   phase and removed *only when the lock is significant*; it is reported so a human can see it.
   A pure constant shift of the grid is therefore indistinguishable from latency and is *not* penalised
   in the grade; it is exposed as `offsetSec` (and `rawAlignment`) instead.

Tempo errors are not absorbable by an offset, so `null_test` (grid x1.06 / x0.94, or a different tempo)
collapses the resultant length R and the calibrated score.
"""
from __future__ import annotations

import math

import numpy as np

from .config import GRADE_POINTS, THRESHOLDS

LOCK_P = 0.01        # Rayleigh p-value needed to grade timing
LOCK_MIN_R = 0.10    # and a minimum mean resultant length
MIN_STOPS = 30       # fewer stops than this cannot establish a lock


def _local_period(beats: np.ndarray, i: np.ndarray) -> np.ndarray:
    return beats[i + 1] - beats[i]


def beat_phase(t: np.ndarray, beats: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Phase in [0,1) of each time `t` inside its beat interval, and that interval's length (s)."""
    t = np.asarray(t, float)
    i = np.clip(np.searchsorted(beats, t) - 1, 0, len(beats) - 2)
    per = _local_period(beats, i)
    return ((t - beats[i]) / per) % 1.0, per


def rayleigh(phase: np.ndarray) -> dict:
    """Mean resultant length R, mean phase (cycles, -0.5..0.5), Z = nR^2 and Mardia's small-n p-value."""
    n = int(len(phase))
    if n == 0:
        return {"n": 0, "R": 0.0, "mu": 0.0, "Z": 0.0, "p": 1.0}
    z = np.exp(2j * np.pi * np.asarray(phase)).mean()
    R = float(abs(z))
    Rn = n * R
    Z = n * R * R
    p = math.exp(math.sqrt(1 + 4 * n + 4 * (n * n - Rn * Rn)) - (1 + 2 * n)) if n < 50 else math.exp(-Z)
    return {"n": n, "R": R, "mu": float(np.angle(z) / (2 * np.pi)), "Z": float(Z), "p": float(min(max(p, 0.0), 1.0))}


def lock_stats(t: np.ndarray, beats: np.ndarray) -> dict:
    """Beat-lock of a set of stop times: R, offset (s, +: stops land after the beat), Rayleigh Z/p, ok flag."""
    t = np.asarray(t, float)
    t = t[(t > beats[0]) & (t < beats[-1])]
    if len(t) == 0 or len(beats) < 3:
        return {"n": 0, "R": 0.0, "offsetSec": 0.0, "Z": 0.0, "p": 1.0, "ok": False, "periodSec": float("nan")}
    ph, per = beat_phase(t, beats)
    r = rayleigh(ph)
    period = float(np.median(per))
    return {"n": r["n"], "R": r["R"], "offsetSec": r["mu"] * period, "Z": r["Z"], "p": r["p"], "periodSec": period,
            "ok": bool(r["n"] >= MIN_STOPS and r["p"] < LOCK_P and r["R"] >= LOCK_MIN_R)}


TEMPO_MIN_STOPS = 200   # stop points needed before a tempo suggestion is made
TEMPO_MIN_R2 = 0.25     # half-beat lock the stops need ...
TEMPO_R2_OVER_R1 = 1.5  # ... and it must clearly exceed the beat lock
TEMPO_MAX_BPM = 100.0   # only a grid slow enough that doubling stays in dancing range (<= 200 BPM) is questioned


def tempo_check(t: np.ndarray, beats: np.ndarray, bpm: float | None) -> dict | None:
    """Suggest-only half-time check. R1 / R2 = lock of the stop points to the beat grid / to its 2x harmonic (stops on beats
    AND half-beats). A grid at half the true tempo has R2 >> R1. Never changes the grid: it only reports numbers and, when
    the rule fires, `suggest: "double"`. The thresholds were set on the 24-clip corpus after the fact (one positive,
    O1N-fCEH2FY; the other low-BPM clips had R2/R1 <= 0.5), so treat a suggestion as a prompt to listen, not as a finding."""
    t = np.asarray(t, float)
    if len(beats) < 3 or bpm is None:
        return None
    t = t[(t > beats[0]) & (t < beats[-1])]
    ph, per = beat_phase(t, beats)
    ok = (per > 0.25) & (per < 1.2)
    ph = ph[ok]
    n = int(len(ph))
    if n < 8:
        return None
    r1 = float(abs(np.exp(2j * np.pi * ph).mean()))
    r2 = float(abs(np.exp(4j * np.pi * ph).mean()))
    fire = bool(bpm < TEMPO_MAX_BPM and n >= TEMPO_MIN_STOPS and r2 >= TEMPO_MIN_R2 and r2 >= TEMPO_R2_OVER_R1 * r1)
    return {"n": n, "R1": round(r1, 3), "R2": round(r2, 3), "suggest": "double" if fire else None,
            "suggestedBpm": round(2 * bpm, 2) if fire else None}


def signed_errors(t: np.ndarray, beats: np.ndarray, offset: float = 0.0, k: np.ndarray | int = 1) -> tuple[np.ndarray, np.ndarray]:
    """Signed error (s) of each time to its nearest grid point after removing `offset`, and that point's
    index on the half-beat grid (beat j = 2j, half-beat after beat j = 2j+1).

    k = 1: grid = beats; k = 2: grid = beats and half-beats (may be an array, one value per time).
    """
    t = np.asarray(t, float)
    k = np.broadcast_to(np.asarray(k), t.shape)
    ph, per = beat_phase(t, beats)
    i = np.clip(np.searchsorted(beats, t) - 1, 0, len(beats) - 2)
    x = (ph - offset / per) * k                      # grid steps after beat i, minus the clip offset
    kk = np.floor(x + 0.5)
    err = (x - kk) * per / k
    gidx = 2 * i + (kk * (2 // k)).astype(int)
    return err, np.clip(gidx, 0, 2 * (len(beats) - 1))


def half_beat_bars(t: np.ndarray, beats: np.ndarray, bar_of_beat: list[int], min_stops: int = 16,
                   p_max: float = LOCK_P, gain: float = 0.15) -> dict[int, dict]:
    """8-count bars whose stops sit on half-beats too: the half-beat phase test is significant and clearly
    stronger than the beat-rate one (stops only on beats give R2 == R1, stops on beats and off-beats give
    R1 ~ 0 and R2 ~ 1). Everywhere else timing is graded against the beat grid."""
    t = np.asarray(t, float)
    t = t[(t > beats[0]) & (t < beats[-1])]
    if len(t) == 0:
        return {}
    ph, _ = beat_phase(t, beats)
    nb = np.clip(np.searchsorted(beats, t) - 1, 0, len(beats) - 2)
    bars = np.array([bar_of_beat[j] for j in nb])
    out = {}
    for b in np.unique(bars):
        sel = bars == b
        if sel.sum() < min_stops:
            continue
        r1 = rayleigh(ph[sel])
        r2 = rayleigh((ph[sel] * 2) % 1.0)
        if r2["p"] < p_max and r2["R"] - r1["R"] > gain:
            out[int(b)] = {"n": int(sel.sum()), "R1": r1["R"], "R2": r2["R"]}
    return out


def points_for(err: float | np.ndarray, kind: str = "timing") -> np.ndarray:
    a = np.abs(np.asarray(err, float))
    p, g, o = THRESHOLDS[kind]
    return np.where(a <= p, GRADE_POINTS["PERFECT"], np.where(a <= g, GRADE_POINTS["GREAT"],
                    np.where(a <= o, GRADE_POINTS["GOOD"], GRADE_POINTS["MISS"])))


def score_grid(t: np.ndarray, beats: np.ndarray) -> dict:
    """What a grid is worth for these stop times: lock R/Z, offset, mean points raw and offset-calibrated."""
    st = lock_stats(t, beats)
    t = np.asarray(t, float)
    t = t[(t > beats[0]) & (t < beats[-1])]
    if len(t) == 0:
        return {**st, "rawPoints": float("nan"), "calibPoints": float("nan")}
    raw, _ = signed_errors(t, beats, 0.0)
    cal, _ = signed_errors(t, beats, st["offsetSec"])
    return {**st, "rawPoints": float(points_for(raw).mean()), "calibPoints": float(points_for(cal).mean())}


def warp_beats(beats: np.ndarray, scale: float) -> np.ndarray:
    """Same first beat, period multiplied by `scale` (scale>1 = slower tempo)."""
    return beats[0] + (beats - beats[0]) * scale


def null_test(t: np.ndarray, beats: np.ndarray, seed: int = 0, n_random: int = 50) -> dict:
    """Score the true grid against deliberately wrong ones.

    Variants: shifts of +-1/4 and 1/2 beat, tempo x0.94 / x1.06, and uniform-random stop phases (the
    chance level). `margins` are true minus best-wrong for R and for calibrated points on the tempo
    family (offset-absorbable shifts are reported separately as `shiftRawPointsGap`).
    """
    beats = np.asarray(beats, float)
    t = np.asarray(t, float)
    period = float(np.median(np.diff(beats)))
    rows = {"true": score_grid(t, beats)}
    for name, shift in (("shift+1/4", 0.25), ("shift-1/4", -0.25), ("shift+1/2", 0.5)):
        rows[name] = score_grid(t, beats + shift * period)
    for name, s in (("tempo x0.94", 0.94), ("tempo x1.06", 1.06)):
        rows[name] = score_grid(t, warp_beats(beats, s))
    rng = np.random.default_rng(seed)
    lo, hi = float(beats[0]), float(beats[-1])
    rnd = [score_grid(rng.uniform(lo, hi, len(t)), beats) for _ in range(n_random)]
    rows["chance"] = {k: float(np.mean([r[k] for r in rnd])) for k in ("R", "rawPoints", "calibPoints", "Z")}
    tempo = [rows["tempo x0.94"], rows["tempo x1.06"]]
    shifts = [rows["shift+1/4"], rows["shift-1/4"], rows["shift+1/2"]]
    true = rows["true"]
    return {
        "rows": rows,
        "margins": {
            "R_true_over_wrongTempo": true["R"] / max(max(r["R"] for r in tempo), 1e-9),
            "calibPoints_true_minus_wrongTempo": true["calibPoints"] - max(r["calibPoints"] for r in tempo),
            "calibPoints_true_minus_chance": true["calibPoints"] - rows["chance"]["calibPoints"],
            "shiftRawPointsGap": true["rawPoints"] - max(r["rawPoints"] for r in shifts),
            "trueOffsetSec": true["offsetSec"],
        },
    }


def format_null_test(res: dict, title: str = "") -> str:
    rows = res["rows"]
    out = [f"null test {title}".strip(),
           "| grid | n | R | Z | p | offset s | raw pts | calibrated pts |", "|---|---|---|---|---|---|---|---|"]
    for k, r in rows.items():
        if k == "chance":
            out.append(f"| chance (random phases) | | {r['R']:.3f} | {r['Z']:.1f} | | | {r['rawPoints']:.1f} | {r['calibPoints']:.1f} |")
        else:
            out.append(f"| {k} | {r['n']} | {r['R']:.3f} | {r['Z']:.1f} | {r['p']:.3g} | {r['offsetSec']:+.3f} | "
                       f"{r['rawPoints']:.1f} | {r['calibPoints']:.1f} |")
    m = res["margins"]
    out.append(f"margins: R true/wrong-tempo x{m['R_true_over_wrongTempo']:.1f}; calibrated pts true-wrongTempo "
               f"{m['calibPoints_true_minus_wrongTempo']:+.1f}; true-chance {m['calibPoints_true_minus_chance']:+.1f}; "
               f"raw pts true-bestShift {m['shiftRawPointsGap']:+.1f}")
    return "\n".join(out)
