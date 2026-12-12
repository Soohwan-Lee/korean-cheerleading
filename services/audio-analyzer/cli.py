"""Extract metrical 8-count bars, energy, onset density, and sections from local audio."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import tempfile
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf


def normalize_cheer_bpm(raw_bpm: float) -> float:
    """Fold detected tempo into realistic university cheerleading tempo range [90, 175]."""
    if not math.isfinite(raw_bpm) or raw_bpm <= 0:
        return 128.0
    bpm = float(raw_bpm)
    while bpm < 90.0:
        bpm *= 2.0
    while bpm > 175.0:
        bpm /= 2.0
    return round(bpm, 1)


def _load_mono_audio(
    audio_path: Path,
    sr: int = 22050,
    start: float = 0.0,
    duration: float | None = None,
) -> tuple[np.ndarray, int]:
    if not audio_path.is_file():
        raise ValueError(f"Audio file not found: {audio_path}")
    if start < 0 or not math.isfinite(start):
        raise ValueError("start must be finite and non-negative")
    if duration is not None and (duration <= 0 or not math.isfinite(duration)):
        raise ValueError("duration must be positive and finite")

    # Fast native path for standard PCM WAV when no trimming needed
    if audio_path.suffix.lower() == ".wav" and start == 0.0 and duration is None:
        samples, file_sr = sf.read(str(audio_path), dtype="float32", always_2d=False)
        if samples.ndim > 1:
            samples = np.mean(samples, axis=1)
        if file_sr != sr:
            samples = librosa.resample(samples, orig_sr=file_sr, target_sr=sr)
        return np.asarray(samples, dtype=np.float32), sr

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_wav = Path(tmpdir) / "decoded.wav"
        cmd = ["ffmpeg", "-y", "-v", "error"]
        if start > 0:
            cmd.extend(["-ss", f"{start:.3f}"])
        cmd.extend(["-i", str(audio_path)])
        if duration is not None:
            cmd.extend(["-t", f"{duration:.3f}"])
        cmd.extend(["-ac", "1", "-ar", str(sr), "-f", "wav", str(tmp_wav)])
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if proc.returncode != 0 or not tmp_wav.is_file():
            raise RuntimeError(f"ffmpeg failed decoding audio: {proc.stderr.strip()}")
        samples, _ = sf.read(str(tmp_wav), dtype="float32", always_2d=False)
        return np.asarray(samples, dtype=np.float32), sr


def _minmax_normalize(values: list[float]) -> list[float]:
    if not values:
        return []
    lo = min(values)
    hi = max(values)
    if hi - lo < 1e-6:
        return [0.5 for _ in values]
    return [round(max(0.0, min(1.0, (v - lo) / (hi - lo))), 3) for v in values]


def _segment_sections_and_motifs(
    energies: list[float],
    descriptors: list[np.ndarray],
) -> tuple[list[str], list[str | None]]:
    n = len(energies)
    if n == 0:
        return [], []
    if n == 1:
        return ["chorus"], ["M1"]

    norms = [float(np.linalg.norm(d)) for d in descriptors]
    sim = np.zeros((n, n), dtype=np.float64)
    for i in range(n):
        for j in range(n):
            denom = norms[i] * norms[j]
            sim[i, j] = float(np.dot(descriptors[i], descriptors[j]) / denom) if denom > 1e-8 else 0.0

    sections: list[str] = ["verse"] * n
    motifs: list[str | None] = [None] * n

    # Find highest-energy repeated motif pairs (chorus candidate)
    best_pair: tuple[int, int] | None = None
    best_score = -1.0
    for i in range(n):
        for j in range(i + 1, n):
            avg_e = 0.5 * (energies[i] + energies[j])
            if avg_e < 0.48 or sim[i, j] < 0.78:
                continue
            score = sim[i, j] * 0.65 + avg_e * 0.35
            if score > best_score:
                best_score = score
                best_pair = (i, j)

    if best_pair is not None:
        anchor_desc = 0.5 * (descriptors[best_pair[0]] + descriptors[best_pair[1]])
        anchor_norm = float(np.linalg.norm(anchor_desc)) + 1e-8
        for i in range(n):
            cos_to_anchor = float(np.dot(descriptors[i], anchor_desc) / ((norms[i] + 1e-8) * anchor_norm))
            if (cos_to_anchor >= 0.80 and energies[i] >= 0.45) or i in best_pair:
                sections[i] = "chorus"
                motifs[i] = "M1"
    else:
        # Fallback: peak energy bars become chorus with shared M1 motif
        order = sorted(range(n), key=lambda idx: energies[idx], reverse=True)
        top_k = 2 if n >= 3 else 1
        for idx in order[:top_k]:
            sections[idx] = "chorus"
            motifs[idx] = "M1"

    # Assign intro, pre-chorus, and outro around chorus anchors
    for i in range(n):
        if sections[i] == "chorus":
            continue
        if i == 0 and energies[0] < 0.32 and n >= 4:
            sections[0] = "intro"
        elif i + 1 < n and sections[i + 1] == "chorus" and energies[i] >= (energies[0] if i > 0 else 0.35):
            sections[i] = "pre-chorus"
        elif i == n - 1 and n >= 4 and sections[n - 2] == "chorus" and energies[n - 1] < energies[n - 2] - 0.12:
            sections[n - 1] = "outro"
        else:
            sections[i] = "verse"

    return sections, motifs


def analyze_audio(
    audio_path: Path,
    title: str | None = None,
    max_bars: int = 16,
    start: float = 0.0,
    duration: float | None = None,
) -> dict:
    if max_bars < 1 or max_bars > 16:
        raise ValueError("max_bars must be between 1 and 16")

    y, sr = _load_mono_audio(audio_path, sr=22050, start=start, duration=duration)
    total_duration = len(y) / sr
    if total_duration < 2.0:
        raise ValueError("Audio clip is too short (< 2 seconds) for 8-count bar analysis")

    hop = 512
    onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    tempo_est, beat_frames = librosa.beat.beat_track(
        onset_envelope=onset_env,
        sr=sr,
        hop_length=hop,
        units="frames",
    )
    raw_bpm = float(np.atleast_1d(tempo_est)[0]) if np.size(tempo_est) > 0 else 128.0
    bpm = normalize_cheer_bpm(raw_bpm)

    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)
    first_beat = float(beat_times[0]) if len(beat_times) > 0 else 0.0

    beat_sec = 60.0 / bpm
    bar_sec = 8.0 * beat_sec
    # Preserve beat phase from track start when beat tracker skips quiet opening bar
    anchor_sec = round(first_beat % beat_sec if first_beat > 1.5 else first_beat, 3)

    rms = librosa.feature.rms(y=y, hop_length=hop)[0]
    chroma = librosa.feature.chroma_stft(y=y, sr=sr, hop_length=hop)
    mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=12, hop_length=hop)

    raw_energies: list[float] = []
    raw_onsets: list[float] = []
    descriptors: list[np.ndarray] = []
    windows: list[tuple[float, float]] = []

    for bar_idx in range(max_bars):
        b_start = anchor_sec + bar_idx * bar_sec
        b_end = b_start + bar_sec
        if b_start >= total_duration - 0.65 * bar_sec:
            break
        actual_end = min(b_end, total_duration)
        f0 = int(librosa.time_to_frames(b_start, sr=sr, hop_length=hop))
        f1 = max(f0 + 1, int(librosa.time_to_frames(actual_end, sr=sr, hop_length=hop)))

        bar_rms = float(np.mean(rms[f0:f1])) if f0 < len(rms) else 0.0
        bar_onset = float(np.mean(onset_env[f0:f1])) if f0 < len(onset_env) else 0.0
        bar_chroma = np.mean(chroma[:, f0:f1], axis=1)
        bar_mfcc = np.mean(mfcc[:, f0:f1], axis=1)
        c_norm = np.linalg.norm(bar_chroma) + 1e-8
        m_norm = np.linalg.norm(bar_mfcc) + 1e-8
        desc = np.concatenate([bar_chroma / c_norm, bar_mfcc / m_norm])

        windows.append((round(b_start, 3), round(actual_end, 3)))
        raw_energies.append(bar_rms)
        raw_onsets.append(bar_onset)
        descriptors.append(desc)

    if not windows:
        raise ValueError("Could not extract any 8-count bar windows from audio")

    norm_energies = _minmax_normalize(raw_energies)
    norm_onsets = _minmax_normalize(raw_onsets)
    sections, motifs = _segment_sections_and_motifs(norm_energies, descriptors)

    bars = [
        {
            "barIndex": idx,
            "startSeconds": windows[idx][0],
            "endSeconds": windows[idx][1],
            "section": sections[idx],
            "energy": norm_energies[idx],
            "onsetDensity": norm_onsets[idx],
            "motifId": motifs[idx],
        }
        for idx in range(len(windows))
    ]

    return {
        "schema": "kc-audio-analysis-v1",
        "title": title or audio_path.stem,
        "bpm": bpm,
        "startSeconds": anchor_sec,
        "durationSeconds": round(total_duration, 3),
        "bars": bars,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path, help="local audio file (.wav, .mp3, .m4a, .flac)")
    parser.add_argument("--title", type=str, default=None)
    parser.add_argument("--max-bars", type=int, default=16)
    parser.add_argument("--start", type=float, default=0.0, help="slice start in seconds")
    parser.add_argument("--duration", type=float, default=None, help="slice duration in seconds")
    args = parser.parse_args()

    try:
        result = analyze_audio(
            args.audio,
            title=args.title,
            max_bars=args.max_bars,
            start=args.start,
            duration=args.duration,
        )
    except (ValueError, RuntimeError, OSError) as exc:
        parser.exit(2, f"{exc}\n")

    print(json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()
