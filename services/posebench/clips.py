"""Benchmark windows: frontal, fixed-camera action-song clips (hard spans: turns, crossings, kneels)."""

from __future__ import annotations

import os
from pathlib import Path

FPS = 15.0

# (clip id, start s, end s, why)
WINDOWS: list[tuple[str, float, float, str]] = [
    ("85lm83M1ydM", 36.0, 46.0, "member 2 genuine 180-degree back turn (39.5-42.5 s)"),
    ("85lm83M1ydM", 85.0, 95.0, "member 5 front/back flips under the old model (89.4-90.2 s)"),
    ("C9er8zlV03g", 30.0, 45.0, "gym, many members, arms crossing"),
    ("CVdP0_X7ME4", 40.0, 55.0, "stage, worst flip rate in the old corpus run"),
    ("GTIhu4Flc6k", 60.0, 75.0, "outdoor field, small dancers"),
    ("2NNv1uZhQdk", 60.0, 75.0, "stage turns"),
]


def media_root() -> Path:
    env = os.environ.get("KC_MEDIA_ROOT")
    return Path(env).expanduser() if env else Path.home() / "Desktop" / "KC-local"


def work_root() -> Path:
    return media_root() / "posebench"


def window_id(clip: str, start: float, end: float) -> str:
    return f"{clip}_{int(start):03d}-{int(end):03d}"
