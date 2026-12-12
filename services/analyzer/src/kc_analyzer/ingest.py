"""Stage 1: ffprobe metadata, ffmpeg audio extraction, fixed-rate frame sampling."""

from __future__ import annotations

import json
import subprocess
from collections.abc import Iterator
from fractions import Fraction
from pathlib import Path

import cv2
import numpy as np


def parse_rate(text: str) -> float:
    """`'30000/1001'` -> 29.97 ; returns 0.0 for invalid input."""
    try:
        value = float(Fraction(text))
    except (ValueError, ZeroDivisionError):
        return 0.0
    return value


def probe(path: Path) -> dict:
    """Return width/height/fps/duration/hasAudio using ffprobe."""
    cmd = [
        "ffprobe", "-v", "error", "-print_format", "json",
        "-show_streams", "-show_format", str(path),
    ]
    out = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout
    info = json.loads(out)
    video = next(s for s in info["streams"] if s.get("codec_type") == "video")
    has_audio = any(s.get("codec_type") == "audio" for s in info["streams"])
    fps = parse_rate(video.get("avg_frame_rate", "0/1")) or parse_rate(video.get("r_frame_rate", "0/1"))
    duration = float(info.get("format", {}).get("duration") or video.get("duration") or 0.0)
    return {
        "width": int(video["width"]),
        "height": int(video["height"]),
        "fps": round(fps, 3),
        "duration": round(duration, 3),
        "hasAudio": has_audio,
    }


def extract_audio(video: Path, wav: Path, sr: int = 44100) -> bool:
    """Extract mono PCM wav. Returns False when the file has no audio stream."""
    cmd = [
        "ffmpeg", "-y", "-v", "error", "-i", str(video), "-vn", "-ac", "1",
        "-ar", str(sr), "-c:a", "pcm_s16le", str(wav),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    return proc.returncode == 0 and wav.exists() and wav.stat().st_size > 1000


def sample_times(start: float, end: float, fps: float) -> np.ndarray:
    """Uniform sample instants in [start, end) at `fps` Hz."""
    n = int(np.floor((end - start) * fps + 1e-9))
    return start + np.arange(max(n, 0)) / fps


def iter_frames(
    video: Path, times: np.ndarray
) -> Iterator[tuple[int, float, np.ndarray]]:
    """Yield (sample_index, t, bgr_frame) for the frame nearest each requested time.

    Decodes sequentially (no per-frame seeking) so it stays exact on VFR/long GOP files.
    """
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError(f"cannot open video: {video}")
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    if len(times) == 0:
        return
    first_frame = max(int(np.floor(times[0] * src_fps)) - 1, 0)
    if first_frame > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, first_frame)
    frame_idx = first_frame
    k = 0
    prev = None
    prev_t = None
    while k < len(times):
        ok, frame = cap.read()
        if not ok:
            break
        t_frame = frame_idx / src_fps
        frame_idx += 1
        # emit every sample time that this frame is the nearest to
        while k < len(times) and times[k] <= t_frame + 0.5 / src_fps:
            use = frame
            if prev is not None and abs(times[k] - prev_t) < abs(times[k] - t_frame):
                use = prev
            yield k, float(times[k]), use
            k += 1
        prev, prev_t = frame, t_frame
    cap.release()
