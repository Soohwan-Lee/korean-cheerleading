"""Stage 2: beats / downbeats (beat-this), robust BPM, 8-count grid, simple sections."""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal as sps
from scipy import stats

BEATS_PER_BAR = 4
COUNTS_PER_BLOCK = 8


# ----------------------------------------------------------------- beat model
def detect_beats(wav: Path, device: str | None = None) -> tuple[np.ndarray, np.ndarray, str]:
    """Run beat-this (final0, no DBN). Returns (beats, downbeats, device_used)."""
    import torch
    from beat_this.inference import File2Beats

    if device is None:
        device = "mps" if torch.backends.mps.is_available() else "cpu"
    try:
        model = File2Beats(checkpoint_path="final0", device=device, dbn=False)
        beats, downbeats = model(str(wav))
    except Exception:
        if device == "cpu":
            raise
        device = "cpu"
        model = File2Beats(checkpoint_path="final0", device=device, dbn=False)
        beats, downbeats = model(str(wav))
    return np.asarray(beats, dtype=float), np.asarray(downbeats, dtype=float), device


# ------------------------------------------------------------------ tempo fit
def robust_bpm(beats: np.ndarray) -> float | None:
    """BPM from a robust linear fit of beat index vs beat time.

    Median inter-beat interval is quantised by the model's frame rate (20 ms), so it can be
    off by ~1 BPM. A Theil-Sen fit over the whole beat sequence averages that quantisation out.
    Missed/extra beats are absorbed by assigning each beat a slot from its rounded gap to the previous beat.
    """
    beats = np.asarray(beats, dtype=float)
    if len(beats) < 4:
        return None
    ibi = np.diff(beats)
    period0 = float(np.median(ibi))
    if period0 <= 0:
        return None
    # Slot index by accumulating rounded local gaps. Rounding (t - t0) / period0 instead slips a whole
    # beat once the quantised median period is ~1 % off the true one (166.67 reported for ~165 BPM).
    idx = np.concatenate([[0.0], np.cumsum(np.round(ibi / period0))])
    # collapse duplicates created by spurious extra beats
    _, keep = np.unique(idx, return_index=True)
    idx, t = idx[keep], beats[keep]
    if len(idx) < 4:
        return None
    slope, _, _, _ = stats.theilslopes(t, idx)
    if not math.isfinite(slope) or slope <= 0:
        return None
    return float(60.0 / slope)


# ----------------------------------------------------------------- energy
def load_mono(wav: Path) -> tuple[np.ndarray, int]:
    data, sr = sf.read(str(wav), dtype="float32", always_2d=False)
    if data.ndim > 1:
        data = data.mean(axis=1)
    return data, sr


def envelope(samples: np.ndarray, sr: int, hop: float = 0.01) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (times, rms_db, onset_strength) at `hop` seconds."""
    hop_n = max(int(sr * hop), 1)
    win = hop_n * 4
    n = (len(samples) - win) // hop_n
    if n <= 2:
        return np.zeros(1), np.zeros(1), np.zeros(1)
    frames = np.lib.stride_tricks.sliding_window_view(samples, win)[::hop_n][:n]
    rms = np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1) + 1e-12)
    rms_db = 20 * np.log10(rms + 1e-9)
    # onset strength: positive spectral flux on a log-magnitude STFT
    f, t, z = sps.stft(samples, fs=sr, nperseg=1024, noverlap=1024 - hop_n)
    mag = np.log1p(np.abs(z))
    flux = np.maximum(np.diff(mag, axis=1), 0).sum(axis=0)
    flux = np.concatenate([[0.0], flux])
    times = np.arange(n) * hop + win / 2 / sr
    flux_i = np.interp(times, t, flux)
    return times, rms_db, flux_i


# ----------------------------------------------------------------- 8-count grid
def pick_count_phase(
    beats: np.ndarray,
    downbeats: np.ndarray,
    env_t: np.ndarray,
    rms_db: np.ndarray,
    onset: np.ndarray,
    bars_per_block: int = 2,
) -> tuple[int, dict]:
    """Choose which beat index is "count 1" of an 8-count (0..7 beats offset).

    Beat-this gives downbeats (bar starts, 4 beats). An 8-count is two bars, so there are
    two candidate phases: even or odd downbeats. Each candidate is scored by how strongly its
    8-count starts coincide with (a) onset strength at the beat and (b) a rise in loudness
    versus the preceding 2 bars. Heuristic, not ground truth: expose `--count-offset` to shift.
    """
    info: dict = {"method": "downbeat-parity-energy"}
    if len(downbeats) < 2 or len(beats) < 8:
        return 0, {"method": "fallback-first-beat"}
    # beat index of each downbeat
    db_idx = np.array([int(np.argmin(np.abs(beats - d))) for d in downbeats])
    scores = []
    for parity in range(bars_per_block):
        starts = db_idx[parity::bars_per_block]
        s_on, s_rise = [], []
        for si in starts:
            t = beats[si]
            bar_len = 4 * float(np.median(np.diff(beats)))
            blk = bars_per_block * bar_len
            m = (env_t > t - 0.04) & (env_t < t + 0.08)
            if m.any():
                s_on.append(float(onset[m].max()))
            before = (env_t > t - blk) & (env_t <= t)
            after = (env_t > t) & (env_t <= t + blk)
            if before.sum() > 5 and after.sum() > 5:
                s_rise.append(float(rms_db[after].mean() - rms_db[before].mean()))
        on = float(np.mean(s_on)) if s_on else 0.0
        rise = float(np.mean(s_rise)) if s_rise else 0.0
        scores.append((on, rise))
    on_arr = np.array([s[0] for s in scores])
    rise_arr = np.array([s[1] for s in scores])
    on_z = (on_arr - on_arr.mean()) / (on_arr.std() + 1e-9) if on_arr.std() > 1e-9 else np.zeros_like(on_arr)
    rise_z = (rise_arr - rise_arr.mean()) / (rise_arr.std() + 1e-9) if rise_arr.std() > 1e-9 else np.zeros_like(rise_arr)
    comb = on_z + rise_z
    best = int(np.argmax(comb))
    info["scores"] = [{"parity": i, "onset": round(float(on_arr[i]), 3), "riseDb": round(float(rise_arr[i]), 3)} for i in range(len(scores))]
    info["chosenParity"] = best
    first_db = int(db_idx[best])
    # count-1 phase within the 8 beats; keep in [0, 8)
    return first_db % COUNTS_PER_BLOCK, info


def build_counts(n_beats: int, beats: np.ndarray, phase: int) -> list[dict]:
    """8-count grid. `phase` = beat index of the first count-1 beat (0..7).

    Beats before `phase` form a pickup 8-count with bar 0; bar 1 starts at beat `phase`.
    When phase == 0, bar 0 starts at the first beat (no pickup).
    """
    counts = []
    pickup = 1 if phase > 0 else 0
    for i in range(n_beats):
        shifted = i - phase
        bar = shifted // COUNTS_PER_BLOCK + pickup
        count = shifted % COUNTS_PER_BLOCK + 1
        counts.append({"t": round(float(beats[i]), 3), "bar": int(bar), "count": int(count)})
    return counts


def half_beat_grid(beats: np.ndarray) -> np.ndarray:
    """Beat times plus half-beat midpoints (and one extrapolated point after the last beat)."""
    beats = np.asarray(beats, dtype=float)
    if len(beats) < 2:
        return beats
    mids = (beats[:-1] + beats[1:]) / 2.0
    tail = beats[-1] + (beats[-1] - beats[-2]) / 2.0
    return np.sort(np.concatenate([beats, mids, [tail]]))


# ----------------------------------------------------------------- sections
def sections_from_energy(
    beats: np.ndarray,
    phase: int,
    env_t: np.ndarray,
    rms_db: np.ndarray,
    duration: float,
    tol_db: float = 2.5,
) -> list[dict]:
    """Honest, simple sectioning: group consecutive 8-counts of similar loudness.

    Labels are "구간 A/B/C" - the same letter is reused when a later section has a mean loudness
    within `tol_db` of an earlier one. No claim of verse/chorus semantics.
    """
    if len(beats) < 9:
        return [{"start": 0.0, "end": round(duration, 3), "label": "구간 A"}]
    starts = list(range(phase, len(beats), COUNTS_PER_BLOCK))
    edges = [float(beats[s]) for s in starts]
    if edges[0] > 0.0:
        edges = [0.0] + edges
    edges.append(duration)
    seg_db = []
    for a, b in zip(edges[:-1], edges[1:]):
        m = (env_t >= a) & (env_t < b)
        seg_db.append(float(rms_db[m].mean()) if m.any() else -90.0)
    # merge consecutive similar 8-counts
    groups: list[list[int]] = [[0]]
    for i in range(1, len(seg_db)):
        gmean = float(np.mean([seg_db[j] for j in groups[-1]]))
        if abs(seg_db[i] - gmean) <= tol_db:
            groups[-1].append(i)
        else:
            groups.append([i])
    letters: list[tuple[float, str]] = []
    out = []
    for g in groups:
        gm = float(np.mean([seg_db[j] for j in g]))
        label = None
        for lm, lab in letters:
            if abs(lm - gm) <= tol_db:
                label = lab
                break
        if label is None:
            label = chr(ord("A") + len(letters)) if len(letters) < 26 else "Z"
            letters.append((gm, label))
        out.append({
            "start": round(edges[g[0]], 3),
            "end": round(edges[g[-1] + 1], 3),
            "label": f"구간 {label}",
        })
    return _merge_short(out, min_len=2.0)


def _merge_short(sections: list[dict], min_len: float) -> list[dict]:
    """Absorb sections shorter than `min_len` seconds into their predecessor (or successor)."""
    out: list[dict] = []
    for sec in sections:
        if out and (sec["end"] - sec["start"]) < min_len:
            out[-1]["end"] = sec["end"]
        elif out and (out[-1]["end"] - out[-1]["start"]) < min_len:
            sec = dict(sec, start=out[-1]["start"])
            out[-1] = sec
        else:
            out.append(dict(sec))
    return out


# ----------------------------------------------------------------- top level
def analyze_audio(
    wav: Path,
    duration: float | None = None,
    count_offset: int | None = None,
    device: str | None = None,
) -> dict:
    """Return the contract `audio` block (+ private `_meta` with debug info)."""
    samples, sr = load_mono(wav)
    dur = duration if duration is not None else len(samples) / sr
    beats, downbeats, dev = detect_beats(wav, device)
    bpm = robust_bpm(beats)
    env_t, rms_db, onset = envelope(samples, sr)
    if count_offset is None:
        phase, info = pick_count_phase(beats, downbeats, env_t, rms_db, onset)
    else:
        phase, info = int(count_offset) % COUNTS_PER_BLOCK, {"method": "user-offset"}
    counts = build_counts(len(beats), beats, phase)
    sections = sections_from_energy(beats, phase, env_t, rms_db, dur)
    return {
        "bpm": round(bpm, 2) if bpm else None,
        "beats": [round(float(b), 3) for b in beats],
        "downbeats": [round(float(b), 3) for b in downbeats],
        "countOffset": int(phase),
        "counts": counts,
        "sections": sections,
        "_meta": {"device": dev, "phase": info},
    }
