"""Benchmark windows: frontal, fixed-camera action-song clips (hard spans: turns, crossings, kneels).

The window list is private (which clips were used is not published). It lives in
``<KC_MEDIA_ROOT>/posebench/windows.tsv`` with tab-separated columns
``clip_id  start_s  end_s  note``; lines starting with ``#`` are ignored.
"""

from __future__ import annotations

import os
from pathlib import Path

FPS = 15.0


def media_root() -> Path:
    env = os.environ.get("KC_MEDIA_ROOT")
    return Path(env).expanduser() if env else Path.home() / "Desktop" / "KC-local"


def work_root() -> Path:
    return media_root() / "posebench"


def load_windows() -> list[tuple[str, float, float, str]]:
    path = work_root() / "windows.tsv"
    if not path.exists():
        raise SystemExit(f"missing {path}: list benchmark windows there (clip_id, start_s, end_s, note)")
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        clip, start, end, *note = line.split("\t")
        rows.append((clip, float(start), float(end), note[0] if note else ""))
    return rows


def window_id(clip: str, start: float, end: float) -> str:
    return f"{clip}_{int(start):03d}-{int(end):03d}"
